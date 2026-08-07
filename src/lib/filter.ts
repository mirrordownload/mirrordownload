/**
 * File filtering utilities for mirror-downloader.
 *
 * Builds a predicate that decides whether a given {@link RemoteFile} should be
 * downloaded based on exact-path matches, include globs, and exclude globs.
 */

import { minimatch } from 'minimatch';

import type { RemoteFile } from './types.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Options for constructing a file filter. */
export interface FilterOptions {
  /** If provided, only files whose relative path is in this list are included. */
  files?: string[];
  /** Glob patterns that a file must match (any match passes). */
  include?: string[];
  /** Glob patterns that exclude a file (any match rejects). */
  exclude?: string[];
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Build a predicate that tests whether a {@link RemoteFile} should be downloaded.
 *
 * The filter evaluates in this order:
 *
 * 1. **Exact match (`files`)** — If `files` is provided and non-empty, only
 *    files whose `path` appears in the list pass. Include/exclude patterns are
 *    ignored when an explicit file list is given.
 *
 * 2. **Exclude** — If `exclude` patterns are provided, any file matching at
 *    least one pattern is rejected.
 *
 * 3. **Include** — If `include` patterns are provided, only files matching at
 *    least one pattern pass. If no include patterns are specified, all files
 *    pass this step.
 *
 * A file with no matching include pattern is rejected when include patterns
 * exist; otherwise it passes. Exclude always takes precedence over include.
 *
 * @param opts - Filter configuration.
 * @returns    - A predicate function: `true` to download the file, `false` to skip.
 */
export function buildFilter(opts: FilterOptions): (file: RemoteFile) => boolean {
  const { files, include, exclude } = opts;

  // Quick path: explicit file list short-circuits everything.
  const fileSet = files && files.length > 0 ? new Set(files) : null;

  const includePatterns = include && include.length > 0 ? include : null;
  const excludePatterns = exclude && exclude.length > 0 ? exclude : null;

  return (file: RemoteFile): boolean => {
    const filePath = file.path;

    // 1. Exact file list check.
    if (fileSet !== null) {
      return fileSet.has(filePath);
    }

    // 2. Exclude check (reject if any pattern matches).
    if (excludePatterns !== null) {
      for (const pattern of excludePatterns) {
        if (minimatch(filePath, pattern, { dot: true })) {
          return false;
        }
      }
    }

    // 3. Include check (accept only if at least one pattern matches,
    //    or if no include patterns are specified).
    if (includePatterns !== null) {
      for (const pattern of includePatterns) {
        if (minimatch(filePath, pattern, { dot: true })) {
          return true;
        }
      }
      return false;
    }

    // No include/exclude constraints — accept everything.
    return true;
  };
}
