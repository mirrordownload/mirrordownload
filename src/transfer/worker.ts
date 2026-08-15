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
import { mirrorFetch } from '../net/client.js';

export interface DownloadProgressInfo {
  downloadedBytes: number;
  speed: number; // bytes per second
  averageSpeed: number; // bytes per second since start
}

export interface DownloadFileOptions {
  signal?: AbortSignal;
  headers?: Record<string, string>;
  onProgress?: (info: DownloadProgressInfo) => void;
  concurrency?: number;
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
 *
 * The engine derives session IDs via `sha256(url + "\0" + outputPath)`.
 * When the upstream provides a fresh signed CDN URL on each restart, the ID
 * changes and the engine treats it as a new download — losing all progress.
 *
 * This function scans the ResumeStore for any session targeting the same
 * `outputPath`, then re-saves it under the new URL's session ID. The engine
 * then finds the old chunks and resumes from where it left off.
 */
async function migrateSessionForNewUrl(
  storeDir: string,
  newUrl: string,
  outputPath: string,
): Promise<void> {
  const newId = deriveSessionId(newUrl, outputPath);
  const store = new ResumeStore(storeDir);

  // Already have a session for this exact URL — nothing to migrate.
  const existing = await store.load(newId);
  if (existing) return;

  // Scan all sessions to find one targeting the same output file.
  const all = await store.listAll();
  const match = all.find(
    (s) =>
      s.outputPath === outputPath &&
      (s.status === 'running' || s.status === 'paused' || s.status === 'cancelled'),
  );

  if (!match) return;

  // Migrate: update URL and save under the new session ID.
  const migrated = {
    ...match,
    id: newId,
    url: newUrl,
    status: 'paused' as const,
    updatedAt: Date.now(),
  };
  await store.save(migrated);

  // Remove the old session file so the engine doesn't get confused.
  await store.delete(match.id);
}

/**
 * Download a single file using @transferx/downloader.
 *
 * Creates a fresh engine per file to ensure correct concurrency and headers.
 * The library handles parallel range downloads, byte-level resume, retry,
 * adaptive concurrency, and graceful fallback for non-range servers.
 */
export async function downloadFile(
  item: DownloadPlanItem,
  url: string,
  opts: DownloadFileOptions,
): Promise<void> {
  const { targetPath, file } = item;

  // Ensure parent directories exist.
  await mkdir(dirname(targetPath), { recursive: true });

  // Resolve redirects first — the library's range requests won't follow 302.
  const finalUrl = await resolveUrl(url, {
    headers: opts.headers,
    signal: opts.signal,
  });

  // Migrate any existing session from a previous signed URL so the engine
  // can resume with the fresh URL. This fixes the core resume problem:
  // signed CDN URLs change on every restart, producing a different session ID.
  await migrateSessionForNewUrl('.transferx-downloads', finalUrl, targetPath);

  // Create a fresh engine per file for correct concurrency and headers.
  const engine = new DownloadEngine({
    config: {
      concurrency: {
        initial: opts.concurrency ?? 32,
        min: 8,
        max: 64,
        adaptive: true,
      },
      chunkSize: 32 * 1024 * 1024, // 32 MiB chunks for large files
      progressIntervalMs: 200,
      timeoutMs: 120_000,
      retry: {
        maxAttempts: 5,
        baseDelayMs: 500,
        maxDelayMs: 30_000,
        jitterMs: 500,
      },
      headers: opts.headers,
    },
  });

  const task = engine.createTask(finalUrl, targetPath);
  const dl = new DownloadTask(task);

  // Track download speed
  let lastBytes = 0;
  let lastTime = Date.now();
  let totalStartTime = Date.now();
  let hasBaseline = false;
  let currentSpeed = 0;
  let averageSpeed = 0;

  // Forward progress to the caller with speed info.
  dl.on('progress', (p: DownloadProgress) => {
    const now = Date.now();

    // First event establishes the baseline only. This matters for resumed
    // downloads, where downloadedBytes already includes pre-existing bytes —
    // counting them as fresh would spike the reported speed.
    if (!hasBaseline) {
      lastBytes = p.downloadedBytes;
      lastTime = now;
      hasBaseline = true;
      return;
    }

    const elapsed = (now - lastTime) / 1000; // seconds
    if (elapsed >= 0.5) { // Update speed every 0.5 seconds
      const bytesDiff = p.downloadedBytes - lastBytes;
      currentSpeed = bytesDiff / elapsed;
      const totalElapsed = (now - totalStartTime) / 1000;
      averageSpeed = p.downloadedBytes / totalElapsed;
      lastBytes = p.downloadedBytes;
      lastTime = now;

      opts.onProgress?.({
        downloadedBytes: p.downloadedBytes,
        speed: currentSpeed,
        averageSpeed: averageSpeed,
      });
    }
  });

  // Surface errors from the library.
  dl.on('log', ({ level, message }) => {
    if (level === 'error') {
      console.error(`  [transferx] ${message}`);
    }
  });

  // Wire up abort signal.
  if (opts.signal) {
    opts.signal.addEventListener('abort', () => {
      dl.cancel();
    }, { once: true });
  }

  // Start the download (blocks until complete or failed).
  const session: DownloadSession = await dl.start();

  // Verify final file size if expected metadata is available.
  if (file.size !== undefined && session.downloadedBytes !== file.size) {
    throw new Error(
      `Size mismatch for ${file.path}: expected ${file.size}, got ${session.downloadedBytes}`,
    );
  }
}
