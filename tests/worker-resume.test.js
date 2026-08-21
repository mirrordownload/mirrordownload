import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadFile } from '../dist/index.js';

const DATA = Buffer.alloc(256 * 1024, 0x5a);

function startRangeServer() {
  let bodyRequests = 0;
  const server = createServer((req, res) => {
    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'Content-Length': DATA.length,
        'Accept-Ranges': 'bytes',
        ETag: 'resume-test',
      });
      res.end();
      return;
    }

    if (req.method !== 'GET') {
      res.writeHead(405).end();
      return;
    }

    bodyRequests += 1;
    const range = req.headers.range;
    const match = range?.match(/^bytes=(\d+)-(\d+)$/);
    const start = match ? Number(match[1]) : 0;
    const end = match ? Number(match[2]) : DATA.length - 1;
    const payload = DATA.subarray(start, end + 1);

    res.writeHead(match ? 206 : 200, {
      'Content-Length': payload.length,
      'Content-Range': `bytes ${start}-${end}/${DATA.length}`,
      'Accept-Ranges': 'bytes',
      ETag: 'resume-test',
    });

    if (bodyRequests === 1) {
      let offset = 0;
      const timer = setInterval(() => {
        if (offset >= payload.length) {
          clearInterval(timer);
          res.end();
          return;
        }
        const next = Math.min(offset + 8 * 1024, payload.length);
        res.write(payload.subarray(offset, next));
        offset = next;
      }, 100);
      req.on('close', () => clearInterval(timer));
    } else {
      res.end(payload);
    }
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${address.port}/file.bin`,
        getBodyRequests: () => bodyRequests,
      });
    });
  });
}

test('downloadFile cancels a sustained low-speed stream and resumes it', async () => {
  const { server, url, getBodyRequests } = await startRangeServer();
  const root = await mkdtemp(join(tmpdir(), 'mirror-downloader-'));
  const outputPath = join(root, 'file.bin');
  const storeDir = join(root, 'sessions');

  try {
    await downloadFile(
      { targetPath: outputPath, file: { path: 'file.bin', size: DATA.length } },
      url,
      {
        storeDir,
        lowSpeedThresholdBytesPerSecond: 100 * 1024,
        lowSpeedDurationMs: 400,
        maxAutoRecoveries: 1,
      },
    );

    assert.ok(getBodyRequests() >= 2);
    assert.deepEqual(await readFile(outputPath), DATA);
  } finally {
    server.close();
    await rm(root, { recursive: true, force: true });
  }
});
