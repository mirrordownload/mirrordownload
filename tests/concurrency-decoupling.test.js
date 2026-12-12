import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  executePlan,
  getAdapter,
  SourceKind,
  RepoType,
  MAX_SOCKETS_PER_FILE,
} from '../dist/index.js';

/**
 * Regression guard for the "slow because --threads was small" bug.
 *
 * `--threads N` bounds how many FILES run at once. It used to be reused as the
 * per-file socket count, so `--threads 3` on a 3-file plan opened ~9 sockets
 * instead of 24 and ran far below link capacity.
 *
 * Why the assertion looks at the START of the transfer:
 * the engine's scheduler is adaptive (initial -> max, needing >=10 stable
 * successes and a 3s cooldown to scale up). Over a long run both the buggy and
 * the fixed config eventually crawl to the same peak, so a whole-run peak
 * check cannot distinguish them. The real defect was the initial parallelism:
 * with --threads 3 a file began with 3 sockets instead of 8, and large chunks
 * meant it rarely climbed before finishing. Sampling the first window catches
 * exactly that.
 */

const FILE_BYTES = 64 * 1024 * 1024; // ~10 chunks at the 7 MiB production chunk size
const START_WINDOW_MS = 1500;
const PIECE = 64 * 1024;
const PIECE_DELAY_MS = 20;

/** Socket-open timestamps (ms since server start) for range streams. */
const opens = [];
let activeStreams = 0;
let peakActive = 0;

function startServer() {
  const t0 = Date.now();
  const server = createServer((req, res) => {
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('ETag', '"conc-v2"');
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

    opens.push(Date.now() - t0);
    activeStreams++;
    if (activeStreams > peakActive) peakActive = activeStreams;
    res.on('close', () => { activeStreams--; });

    res.writeHead(status, { 'Content-Length': String(end - start + 1) });

    // Trickle so range requests stay in flight long enough to overlap.
    let pos = start;
    const timer = setInterval(() => {
      if (res.destroyed || res.writableEnded) { clearInterval(timer); return; }
      if (pos > end) { clearInterval(timer); res.end(); return; }
      const len = Math.min(PIECE, end - pos + 1);
      res.write(Buffer.alloc(len, 0x41));
      pos += len;
    }, PIECE_DELAY_MS);
    req.on('close', () => clearInterval(timer));
  });

  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

test('each file starts with the full socket pool even when --threads is 1', async () => {
  const server = await startServer();
  const { port } = server.address();
  const root = await mkdtemp(join(tmpdir(), 'mirrordl-conc-'));

  try {
    const file = { path: 'big.bin', size: FILE_BYTES };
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

    opens.length = 0;
    peakActive = 0;

    const plan = [{ file, targetPath: join(root, file.path) }];
    const result = await executePlan(plan, adapter, repo, {
      threads: 1,        // only one FILE at a time — must not shrink the pool
      timeoutMs: 120_000,
    });

    assert.equal(result.downloaded, 1);
    assert.equal(result.failed, 0);
    assert.equal((await stat(join(root, file.path))).size, FILE_BYTES);

    const earlyOpens = opens.filter((ms) => ms <= START_WINDOW_MS).length;

    // Measured behaviour with --threads 1 on this fixture:
    //   buggy  (per-file pool == threads): 2 streams opened in the first
    //           1500ms, peak concurrency 2, one new stream every ~3.5s.
    //   fixed  (per-file pool == 8):       9 streams opened in the first
    //           1500ms, peak concurrency 8.
    // Asserting >= 5 therefore separates the two cleanly instead of accepting
    // the adaptive scheduler's small bump above the buggy starting point.
    assert.ok(
      earlyOpens >= 5,
      `file opened only ${earlyOpens} parallel range stream(s) in the first ` +
      `${START_WINDOW_MS}ms; --threads must not cap per-file sockets ` +
      `(pool allows ${MAX_SOCKETS_PER_FILE}; buggy behaviour scores ~2)`,
    );
    assert.ok(
      peakActive >= 5,
      `peak concurrency was ${peakActive}; expected the pool to fill ` +
      `(up to ${MAX_SOCKETS_PER_FILE}, buggy behaviour peaks ~2)`,
    );
  } finally {
    server.close();
    await rm(root, { recursive: true, force: true });
  }
});
