/**
 * Path resolution for mirror-downloader.
 *
 * Computes output directories, platform-appropriate cache locations,
 * and sanitises path components for safe filesystem operations.
 */

import os from 'node:os';
import path from 'node:path';
import type { SourceKind } from '../lib/types.js';

// ---------------------------------------------------------------------------
// getCacheDir
// ---------------------------------------------------------------------------

/**
 * Return the platform-specific cache directory for mirror-dl.
 *
 * - **Linux**:   `~/.cache/mirror-dl`
 * - **macOS**:   `~/Library/Caches/mirror-dl`
 * - **Windows**: `%LOCALAPPDATA%/mirror-dl`
 *
 * @returns The absolute path to the cache directory.
 */
export function getCacheDir(): string {
  const platform = process.platform;

  if (platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'mirror-dl');
  }

  if (platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Caches', 'mirror-dl');
  }

  // Linux / other POSIX
  const xdgCache = process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache');
  return path.join(xdgCache, 'mirror-dl');
}

// ---------------------------------------------------------------------------
// sanitizePathComponent
// ---------------------------------------------------------------------------

/** Characters that are unsafe in filesystem path components. */
const UNSAFE_CHARS_RE = /[<>:"|?*\x00-\x1f]/g;

/** Regex matching path traversal sequences. */
const TRAVERSAL_RE = /\.\./g;

/**
 * Sanitise a single path component for safe use on the local filesystem.
 *
 * The sanitiser:
 * 1. Collapses consecutive whitespace into a single underscore.
 * 2. Replaces OS-unsafe characters (`< > : " | ? *` and control chars)
 *    with underscores.
 * 3. Removes leading/trailing dots and spaces (Windows-reserved).
 * 4. Replaces `..` traversal sequences with underscores.
 * 5. Returns an empty string fallback (`_`) if the result is empty.
 *
 * @param component - The raw path component (e.g. a directory or file name).
 * @returns         - A filesystem-safe string.
 */
export function sanitizePathComponent(component: string): string {
  let safe = component
    .replace(/\s+/g, '_')       // collapse whitespace
    .replace(UNSAFE_CHARS_RE, '_')  // replace unsafe chars
    .replace(TRAVERSAL_RE, '__');    // neutralise traversal

  // Strip leading/trailing dots and spaces (Windows dislikes these).
  safe = safe.replace(/^[.\s]+|[.\s]+$/g, '');

  // Fallback if the entire string was stripped.
  return safe || '_';
}

// ---------------------------------------------------------------------------
// resolveOutputDir
// ---------------------------------------------------------------------------

/**
 * Compute the output directory for a downloaded repository.
 *
 * - If `output` is explicitly provided, it is used as-is.
 * - Otherwise, the default location is
 *   `{cacheDir}/{source}/{repoId}`.
 *
 * The `repoId` is sanitised component-by-component to ensure it is
 * filesystem-safe.
 *
 * @param repoId - The canonical repository identifier (e.g. `"meta-llama/Llama-2-7b"`).
 * @param source - The upstream source kind.
 * @param output - Optional user-supplied output directory override.
 * @returns      - The absolute output directory path.
 */
export function resolveOutputDir(
  repoId: string,
  source: SourceKind,
  output?: string,
): string {
  if (output) {
    return path.resolve(output);
  }

  const cacheDir = getCacheDir();
  const safeId = repoId
    .split('/')
    .map(sanitizePathComponent)
    .join('/');

  return path.join(cacheDir, source, safeId);
}
