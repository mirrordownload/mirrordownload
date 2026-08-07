/**
 * Configuration loading and merging for mirror-downloader.
 *
 * Loads TOML config from the platform-appropriate config directory using
 * cosmiconfig, then merges CLI arguments on top (CLI wins).
 */

import path from 'node:path';
import fs from 'node:fs/promises';
import toml from 'toml';

import type { MirrorConfig, PullOptions, SourceKind } from './types.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const APP_NAME = 'mirror-dl';

/** Base directory names to search for the config file (in order). */
const CONFIG_DIRS: string[] = (() => {
  const home = process.env.HOME ?? process.env.USERPROFILE ?? '';
  const platform = process.platform;

  if (platform === 'win32') {
    const appData = process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming');
    return [path.join(appData, APP_NAME)];
  }

  if (platform === 'darwin') {
    return [path.join(home, 'Library', 'Application Support', APP_NAME)];
  }

  // Linux / other
  const xdg = process.env.XDG_CONFIG_HOME ?? path.join(home, '.config');
  return [path.join(xdg, APP_NAME)];
})();

/** Recognized config file names (without extension). */
const CONFIG_FILE_NAMES = ['config'];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Try to find and read a TOML config file from the platform config directories.
 * Returns parsed config or `null` if no config file is found.
 */
async function findConfigFile(): Promise<MirrorConfig | null> {
  for (const dir of CONFIG_DIRS) {
    for (const name of CONFIG_FILE_NAMES) {
      const filePath = path.join(dir, `${name}.toml`);
      try {
        const raw = await fs.readFile(filePath, 'utf-8');
        const parsed = toml.parse(raw) as Record<string, unknown>;
        return normalizeConfig(parsed);
      } catch (err: unknown) {
        // ENOENT means file does not exist — continue searching.
        if (
          typeof err === 'object' &&
          err !== null &&
          'code' in err &&
          (err as { code: string }).code === 'ENOENT'
        ) {
          continue;
        }
        // For any other read/parse error, log and continue.
        console.warn(`Warning: failed to read config at ${filePath}:`, err);
      }
    }
  }

  return null;
}

/**
 * Normalize a raw parsed object into a well-typed {@link MirrorConfig}.
 * Strips unknown keys so the rest of the codebase can trust the shape.
 */
function normalizeConfig(raw: Record<string, unknown>): MirrorConfig {
  const config: MirrorConfig = {};

  if (typeof raw.threads === 'number') {
    config.threads = raw.threads;
  }

  if (typeof raw.cacheDir === 'string') {
    config.cacheDir = raw.cacheDir;
  }

  if (typeof raw.token === 'string') {
    config.token = raw.token;
  }

  if (typeof raw.source === 'string') {
    config.source = raw.source as SourceKind;
  }

  if (typeof raw.timeout === 'number') {
    config.timeout = raw.timeout;
  }

  return config;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Load configuration from the platform config directory.
 *
 * Searches `~/.config/mirror-dl/config.toml` (Linux),
 * `~/Library/Application Support/mirror-dl/config.toml` (macOS), or
 * `%APPDATA%/mirror-dl/config.toml` (Windows).
 *
 * @returns The merged configuration, or a default empty config if no file is found.
 */
export async function loadConfig(): Promise<MirrorConfig> {
  const fileConfig = await findConfigFile();
  return fileConfig ?? {};
}

/**
 * Merge a file-based config with CLI overrides.
 *
 * CLI arguments take precedence: if a CLI option is defined (not `undefined`)
 * it overwrites the corresponding file-config value.
 *
 * @param file - Configuration loaded from the TOML file.
 * @param cli  - Partial CLI overrides (only defined fields win).
 * @returns    - A new merged config object.
 */
export function mergeConfig(file: MirrorConfig, cli: Partial<PullOptions>): MirrorConfig {
  const merged: MirrorConfig = { ...file };

  if (cli.threads !== undefined) {
    merged.threads = cli.threads;
  }

  if (cli.source !== undefined) {
    merged.source = cli.source;
  }

  if (cli.token !== undefined) {
    merged.token = cli.token;
  }

  // cli.repoType and cli.output are PullOptions-specific and are not stored
  // in MirrorConfig, so they are intentionally not merged here.

  return merged;
}
