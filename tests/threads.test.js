import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDownloadThreads, DEFAULT_PARALLEL_FILES } from '../dist/index.js';

test('normalizes invalid download thread counts to a safe positive value', () => {
  // Performance must not depend on the user tuning anything: with no flag the
  // default is high enough to parallelise a typical multi-shard plan.
  assert.equal(DEFAULT_PARALLEL_FILES, 8);
  assert.equal(normalizeDownloadThreads(undefined), 8);
  assert.equal(normalizeDownloadThreads(Number.NaN), 8);
  assert.equal(normalizeDownloadThreads(0), 8);
  assert.equal(normalizeDownloadThreads(-2), 8);

  // Explicit values are still honoured.
  assert.equal(normalizeDownloadThreads(3.9), 3);
  assert.equal(normalizeDownloadThreads(64), 64);
});
