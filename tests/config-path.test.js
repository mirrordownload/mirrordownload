import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distIndex = pathToFileURL(path.join(root, 'dist', 'index.js')).href;

function getConfigBase(tempRoot) {
  if (process.platform === 'win32') {
    return path.join(tempRoot, 'appdata');
  }

  if (process.platform === 'darwin') {
    return path.join(tempRoot, 'Library', 'Application Support');
  }

  return path.join(tempRoot, 'xdg');
}

function readConfig(configBase, home) {
  const script = `
    const { loadConfig } = await import(${JSON.stringify(distIndex)});
    console.log(JSON.stringify(await loadConfig()));
  `;
  const env = {
    ...process.env,
    APPDATA: configBase,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: configBase,
  };
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: root,
    encoding: 'utf8',
    env,
  }));
}

test('loads configuration from the mirrordl directory', () => {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'mirrordl-config-'));
  const configBase = getConfigBase(tempRoot);

  try {
    mkdirSync(path.join(configBase, 'mirror-dl'), { recursive: true });
    mkdirSync(path.join(configBase, 'mirrordl'), { recursive: true });
    writeFileSync(path.join(configBase, 'mirror-dl', 'config.toml'), 'threads = 2\n');
    writeFileSync(path.join(configBase, 'mirrordl', 'config.toml'), 'threads = 7\n');

    assert.equal(readConfig(configBase, process.platform === 'darwin' ? tempRoot : path.dirname(configBase)).threads, 7);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
