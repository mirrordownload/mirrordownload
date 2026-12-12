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

// ---------------------------------------------------------------------------
// An AI agent driving this CLI has only --help to learn from, so the text has
// to carry the workflow: copy-pasteable examples, the socket cap, and the
// resume/skip semantics. These tests keep that documentation from regressing.
// ---------------------------------------------------------------------------

test('root help gives an agent a runnable quick start', () => {
  const output = help();

  assert.match(output, /Quick start:/);
  assert.match(output, /\$ mirrordl probe/);
  assert.match(output, /\$ mirrordl find <repoId>/);
  assert.match(output, /\$ mirrordl pull <repoId>/);

  // The agent must know all three upstreams exist without reading the README.
  for (const source of ['Hugging Face', 'hf-mirror', 'ModelScope']) {
    assert.match(output, new RegExp(source.replace(/[-]/g, '\\-')));
  }
  assert.match(output, /resume/i);
});

test('pull help ships copy-pasteable examples covering each download mode', () => {
  const output = help('pull');

  assert.match(output, /Examples:/);
  assert.match(output, /Notes:/);

  // One example per supported routing mode, plus the quant discovery command.
  assert.match(output, /--lmstudio/);
  assert.match(output, /--comfyui/);
  assert.match(output, /--dry-run/);
  assert.match(output, /--list-quant/);

  // Every example line must be a real invocation, not prose.
  const exampleLines = output.split('\n').filter((line) => line.trim().startsWith('$ mirrordl'));
  assert.ok(exampleLines.length >= 3, `expected >=3 example invocations, got ${exampleLines.length}`);
  for (const line of exampleLines) {
    assert.match(line, /\$ mirrordl (pull|probe|find)\b/);
  }
});

test('threads help states the real per-file socket behaviour and the default', () => {
  const output = help('pull');

  // The bug this guards: --threads used to also cap each file's sockets, so a
  // small value silently crippled throughput. The help must say what the flag
  // really does and that the user does not need to tune it.
  assert.match(output, /--threads <n>/);
  assert.match(output, /how many files download at once/);
  assert.match(output, /default 8/);
  assert.match(output, /up to\s+8 parallel connections/);
});

test('mcp help explains how an MCP client is expected to launch it', () => {
  const output = help('mcp');

  assert.match(output, /Model Context Protocol/);
  assert.match(output, /npx mirrordl mcp|mirrordl mcp/);
  assert.match(output, /stdio/);
});
