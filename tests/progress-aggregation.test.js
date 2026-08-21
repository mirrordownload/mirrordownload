import test from 'node:test';
import assert from 'node:assert/strict';
import { DownloadProgressAggregator } from '../dist/index.js';

test('aggregates bytes and speed from every concurrent file', () => {
  const aggregate = new DownloadProgressAggregator(300, 0);
  aggregate.update('a.bin', { downloadedBytes: 0, speed: 0 }, 0);
  aggregate.update('b.bin', { downloadedBytes: 0, speed: 0 }, 0);
  aggregate.update('a.bin', { downloadedBytes: 100, speed: 100 }, 1_000);
  const snapshot = aggregate.update('b.bin', { downloadedBytes: 200, speed: 200 }, 1_000);

  assert.equal(snapshot.downloadedBytes, 300);
  assert.equal(snapshot.speed, 300);
  assert.equal(snapshot.averageSpeed, 300);
  assert.equal(snapshot.percent, 100);
});

test('failed files do not become completed bytes', () => {
  const aggregate = new DownloadProgressAggregator(300, 0);
  aggregate.update('a.bin', { downloadedBytes: 100, speed: 100 }, 0);
  aggregate.update('b.bin', { downloadedBytes: 50, speed: 50 }, 0);
  aggregate.complete('a.bin', 300, 'failed');
  const snapshot = aggregate.snapshot(1_000);

  assert.equal(snapshot.downloadedBytes, 50);
  assert.equal(snapshot.percent, 16.7);
});
