/**
 * Single-file download worker — powered by @transferx/downloader.
 *
 * Uses the library's parallel chunk engine with byte-level resume,
 * adaptive concurrency, and crash-safe session persistence.
 */

import { DownloadEngine, DownloadTask, ResumeStore } from '@transferx/downloader';
import type { DownloadProgress, DownloadSession } from '@transferx/downloader';
import { dirname } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { DownloadPlanItem } from '../lib/types.js';
import { getProxy, mirrorFetch, proxyFetch } from '../net/client.js';
import {
  LowSpeedMonitor,
  normalizeDownloadThreads,
} from './progress.js';
import type { DownloadProgressInfo } from './progress.js';

export type { DownloadProgressInfo } from './progress.js';

const DEFAULT_LOW_SPEED_THRESHOLD = 100 * 1024;
const DEFAULT_LOW_SPEED_DURATION_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 120_000;

/** Upper bound for a single chunk (the historical, throughput-optimal size). */
const DEFAULT_CHUNK_SIZE = 32 * 1024 * 1024;

/**
 * Slowest per-socket throughput a single chunk must still be able to finish
 * within `timeoutMs`. Below this the chunk could never complete, so the chunk
 * size is shrunk instead of the download failing.
 */
const MIN_SUSTAINED_BYTES_PER_SECOND = 64 * 1024;

export const DEFAULT_RESUME_STORE_DIR = '.transferx-downloads';

/**
 * Hard ceiling on sockets a single file download can actually use.
 *
 * `@transferx/downloader`'s PooledHttpClient clamps its undici.Pool to
 * `Math.min(Math.max(1, connections), 8)` regardless of what the engine asks
 * for, so eight is the real per-file ceiling — not 64.
 *
 * Asking for more than eight does not add sockets. It deepens the queue that
 * chunks sit in, and a queued chunk is still burning its per-chunk timeout
 * budget even though no bytes are moving. Keep dispatch at pool size so the
 * queue stays shallow.
 */
export const MAX_SOCKETS_PER_FILE = 8;

/** Smallest chunk worth splitting into (matches the engine's own 1 MiB floor). */
const MIN_CHUNK_SIZE = 1 * 1024 * 1024;

/**
 * Resolve the engine's initial concurrency for one file.
 *
 * Requested threads are honoured up to {@link MAX_SOCKETS_PER_FILE}; beyond
 * that they are clamped so dispatch matches real pool capacity.
 */
export function effectiveFileConcurrency(threads?: number): number {
  const requested = normalizeDownloadThreads(threads, MAX_SOCKETS_PER_FILE);
  return Math.max(1, Math.min(requested, MAX_SOCKETS_PER_FILE));
}

/**
 * Choose a chunk size that cannot outlive its own timeout budget.
 *
 * The engine applies `timeoutMs` to each chunk's whole wall clock — queue wait
 * plus transfer. That makes chunk size and timeout a fixed pair: a 32 MiB chunk
 * needs a sustained 273 KiB/s per socket to finish inside 120s, and anything
 * slower is guaranteed to abort no matter how many connections are open.
 * Because a CDN can collapse to ~160 KiB/s per socket, a fixed 32 MiB/120s pair
 * turns a temporary slowdown into a hard failure.
 *
 * Rather than only widening the timeout (which would let a genuinely stalled
 * socket hang around for longer), scale the chunk down so the *floor*
 * throughput a chunk tolerates stays low. The floor is held at
 * {@link MIN_SUSTAINED_BYTES_PER_SECOND}, which is well under what even a badly
 * degraded CDN delivers per socket.
 *
 * @param timeoutMs - Per-chunk budget in milliseconds.
 * @returns           Chunk size in bytes, clamped to [1 MiB, 32 MiB].
 */
export function chooseChunkSize(timeoutMs: number): number {
  const seconds = Math.max(1, timeoutMs / 1000);
  const byBudget = Math.floor(MIN_SUSTAINED_BYTES_PER_SECOND * seconds);
  const clamped = Math.max(MIN_CHUNK_SIZE, Math.min(DEFAULT_CHUNK_SIZE, byBudget));
  // Round down to a whole MiB so ranges stay clean and the tail chunk is even.
  return Math.max(MIN_CHUNK_SIZE, Math.floor(clamped / MIN_CHUNK_SIZE) * MIN_CHUNK_SIZE);
}

export interface DownloadFileOptions {
  signal?: AbortSignal;
  headers?: Record<string, string>;
  onProgress?: (info: DownloadProgressInfo) => void;
  concurrency?: number;
  lowSpeedThresholdBytesPerSecond?: number;
  lowSpeedDurationMs?: number;
  maxAutoRecoveries?: number;
  now?: () => number;
  storeDir?: string;
  /** Per-chunk transfer budget in ms (default 120s). */
  timeoutMs?: number;
}

/** Replicate the internal deriveSessionId from @transferx/downloader. */
function deriveSessionId(url: string, outputPath: string): string {
  return createHash('sha256')
    .update(`${url}\0${outputPath}`)
    .digest('hex')
    .slice(0, 16);
}

/**
 * Resolve a URL that may return 302 redirects.
 * Returns the final URL after following redirects.
 */
async function resolveUrl(
  url: string,
  opts?: { headers?: Record<string, string>; signal?: AbortSignal },
): Promise<string> {
  const res = await mirrorFetch(url, {
    method: 'HEAD',
    headers: opts?.headers,
    signal: opts?.signal,
    maxRetries: 1,
  });
  return res.url || url;
}

/**
 * Migrate an existing download session so the engine can resume with a new
 * signed URL.
 */
async function migrateSessionForNewUrl(
  storeDir: string,
  newUrl: string,
  outputPath: string,
): Promise<void> {
  const newId = deriveSessionId(newUrl, outputPath);
  const store = new ResumeStore(storeDir);

  const existing = await store.load(newId);
  if (existing) return;

  const all = await store.listAll();
  const match = all.find(
    (s) =>
      s.outputPath === outputPath &&
      (s.status === 'running' ||
        s.status === 'paused' ||
        s.status === 'cancelled' ||
        s.status === 'failed'),
  );

  if (!match) return;

  const migrated = {
    ...match,
    id: newId,
    url: newUrl,
    status: 'paused' as const,
    updatedAt: Date.now(),
  };
  await store.save(migrated);
  await store.delete(match.id);
}

function createEngine(opts: DownloadFileOptions): DownloadEngine {
  // Clamp advertised concurrency to real socket capacity. See MAX_SOCKETS_PER_FILE:
  // over-subscribing the pool only queues chunks against their own timeout.
  const initialConcurrency = effectiveFileConcurrency(opts.concurrency);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return new DownloadEngine({
    storeDir: opts.storeDir ?? DEFAULT_RESUME_STORE_DIR,
    config: {
      concurrency: {
        initial: initialConcurrency,
        // Ceiling is real socket capacity: letting the scheduler climb past it
        // only deepens the queue that chunks wait in while their per-chunk
        // timeout drains. Floor stays at 1 so error-rate scale-down still works.
        min: 1,
        max: MAX_SOCKETS_PER_FILE,
        adaptive: true,
      },
      // Size chunks against the timeout instead of assuming a fast link; a slow
      // CDN must produce smaller chunks, not an aborted download.
      chunkSize: chooseChunkSize(timeoutMs),
      progressIntervalMs: 200,
      timeoutMs,
      retry: {
        maxAttempts: 5,
        baseDelayMs: 500,
        maxDelayMs: 30_000,
        jitterMs: 500,
      },
      headers: opts.headers,
      fetch: getProxy() ? proxyFetch : undefined,
    },
  });
}

/**
 * Download a single file using @transferx/downloader.
 *
 * A sustained low-throughput window cancels the current task so TransferX
 * persists its session, then creates a new task that resumes from that
 * session. A DownloadTask is never started twice.
 */
export async function downloadFile(
  item: DownloadPlanItem,
  url: string,
  opts: DownloadFileOptions,
): Promise<void> {
  const { targetPath, file } = item;
  const clock = opts.now ?? (() => performance.now());
  const maxAutoRecoveries = Math.max(0, Math.floor(opts.maxAutoRecoveries ?? 1));

  await mkdir(dirname(targetPath), { recursive: true });

  const finalUrl = await resolveUrl(url, {
    headers: opts.headers,
    signal: opts.signal,
  });
  await migrateSessionForNewUrl(
    opts.storeDir ?? DEFAULT_RESUME_STORE_DIR,
    finalUrl,
    targetPath,
  );

  let recoveries = 0;

  while (true) {
    const engine = createEngine(opts);
    const task = engine.createTask(finalUrl, targetPath);
    const dl = new DownloadTask(task);
    const lowSpeedMonitor = new LowSpeedMonitor({
      thresholdBytesPerSecond:
        opts.lowSpeedThresholdBytesPerSecond ?? DEFAULT_LOW_SPEED_THRESHOLD,
      durationMs: opts.lowSpeedDurationMs ?? DEFAULT_LOW_SPEED_DURATION_MS,
    });

    let lastBytes: number | undefined;
    let lastTime: number | undefined;
    let downloadStartTime: number | undefined;
    let baselineBytes = 0;
    let recoveryRequested = false;
    let recoveryPromise: Promise<void> | undefined;
    let externalCancelPromise: Promise<void> | undefined;

    const requestRecovery = (): void => {
      if (
        recoveryRequested ||
        opts.signal?.aborted ||
        recoveries >= maxAutoRecoveries
      ) {
        return;
      }

      recoveryRequested = true;
      recoveries += 1;
      console.warn(
        `  CDN slow (${Math.round(opts.lowSpeedThresholdBytesPerSecond ?? DEFAULT_LOW_SPEED_THRESHOLD)} B/s); reconnecting with resume...`,
      );
      recoveryPromise = dl.cancel();
      void recoveryPromise.catch(() => undefined);
    };

    const onProgress = (p: DownloadProgress): void => {
      const now = clock();
      let speed = 0;

      if (lastBytes === undefined || lastTime === undefined) {
        baselineBytes = p.downloadedBytes;
        lastBytes = p.downloadedBytes;
        lastTime = now;
        downloadStartTime = now;
      } else {
        const elapsed = (now - lastTime) / 1000;
        if (elapsed > 0) {
          speed = Math.max(0, (p.downloadedBytes - lastBytes) / elapsed);
        }
        lastBytes = p.downloadedBytes;
        lastTime = now;
      }

      const elapsedSinceStart = downloadStartTime === undefined
        ? 0
        : Math.max(0, (now - downloadStartTime) / 1000);
      const averageSpeed = elapsedSinceStart > 0
        ? Math.max(0, (p.downloadedBytes - baselineBytes) / elapsedSinceStart)
        : 0;

      opts.onProgress?.({
        filePath: item.file.path,
        downloadedBytes: p.downloadedBytes,
        speed,
        averageSpeed,
      });

      if (
        maxAutoRecoveries > recoveries &&
        lowSpeedMonitor.update(speed, now)
      ) {
        requestRecovery();
      }
    };

    const onLog = ({ level, message }: { level: string; message: string }): void => {
      if (level === 'error') {
        console.error(`  [transferx] ${message}`);
      }
    };

    const onAbort = (): void => {
      externalCancelPromise ??= dl.cancel();
      void externalCancelPromise.catch(() => undefined);
    };

    dl.on('progress', onProgress);
    dl.on('log', onLog);
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const session: DownloadSession = await dl.start();

      if (file.size !== undefined && session.downloadedBytes !== file.size) {
        throw new Error(
          `Size mismatch for ${file.path}: expected ${file.size}, got ${session.downloadedBytes}`,
        );
      }

      return;
    } catch (err: unknown) {
      if (recoveryRequested) {
        await recoveryPromise;
        continue;
      }

      if (opts.signal?.aborted) {
        await externalCancelPromise;
      }
      throw normalizeTransferError(err, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    } finally {
      dl.off('progress', onProgress);
      dl.off('log', onLog);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }
}

/**
 * Give a bare "This operation was aborted" a meaning the operator can act on.
 *
 * A chunk whose per-chunk timeout fires surfaces as category "unknown" with
 * that opaque message, so a stall caused by queueing/Pool saturation is
 * indistinguishable from a generic failure. Re-label it as a timeout and say
 * what the budget actually competed with.
 */
function normalizeTransferError(err: unknown, timeoutMs: number): unknown {
  if (!(err instanceof Error)) return err;

  const isAbortLike =
    err.name === 'AbortError' ||
    err.name === 'TimeoutError' ||
    /operation was aborted/i.test(err.message);

  if (!isAbortLike) return err;

  const annotated = new Error(
    `Transfer aborted after the ${Math.round(timeoutMs / 1000)}s per-chunk budget ` +
    `expired (${err.message}). A chunk that finishes queueing for a socket only to ` +
    `start transferring late will hit this; reduce --threads if it recurs.`,
  );
  annotated.name = 'TransferTimeoutError';
  return annotated;
}
