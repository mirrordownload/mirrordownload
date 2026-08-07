/**
 * Single-file download worker.
 *
 * Decides between streaming (for small files or servers without range
 * support) and chunked parallel download (for large files with range
 * support). Handles resume from partial `.part` files and verifies
 * integrity after download.
 */

import { stat, rename, unlink, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { open } from 'node:fs/promises';
import { headRequest, streamDownload } from '../net/client.js';
import type { DownloadPlanItem } from '../lib/types.js';
import {
  loadResume,
  saveResume,
  initResume,
} from './resume.js';
import { makeChunks, downloadChunks } from './chunks.js';
import { verifyFile } from './verify.js';

/** Threshold in bytes above which chunked download is preferred. */
const CHUNK_THRESHOLD = 4 * 1024 * 1024; // 4 MiB

/** Default chunk size for parallel downloads. */
const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024; // 8 MiB

/** Options for {@link downloadFile}. */
export interface DownloadFileOptions {
  /** Abort signal for cancelling the download. */
  signal?: AbortSignal;
  /** Extra HTTP headers (e.g. authentication). */
  headers?: Record<string, string>;
  /** Progress callback invoked with cumulative bytes downloaded. */
  onProgress?: (bytes: number) => void;
}

/**
 * Download a single file, choosing the optimal strategy:
 *
 * 1. **Already complete** -- If the target file exists and passes integrity
 *    checks, skip the download entirely.
 * 2. **Chunked download** -- If the server supports `Accept-Ranges: bytes`
 *    and the file exceeds 4 MiB, download in parallel chunks with resume
 *    support.
 * 3. **Streaming download** -- For smaller files or servers without range
 *    support, stream the file to disk (with resume from `.part` file).
 *
 * After a successful download the file is verified against expected hashes
 * and size, then renamed from the `.part` path to the final target path.
 *
 * @param item - The download plan item (paths, file metadata, resume state).
 * @param url  - Direct download URL for the file.
 * @param opts - Download options.
 * @throws     - If download or verification fails.
 */
export async function downloadFile(
  item: DownloadPlanItem,
  url: string,
  opts: DownloadFileOptions,
): Promise<void> {
  const { file, targetPath, partPath, statePath } = item;

  // Ensure parent directories exist.
  await mkdir(dirname(targetPath), { recursive: true });

  // -----------------------------------------------------------------------
  // 1. Check if the target file is already complete.
  // -----------------------------------------------------------------------
  try {
    const result = await verifyFile(targetPath, {
      sha256: file.sha256,
      md5: file.md5,
      size: file.size,
    });
    if (result.ok) {
      opts.onProgress?.(file.size ?? 0);
      return;
    }
  } catch {
    // File doesn't exist or is unreadable -- proceed with download.
  }

  // -----------------------------------------------------------------------
  // 2. Probe for range support and file size.
  // -----------------------------------------------------------------------
  let contentLength: number | undefined;
  let acceptRanges = false;

  try {
    const head = await headRequest(url, {
      headers: opts.headers,
      signal: opts.signal,
    });
    contentLength = head.contentLength;
    acceptRanges = head.acceptRanges ?? false;
  } catch {
    // HEAD request failed -- fall back to streaming.
  }

  // Determine total file size: prefer remote, fall back to manifest.
  const totalBytes = contentLength ?? file.size;

  // -----------------------------------------------------------------------
  // 3. Choose download strategy.
  // -----------------------------------------------------------------------
  if (
    acceptRanges &&
    totalBytes !== undefined &&
    totalBytes > CHUNK_THRESHOLD
  ) {
    // --- Chunked parallel download with resume ---
    await chunkedDownload(url, partPath, statePath, totalBytes, opts);

    // Rename .part to final target after chunked download completes.
    await rename(partPath, targetPath);
  } else {
    // --- Streaming download with resume from .part ---
    await streamingDownload(url, partPath, targetPath, opts);
  }

  // -----------------------------------------------------------------------
  // 4. Verify integrity.
  // -----------------------------------------------------------------------
  const verification = await verifyFile(targetPath, {
    sha256: file.sha256,
    md5: file.md5,
    size: file.size,
  });

  if (!verification.ok) {
    // Cleanup the corrupted file so the next run retries.
    try { await unlink(targetPath); } catch { /* ignore */ }
    throw new Error(
      `Integrity check failed for ${file.path}: ${verification.error}`,
    );
  }

  // Clean up resume state after successful download.
  try { await unlink(statePath); } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Chunked download path
// ---------------------------------------------------------------------------

async function chunkedDownload(
  url: string,
  partPath: string,
  statePath: string,
  totalBytes: number,
  opts: DownloadFileOptions,
): Promise<void> {
  // Load or initialise resume state.
  let state = await loadResume(statePath);
  if (!state || state.totalBytes !== totalBytes) {
    state = initResume(totalBytes, DEFAULT_CHUNK_SIZE);
    await saveResume(statePath, state);
  }

  const byteRanges = makeChunks(totalBytes, DEFAULT_CHUNK_SIZE);

  await downloadChunks(url, byteRanges, partPath, state, {
    signal: opts.signal,
    headers: opts.headers,
    onProgress: opts.onProgress,
  });

  // Persist final resume state (all chunks complete).
  await saveResume(statePath, state);
}

// ---------------------------------------------------------------------------
// Streaming download path
// ---------------------------------------------------------------------------

async function streamingDownload(
  url: string,
  partPath: string,
  targetPath: string,
  opts: DownloadFileOptions,
): Promise<void> {
  // Determine resume offset from existing .part file.
  let resumeOffset = 0;
  try {
    const stats = await stat(partPath);
    resumeOffset = stats.size;
  } catch {
    // No existing .part file -- start from the beginning.
  }

  // Build range header if resuming.
  const headers: Record<string, string> = { ...opts.headers };
  if (resumeOffset > 0) {
    headers.Range = `bytes=${resumeOffset}-`;
  }

  const fileHandle = await open(partPath, resumeOffset > 0 ? 'r+' : 'w');

  try {
    let totalBytes = resumeOffset;

    for await (const data of streamDownload(url, {
      signal: opts.signal,
      headers,
      onProgress: (bytes) => {
        opts.onProgress?.(resumeOffset + bytes);
      },
    })) {
      await fileHandle.write(data, 0, data.length, totalBytes);
      totalBytes += data.length;
    }
  } finally {
    await fileHandle.close();
  }

  // Rename .part to final target.
  await rename(partPath, targetPath);
}
