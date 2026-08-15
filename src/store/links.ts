/**
 * Cache compatibility symlinks for mirror-downloader.
 *
 * After files are downloaded into the mirror-dl cache layout, this module
 * creates symlinks that mirror the directory conventions used by:
 *
 * - **Hugging Face Hub** (`~/.cache/hub/models--{org}--{repo}/snapshots/{rev}`)
 * - **ModelScope** (its own cache layout)
 *
 * This allows tools that expect the native cache layout (e.g. `transformers`,
 * `datasets`) to discover downloaded files transparently.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { ResolvedRepo, SourceKind } from '../lib/types.js';
import { getHuggingFaceCacheDir, getModelScopeCacheDir, sanitizePathComponent } from './paths.js';

// ---------------------------------------------------------------------------
// hfCachePath
// ---------------------------------------------------------------------------

/**
 * Build the Hugging Face Hub cache path for a resolved repository.
 *
 * The resulting path follows the HF convention:
 * ```
 * ~/.cache/huggingface/hub/models--{org}--{repo}/snapshots/{revision}
 * ```
 *
 * @param repo - A fully resolved repository.
 * @returns    - The absolute cache path.
 */
export function hfCachePath(repo: ResolvedRepo): string {
  const cacheDir = getHuggingFaceCacheDir();
  const [org, repoName] = repo.id.split('/');
  const safeOrg = sanitizePathComponent(org ?? 'unknown');
  const safeRepo = sanitizePathComponent(repoName ?? repo.id);

  const hubDir = path.join(cacheDir, 'hub', `models--${safeOrg}--${safeRepo}`);
  return path.join(hubDir, 'snapshots', sanitizePathComponent(repo.revision));
}

// ---------------------------------------------------------------------------
// msCachePath
// ---------------------------------------------------------------------------

/**
 * Build the ModelScope cache path for a resolved repository.
 *
 * The resulting path follows ModelScope's convention:
 * ```
 * ~/.cache/modelscope/hub/{org}/{repo}/snapshots/{revision}
 * ```
 *
 * @param repo - A fully resolved repository.
 * @returns    - The absolute cache path.
 */
export function msCachePath(repo: ResolvedRepo): string {
  const cacheDir = getModelScopeCacheDir();
  const [org, repoName] = repo.id.split('/');
  const safeOrg = sanitizePathComponent(org ?? 'unknown');
  const safeRepo = sanitizePathComponent(repoName ?? repo.id);

  const hubDir = path.join(cacheDir, 'hub', safeOrg, safeRepo);
  return path.join(hubDir, 'snapshots', sanitizePathComponent(repo.revision));
}

// ---------------------------------------------------------------------------
// createOneLink
// ---------------------------------------------------------------------------

/**
 * Create a single symlink, creating any missing parent directories first.
 *
 * If the symlink already exists it is removed and re-created so that it
 * always points to the latest target.
 *
 * @param target   - The absolute path the symlink should point to.
 * @param linkPath - The absolute path where the symlink is created.
 */
export async function createOneLink(
  target: string,
  linkPath: string,
): Promise<void> {
  await fs.mkdir(path.dirname(linkPath), { recursive: true });

  // Remove stale symlink if it exists (lstat to avoid following the link).
  try {
    const stat = await fs.lstat(linkPath);
    if (stat.isSymbolicLink() || stat.isFile()) {
      await fs.rm(linkPath, { force: true });
    }
  } catch {
    // ENOENT — nothing to remove.
  }

  // Targets are files, so use a 'file' symlink. 'junction' only works for
  // directories and throws EPERM/EINVAL on Windows when given a file target.
  // (On POSIX the type argument is ignored.)
  await fs.symlink(target, linkPath, 'file');
}

// ---------------------------------------------------------------------------
// createCompatLinks
// ---------------------------------------------------------------------------

/**
 * Create compatibility symlinks in the appropriate native cache layout.
 *
 * For Hugging Face sources this creates the HF Hub snapshot layout.
 * For ModelScope it creates the ModelScope cache layout.
 * HF Mirror uses the same layout as Hugging Face.
 *
 * Symlinks are created for every file in `repo.files`, pointing from the
 * native cache path to the actual file inside the mirror-dl output directory.
 *
 * @param outputDir - The directory where files were downloaded.
 * @param repo      - The fully resolved repository.
 * @param opts      - Optional flags.
 * @param opts.noSymlinks - If `true`, skip symlink creation entirely.
 */
export async function createCompatLinks(
  outputDir: string,
  repo: ResolvedRepo,
  opts?: { noSymlinks?: boolean; linkTarget?: 'hf' | 'modelscope' | 'all' },
): Promise<void> {
  if (opts?.noSymlinks) return;

  const linkTarget = opts?.linkTarget ?? 'all';

  // Create HF cache symlinks if target is 'hf' or 'all'.
  if (linkTarget === 'hf' || linkTarget === 'all') {
    const hfRoot = hfCachePath(repo);
    for (const file of repo.files) {
      const target = path.resolve(outputDir, file.path);
      const link = path.join(hfRoot, file.path);
      await createOneLink(target, link);
    }
  }

  // Create ModelScope cache symlinks if target is 'modelscope' or 'all'.
  if (linkTarget === 'modelscope' || linkTarget === 'all') {
    const msRoot = msCachePath(repo);
    for (const file of repo.files) {
      const target = path.resolve(outputDir, file.path);
      const link = path.join(msRoot, file.path);
      await createOneLink(target, link);
    }
  }
}
