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

export const DEFAULT_RESUME_STORE_DIR = '.transferx-downloads';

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
  const initialConcurrency = Math.min(
    normalizeDownloadThreads(opts.concurrency, 16),
    64,
  );

  return new DownloadEngine({
    storeDir: opts.storeDir ?? DEFAULT_RESUME_STORE_DIR,
    config: {
      concurrency: {
        initial: initialConcurrency,
        min: Math.min(initialConcurrency, 8),
        max: Math.max(64, initialConcurrency),
        adaptive: true,
      },
      chunkSize: 32 * 1024 * 1024,
      progressIntervalMs: 200,
      timeoutMs: 120_000,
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
      throw err;
    } finally {
      dl.off('progress', onProgress);
      dl.off('log', onLog);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }
}
