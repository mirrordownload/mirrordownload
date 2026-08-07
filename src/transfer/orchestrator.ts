/**
 * Download orchestrator.
 *
 * Builds a download plan from a resolved repository and a filter predicate,
 * then executes the plan concurrently with progress reporting.
 */

import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import pLimit from 'p-limit';
import type {
  RemoteFile,
  ResolvedRepo,
  DownloadPlanItem,
} from '../lib/types.js';
import type { SourceAdapter } from '../adapters/types.js';
import { loadResume } from './resume.js';
import { downloadFile } from './worker.js';

// ---------------------------------------------------------------------------
// Build download plan
// ---------------------------------------------------------------------------

/**
 * Build a download plan by filtering remote files, computing local target
 * paths, and checking existing resume state.
 *
 * Files that already have a complete local copy (verified against expected
 * hashes/size) are still included in the plan -- the worker will skip them
 * at execution time. This keeps the plan deterministic.
 *
 * @param repo      - The fully-resolved repository.
 * @param outputDir - Local output directory (e.g. `./models`).
 * @param filter    - Predicate that returns `true` for files that should be
 *                    included in the download plan.
 * @returns          - An ordered array of {@link DownloadPlanItem}s.
 */
export async function buildPlan(
  repo: ResolvedRepo,
  outputDir: string,
  filter: (f: RemoteFile) => boolean,
): Promise<DownloadPlanItem[]> {
  const items: DownloadPlanItem[] = [];

  for (const file of repo.files) {
    if (!filter(file)) continue;

    const targetPath = join(outputDir, repo.id, file.path);
    const partPath = `${targetPath}.part`;
    const statePath = `${targetPath}.resume.json`;

    // Load existing resume state (null if none exists).
    const resume = await loadResume(statePath);

    items.push({
      file,
      targetPath,
      partPath,
      statePath,
      resume,
    });
  }

  return items;
}

// ---------------------------------------------------------------------------
// Execute download plan
// ---------------------------------------------------------------------------

/** Options for {@link executePlan}. */
export interface ExecutePlanOptions {
  /** Maximum number of concurrent file downloads (default: 3). */
  threads?: number;
  /** Abort signal for cancelling all downloads. */
  signal?: AbortSignal;
  /**
   * Callback invoked before a file download begins.
   *
   * @param item  - The download plan item about to be downloaded.
   * @param index - Zero-based index of this file in the plan.
   * @param total - Total number of files in the plan.
   */
  onFileStart?: (item: DownloadPlanItem, index: number, total: number) => void;
  /**
   * Callback invoked after a file download completes (or is skipped).
   *
   * @param item  - The download plan item that was processed.
   * @param index - Zero-based index of this file in the plan.
   * @param total - Total number of files in the plan.
   */
  onFileComplete?: (item: DownloadPlanItem, index: number, total: number) => void;
  /** Per-file progress callback forwarded to the download worker. */
  onProgress?: (bytes: number) => void;
}

/** Result summary returned by {@link executePlan}. */
export interface ExecutePlanResult {
  /** Number of files successfully downloaded (or verified existing). */
  downloaded: number;
  /** Number of files skipped (already complete locally). */
  skipped: number;
  /** Number of files that failed to download or verify. */
  failed: number;
}

/**
 * Execute a download plan concurrently, reporting progress via callbacks.
 *
 * Uses `p-limit` for concurrency control. Each file is downloaded via
 * {@link downloadFile}. Files that are already present and pass integrity
 * checks are counted as skipped without being re-downloaded.
 *
 * @param plan    - The download plan from {@link buildPlan}.
 * @param adapter - The source adapter for generating download URLs.
 * @param repo    - The resolved repository (used for URL generation).
 * @param opts    - Execution options.
 * @returns       - A summary of downloaded, skipped, and failed files.
 */
export async function executePlan(
  plan: DownloadPlanItem[],
  adapter: SourceAdapter,
  repo: ResolvedRepo,
  opts: ExecutePlanOptions,
): Promise<ExecutePlanResult> {
  const threads = opts.threads ?? 3;
  const limit = pLimit(threads);
  const total = plan.length;

  const result: ExecutePlanResult = {
    downloaded: 0,
    skipped: 0,
    failed: 0,
  };

  if (total === 0) return result;

  const tasks = plan.map((item, index) =>
    limit(async () => {
      opts.onFileStart?.(item, index, total);

      try {
        const url = adapter.downloadUrl(repo, item.file.path);
        await downloadFile(item, url, {
          signal: opts.signal,
          onProgress: opts.onProgress,
        });

        // Determine if the file was actually downloaded or just verified.
        // If the .part file was never created (target existed), it was skipped.
        let wasSkipped = false;
        try {
          await stat(item.partPath);
          // .part existed -- download happened.
        } catch {
          // No .part file -- file was already complete.
          wasSkipped = true;
        }

        if (wasSkipped) {
          result.skipped++;
        } else {
          result.downloaded++;
        }
      } catch (err: unknown) {
        // Don't count abort as a failure.
        if (opts.signal?.aborted) {
          return;
        }
        result.failed++;
        const message = err instanceof Error ? err.message : String(err);
        console.error(`Failed to download ${item.file.path}: ${message}`);
      } finally {
        opts.onFileComplete?.(item, index, total);
      }
    }),
  );

  await Promise.all(tasks);

  return result;
}
