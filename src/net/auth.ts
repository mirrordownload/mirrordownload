import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { SourceKind } from '../lib/types.js';

/* -------------------------------------------------------------------------- */
/*                           Token resolution order                           */
/*  1. CLI argument (explicit override)                                       */
/*  2. Environment variable                                                   */
/*  3. Config file (~/.mirror-dl/config.toml)                                */
/* -------------------------------------------------------------------------- */

interface TokenConfig {
  huggingface?: string;
  modelscope?: string;
}

const ENV_MAP: Record<SourceKind, string[]> = {
  [SourceKind.Hf]: ['HF_TOKEN', 'HUGGING_FACE_HUB_TOKEN'],
  [SourceKind.HfMirror]: ['HF_TOKEN', 'HUGGING_FACE_HUB_TOKEN'],
  [SourceKind.ModelScope]: ['MS_TOKEN', 'MODELSCOPE_TOKEN'],
};

const CONFIG_KEY_MAP: Record<SourceKind, keyof TokenConfig> = {
  [SourceKind.Hf]: 'huggingface',
  [SourceKind.HfMirror]: 'huggingface',
  [SourceKind.ModelScope]: 'modelscope',
};

let cachedConfig: TokenConfig | null = null;

function loadConfigFile(): TokenConfig {
  if (cachedConfig !== null) return cachedConfig;

  const configPath = join(homedir(), '.mirror-dl', 'config.toml');
  if (!existsSync(configPath)) {
    cachedConfig = {};
    return cachedConfig;
  }

  try {
    const raw = readFileSync(configPath, 'utf-8');
    // Minimal TOML parser -- avoids adding a dependency here.
    // Supports [section] headers and key = "value" lines.
    const config: TokenConfig = {};
    let currentSection: string | null = null;

    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      const sectionMatch = trimmed.match(/^\[([^\]]+)\]$/);
      if (sectionMatch) {
        currentSection = sectionMatch[1];
        continue;
      }

      const kvMatch = trimmed.match(/^(\w+)\s*=\s*"([^"]*)"$/);
      if (kvMatch && currentSection) {
        const key = kvMatch[1];
        const value = kvMatch[2];
        if (currentSection === 'huggingface' && key === 'token') {
          config.huggingface = value;
        } else if (currentSection === 'modelscope' && key === 'token') {
          config.modelscope = value;
        }
      }
    }

    cachedConfig = config;
  } catch {
    cachedConfig = {};
  }

  return cachedConfig;
}

/**
 * Resolves a token for the given source, checking:
 * 1. CLI argument (explicit)
 * 2. Environment variables
 * 3. Config file (~/.mirror-dl/config.toml)
 */
export function resolveToken(
  source: SourceKind,
  cliToken?: string,
): string | undefined {
  // 1. Explicit CLI token
  if (cliToken) return cliToken;

  // 2. Environment variables
  const envVars = ENV_MAP[source];
  for (const envVar of envVars) {
    const val = process.env[envVar];
    if (val) return val;
  }

  // 3. Config file
  const config = loadConfigFile();
  const configKey = CONFIG_KEY_MAP[source];
  return config[configKey];
}

/**
 * Builds a standard Authorization: Bearer <token> header object.
 */
export function authHeaders(
  token?: string,
): Record<string, string> {
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}

/**
 * Builds ModelScope-specific authentication headers.
 * Includes X-Request-Id (random UUID), Content-Type, and X-ModelScope-Token.
 */
export function msAuthHeaders(
  token?: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Request-Id': crypto.randomUUID(),
  };

  if (token) {
    headers['X-ModelScope-Token'] = token;
  }

  return headers;
}
