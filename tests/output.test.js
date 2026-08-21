import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDownloadPlanSummary } from '../dist/index.js';

test('download plan summary puts the key totals first', () => {
  const summary = formatDownloadPlanSummary(4, 4 * 1024 * 1024, 'models/demo');
  assert.match(summary, /^Download: 4 files \| 4\.00 MiB \| models\/demo/);
});
