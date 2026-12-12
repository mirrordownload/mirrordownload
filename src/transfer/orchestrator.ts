/**
 * Download orchestrator — powered by @transferx/downloader.
 *
 * Builds a download plan from a resolved repository and a filter predicate,
 * then executes the plan using DownloadManager for concurrent downloads.
 */

import { join } from 'node:path';
import { stat } from 'node:fs/promises';
import type {
  RemoteFile,
  ResolvedRepo,
  DownloadPlanItem,
} from '../lib/types.js';
import type { SourceAdapter } from '../adapters/types.js';
import { downloadFile } from './worker.js';
import type { DownloadProgressInfo } from './worker.js';
import { normalizeDownloadThreads } from './progress.js';
import type { DownloadCompletionStatus } from './progress.js';

// ---------------------------------------------------------------------------
// Build download plan
// ---------------------------------------------------------------------------

/**
 * Build a download plan by filtering remote files and computing local target paths.
 *
 * @param repo      - The fully-resolved repository.
 * @param outputDir - Local output directory (e.g. `./models`).
 * @param filter    - Predicate that returns `true` for files to download.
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

    const targetPath = join(outputDir, file.path);

    items.push({ file, targetPath });
  }

  return items;
}

// ---------------------------------------------------------------------------
// Execute download plan
// ---------------------------------------------------------------------------

export interface ExecutePlanOptions {
  threads?: number;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** Directory for crash-safe resume sessions (default: `.transferx-downloads`). */
  storeDir?: string;
  /** Sustained low-throughput thresholds forwarded to the per-file worker. */
  lowSpeedThresholdBytesPerSecond?: number;
  lowSpeedDurationMs?: number;
  maxAutoRecoveries?: number;
  onFileStart?: (item: DownloadPlanItem, index: number, total: number) => void;
  onFileComplete?: (
    item: DownloadPlanItem,
    index: number,
    total: number,
    status: DownloadCompletionStatus,
  ) => void;
  onProgress?: (info: DownloadProgressInfo) => void;
}

export interface ExecutePlanResult {
  downloaded: number;
  skipped: number;
  failed: number;
}

/**
 * Execute a download plan concurrently.
 *
 * Each file is downloaded via @transferx/downloader which handles parallel
 * range downloads, resume, retry, and progress. Files that already exist
 * with correct size are counted as skipped.
 */
export async function executePlan(
  plan: DownloadPlanItem[],
  adapter: SourceAdapter,
  repo: ResolvedRepo,
  opts: ExecutePlanOptions,
): Promise<ExecutePlanResult> {
  const total = plan.length;
  const result: ExecutePlanResult = { downloaded: 0, skipped: 0, failed: 0 };

  if (total === 0) return result;

  // Determine concurrency: min of threads and plan size. Guard against
  // non-finite / non-positive values from the CLI (e.g. `--threads abc` parses
  // to NaN, `--threads 0` would make the batch loop spin forever).
  const rawThreads = opts.threads ?? 5;
  const threads = normalizeDownloadThreads(rawThreads);
  const concurrency = Math.min(threads, total);

  // Process files in batches of `concurrency`.
  for (let i = 0; i < total; i += concurrency) {
    if (opts.signal?.aborted) break;

    const batch = plan.slice(i, i + concurrency);
    const promises = batch.map((item, batchIdx) => {
      const index = i + batchIdx;
      opts.onFileStart?.(item, index, total);

      return (async () => {
        let completionStatus: DownloadCompletionStatus = 'failed';
        try {
          const url = adapter.downloadUrl(repo, item.file.path);

          // Quick skip: check if target file already exists with correct size.
          let wasSkipped = false;
          try {
            const stats = await stat(item.targetPath);
            if (item.file.size !== undefined && stats.size === item.file.size) {
              wasSkipped = true;
              completionStatus = 'skipped';
            }
          } catch {
            // File doesn't exist — proceed with download.
          }

          if (!wasSkipped) {
            await downloadFile(item, url, {
              signal: opts.signal,
              headers: opts.headers,
              onProgress: opts.onProgress,
              concurrency: threads,
              storeDir: opts.storeDir,
              lowSpeedThresholdBytesPerSecond: opts.lowSpeedThresholdBytesPerSecond,
              lowSpeedDurationMs: opts.lowSpeedDurationMs,
              maxAutoRecoveries: opts.maxAutoRecoveries,
            });
            completionStatus = 'downloaded';
          }

          result[wasSkipped ? 'skipped' : 'downloaded']++;
        } catch (err: unknown) {
          const cancelled = opts.signal?.aborted === true;
          completionStatus = cancelled ? 'cancelled' : 'failed';
          if (!cancelled) {
            result.failed++;
            const message = err instanceof Error ? err.message : String(err);
            console.error(`Failed to download ${item.file.path}: ${message}`);
          }
        } finally {
          opts.onFileComplete?.(item, index, total, completionStatus);
        }
      })();
    });

    await Promise.all(promises);
  }

  return result;
}
