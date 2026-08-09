/**
 * Path resolution for mirror-downloader.
 *
 * Computes output directories, platform-appropriate cache locations,
 * and sanitises path components for safe filesystem operations.
 *
 * Default download paths:
 * - HuggingFace / HF Mirror: `~/.cache/huggingface`
 * - ModelScope: `~/.cache/modelscope`
 */

import os from 'node:os';
import path from 'node:path';
import type { SourceKind } from '../lib/types.js';

// ---------------------------------------------------------------------------
// getHuggingFaceCacheDir
// ---------------------------------------------------------------------------

/**
 * Return the default HuggingFace cache directory.
 *
 * This matches the standard `huggingface_hub` cache location:
 * - **Linux/macOS**: `~/.cache/huggingface`
 * - **Windows**: `C:\Users\<user>\.cache\huggingface`
 *
 * @returns The absolute path to the HuggingFace cache directory.
 */
export function getHuggingFaceCacheDir(): string {
  return path.join(os.homedir(), '.cache', 'huggingface');
}

// ---------------------------------------------------------------------------
// getModelScopeCacheDir
// ---------------------------------------------------------------------------

/**
 * Return the default ModelScope cache directory.
 *
 * This matches the standard `modelscope` cache location:
 * - **Linux/macOS**: `~/.cache/modelscope`
 * - **Windows**: `C:\Users\<user>\.cache\modelscope`
 *
 * @returns The absolute path to the ModelScope cache directory.
 */
export function getModelScopeCacheDir(): string {
  return path.join(os.homedir(), '.cache', 'modelscope');
}

// ---------------------------------------------------------------------------
// getCacheDir (legacy, for non-download uses)
// ---------------------------------------------------------------------------

/**
 * Return the platform-specific cache directory for mirror-dl itself.
 *
 * @returns The absolute path to the mirror-dl cache directory.
 */
export function getCacheDir(): string {
  return path.join(os.homedir(), '.cache', 'mirror-dl');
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
 * - Otherwise, uses the standard cache directory for each source:
 *   - HF / HF Mirror: `~/.cache/huggingface/{repoId}`
 *   - ModelScope: `~/.cache/modelscope/{repoId}`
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

  // Use source-specific cache directories
  let cacheDir: string;
  if (source === 'modelscope') {
    cacheDir = getModelScopeCacheDir();
  } else {
    // HF and HF Mirror both use the HuggingFace cache
    cacheDir = getHuggingFaceCacheDir();
  }

  const safeId = repoId
    .split('/')
    .map(sanitizePathComponent)
    .join('/');

  return path.join(cacheDir, safeId);
}
