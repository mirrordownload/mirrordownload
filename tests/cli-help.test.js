import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'dist', 'cli.js');

function help(...args) {
  return execFileSync(process.execPath, [cli, ...args, '--help'], {
    cwd: root,
    encoding: 'utf8',
  });
}

test('root help uses the published mirrordl command name', () => {
  const output = help();
  assert.match(output, /^Usage: mirrordl\b/);
  assert.doesNotMatch(output, /mirror-dl/);
});

test('root help lists every supported command', () => {
  const output = help();
  for (const command of ['probe', 'pull', 'find', 'mcp']) {
    assert.match(output, new RegExp(`\\b${command}\\b`));
  }
});

test('probe help exposes the timeout option used by the command', () => {
  assert.match(help('probe'), /--timeout <ms>/);
  assert.doesNotThrow(() => {
    execFileSync(process.execPath, [cli, 'probe', '--timeout', '100', '--help'], {
      cwd: root,
      encoding: 'utf8',
    });
  });
});

test('find and pull help expose their command-specific options', () => {
  const findOutput = help('find');
  assert.match(findOutput, /--json/);
  assert.match(findOutput, /--repo-type <type>/);

  const pullOutput = help('pull');
  for (const option of ['--list-quant', '--comfyui <root>', '--lmstudio [root]', '--dry-run']) {
    assert.match(pullOutput, new RegExp(option.replace(/[\[\]]/g, '\\$&')));
  }
});
