import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executePlan, getAdapter, SourceKind, RepoType } from '../dist/index.js';

/**
 * Regression guard: a pre-allocated (ftruncate'd) partial file must never be
 * mistaken for a completed download.
 *
 * The engine reserves the full file extent before transferring, so an aborted
 * run leaves a file whose size EQUALS the target size while most bytes are
 * still zeros. The old completion check compared sizes only, "skipped" the
 * file, and reported success — silently keeping a corrupt model. This was hit
 * for real: 3 of 3 Q4_K_M files had correct sizes and wrong SHA-256 hashes.
 */

const FILE_BYTES = 1024 * 1024; // 1 MiB — small enough to hash quickly
const REAL_BYTE = 0x42;

function startServer() {
  const server = createServer((req, res) => {
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('ETag', '"partial-test"');
    res.setHeader('Content-Type', 'application/octet-stream');

    if (req.method === 'HEAD') {
      res.writeHead(200, { 'Content-Length': String(FILE_BYTES) });
      res.end();
      return;
    }

    let start = 0;
    let end = FILE_BYTES - 1;
    let status = 200;
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(range);
      if (!m) { res.writeHead(416).end(); return; }
      start = Number(m[1]);
      end = m[2] === '' ? FILE_BYTES - 1 : Number(m[2]);
      status = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${FILE_BYTES}`);
    }
    res.writeHead(status, { 'Content-Length': String(end - start + 1) });
    res.end(Buffer.alloc(end - start + 1, REAL_BYTE));
  });

  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

test('a full-size but partial file is re-downloaded, not skipped', async () => {
  const server = await startServer();
  const { port } = server.address();
  const root = await mkdtemp(join(tmpdir(), 'mirrordl-partial-'));
  const storeDir = join(root, 'sessions');

  try {
    const file = { path: 'model.gguf', size: FILE_BYTES };
    const repo = {
      id: 'test/repo',
      source: SourceKind.HfMirror,
      revision: 'main',
      repoType: RepoType.Model,
      files: [file],
    };
    const adapter = getAdapter(SourceKind.HfMirror, {
      baseUrl: `http://127.0.0.1:${port}`,
    });
    const targetPath = join(root, file.path);

    // Reproduce faithfully what the engine leaves behind after an interrupted
    // run: the file exists at exactly the target size (ftruncate pre-allocated
    // it), only the first quarter actually holds real bytes, and the rest is
    // zeros. The persisted session records that same progress.
    const downloadedBytes = Math.floor(FILE_BYTES / 4);
    const partial = Buffer.alloc(FILE_BYTES, 0x00);
    partial.fill(REAL_BYTE, 0, downloadedBytes);
    await writeFile(targetPath, partial);

    // An unfinished session for this exact path is the evidence that the file
    // is partial despite its size. Chunk state mirrors real engine output:
    // a single range carrying bytesWritten for byte-level resume.
    await mkdir(storeDir, { recursive: true });
    await writeFile(
      join(storeDir, 'deadbeefdeadbeef.json'),
      JSON.stringify({
        id: 'deadbeefdeadbeef',
        url: `http://127.0.0.1:${port}/model.gguf`,
        outputPath: targetPath,
        fileSize: FILE_BYTES,
        status: 'cancelled',
        downloadedBytes,
        chunks: [
          {
            index: 0,
            start: 0,
            end: FILE_BYTES - 1,
            size: FILE_BYTES,
            status: 'failed',
            attempts: 0,
            bytesWritten: downloadedBytes,
          },
        ],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );

    const result = await executePlan(
      [{ file, targetPath }],
      adapter,
      repo,
      { threads: 1, storeDir, timeoutMs: 120_000 },
    );

    // The decisive assertion: it must NOT be reported as skipped.
    assert.equal(
      result.skipped,
      0,
      'a partial file with a matching size was skipped instead of re-downloaded',
    );
    assert.equal(result.downloaded, 1);

    // And the bytes on disk must now be the real payload.
    const st = await stat(targetPath);
    assert.equal(st.size, FILE_BYTES);
    const { readFile } = await import('node:fs/promises');
    const buf = await readFile(targetPath);
    assert.ok(
      buf.every((b) => b === REAL_BYTE),
      'file still contains placeholder bytes; it was not actually downloaded',
    );
  } finally {
    server.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('a genuinely complete file with no session is still skipped', async () => {
  const server = await startServer();
  const { port } = server.address();
  const root = await mkdtemp(join(tmpdir(), 'mirrordl-complete-'));
  const storeDir = join(root, 'sessions');

  try {
    const file = { path: 'done.gguf', size: FILE_BYTES };
    const repo = {
      id: 'test/repo',
      source: SourceKind.HfMirror,
      revision: 'main',
      repoType: RepoType.Model,
      files: [file],
    };
    const adapter = getAdapter(SourceKind.HfMirror, {
      baseUrl: `http://127.0.0.1:${port}`,
    });
    const targetPath = join(root, file.path);

    // Correct size and no unfinished session => a real "already done".
    await writeFile(targetPath, Buffer.alloc(FILE_BYTES, REAL_BYTE));

    const result = await executePlan(
      [{ file, targetPath }],
      adapter,
      repo,
      { threads: 1, storeDir, timeoutMs: 120_000 },
    );

    assert.equal(result.skipped, 1);
    assert.equal(result.downloaded, 0);
  } finally {
    server.close();
    await rm(root, { recursive: true, force: true });
  }
});
