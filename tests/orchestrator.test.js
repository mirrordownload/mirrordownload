import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPlan, executePlan } from '../dist/index.js';

function repo(files) {
  return {
    id: 'demo/repo',
    source: 'hf',
    revision: 'main',
    repoType: 'model',
    files,
  };
}

function adapter({ failures = new Set() } = {}) {
  return {
    downloadUrl: (_repo, filePath) => `https://example.test/${filePath}`,
    resolve: async () => repo([]),
    listFiles: async () => [],
    failures,
  };
}

test('executePlan reports skipped completion without double-calling the callback', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mirror-plan-'));
  const file = { path: 'done.bin', size: 3 };
  await writeFile(join(root, file.path), 'abc');
  const resolved = repo([file]);
  const plan = await buildPlan(resolved, root, () => true);
  const statuses = [];

  try {
    const result = await executePlan(plan, adapter(), resolved, {
      threads: Number.NaN,
      onFileComplete: (_item, _index, _total, status) => statuses.push(status),
    });

    assert.deepEqual(result, { downloaded: 0, skipped: 1, failed: 0 });
    assert.deepEqual(statuses, ['skipped']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
