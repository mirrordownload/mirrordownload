import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDownloadThreads } from '../dist/index.js';

test('normalizes invalid download thread counts to a safe positive value', () => {
  assert.equal(normalizeDownloadThreads(undefined), 5);
  assert.equal(normalizeDownloadThreads(Number.NaN), 5);
  assert.equal(normalizeDownloadThreads(0), 5);
  assert.equal(normalizeDownloadThreads(-2), 5);
  assert.equal(normalizeDownloadThreads(3.9), 3);
  assert.equal(normalizeDownloadThreads(64), 64);
});
