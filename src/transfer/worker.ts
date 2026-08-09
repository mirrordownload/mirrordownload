/**
 * Single-file download worker — powered by @transferx/downloader.
 *
 * Uses the library's parallel chunk engine with byte-level resume,
 * adaptive concurrency, and crash-safe session persistence.
 */

import { DownloadEngine, DownloadTask } from '@transferx/downloader';
import type { DownloadProgress, DownloadSession } from '@transferx/downloader';
import { dirname } from 'node:path';
import { mkdir } from 'node:fs/promises';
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
  let currentSpeed = 0;
  let averageSpeed = 0;

  // Forward progress to the caller with speed info.
  dl.on('progress', (p: DownloadProgress) => {
    const now = Date.now();
    const elapsed = (now - lastTime) / 1000; // seconds
    const totalElapsed = (now - totalStartTime) / 1000;

    if (elapsed >= 0.5) { // Update speed every 0.5 seconds
      const bytesDiff = p.downloadedBytes - lastBytes;
      currentSpeed = bytesDiff / elapsed;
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
