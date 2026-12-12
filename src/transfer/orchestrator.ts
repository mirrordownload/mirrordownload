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
import { ResumeStore } from '@transferx/downloader';
import type { DownloadSession } from '@transferx/downloader';
import { downloadFile, MAX_SOCKETS_PER_FILE, DEFAULT_RESUME_STORE_DIR } from './worker.js';
import type { DownloadProgressInfo } from './worker.js';
import { normalizeDownloadThreads, DEFAULT_PARALLEL_FILES } from './progress.js';
import type { DownloadCompletionStatus } from './progress.js';

// ---------------------------------------------------------------------------
// Partial-download detection
// ---------------------------------------------------------------------------

/** Session states that mean "this file still has bytes missing on disk". */
const UNFINISHED_SESSION_STATES = new Set([
  'running',
  'paused',
  'cancelled',
  'failed',
]);

/**
 * Does the resume store still hold an unfinished session for this file?
 *
 * `@transferx/downloader` pre-allocates the output file with ftruncate() before
 * transferring, so a partial download has the FULL target size on disk. A
 * size-only completion check therefore reports a corrupt file as complete.
 * An unfinished session is the reliable evidence that bytes are still missing.
 *
 * @param storeDir   Resume-store directory used by the engine.
 * @param outputPath Absolute path of the file being downloaded.
 */
export async function hasUnfinishedSession(
  storeDir: string,
  outputPath: string,
): Promise<boolean> {
  try {
    const store = new ResumeStore(storeDir);
    const sessions: DownloadSession[] = await store.listAll();
    return sessions.some(
      (s) => s.outputPath === outputPath && UNFINISHED_SESSION_STATES.has(s.status),
    );
  } catch {
    // An unreadable store means we cannot prove the file is complete. Let the
    // engine resume instead of trusting a size match: a needless resume costs
    // bandwidth, a wrong "complete" ships a corrupt model.
    return true;
  }
}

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

  // `threads` bounds how many FILES run at once. It must not be reused as the
  // per-file socket count: `--threads 3` used to cap every file at 3 sockets,
  // so a 3-file plan opened ~9 sockets total instead of 24 and ran at a
  // fraction of the available bandwidth. Each file now always gets the full
  // pool, which is what "just go as fast as the link allows" means.
  const rawThreads = opts.threads ?? DEFAULT_PARALLEL_FILES;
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

          // Skip only when the file is genuinely complete.
          //
          // A size match alone is NOT proof of completeness: the engine calls
          // ftruncate() to pre-allocate the full extent before transferring, so
          // an interrupted run leaves a file whose size already equals the
          // target size while most of its bytes are still zeros. Trusting size
          // alone made a re-run "skip" such a file and silently report success
          // on a corrupt download.
          //
          // The authoritative signal is the resume store: if an unfinished
          // session exists for this path, the file is partial no matter what
          // its size says.
          let wasSkipped = false;
          try {
            const stats = await stat(item.targetPath);
            if (item.file.size !== undefined && stats.size === item.file.size) {
              const hasPartialSession = await hasUnfinishedSession(
                opts.storeDir ?? DEFAULT_RESUME_STORE_DIR,
                item.targetPath,
              );
              if (!hasPartialSession) {
                wasSkipped = true;
                completionStatus = 'skipped';
              }
            }
          } catch {
            // File doesn't exist — proceed with download.
          }

          if (!wasSkipped) {
            await downloadFile(item, url, {
              signal: opts.signal,
              headers: opts.headers,
              onProgress: opts.onProgress,
              // Always saturate the per-file pool; `threads` only decides how
              // many files run concurrently.
              concurrency: MAX_SOCKETS_PER_FILE,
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
