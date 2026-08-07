/**
 * Chunked parallel download.
 *
 * Splits a file into byte ranges and downloads them concurrently using
 * p-limit for concurrency control. Writes are performed at the correct
 * offsets via random-access file handles so chunks can be downloaded
 * in any order.
 */

import { open } from 'node:fs/promises';
import pLimit from 'p-limit';
import { streamDownload } from '../net/client.js';
import type { ResumeState } from '../lib/types.js';
import { isChunkComplete, markChunkComplete, saveResume } from './resume.js';

// ---------------------------------------------------------------------------
// Chunk boundaries
// ---------------------------------------------------------------------------

/**
 * Split a total byte size into fixed-size ranges.
 *
 * @param totalSize - Total size of the file in bytes.
 * @param chunkSize - Maximum size of each chunk in bytes.
 * @returns         - An array of `{ start, end }` byte ranges. The last chunk
 *                    may be smaller than `chunkSize`. `end` is exclusive.
 *
 * @example
 * ```ts
 * makeChunks(10, 3); // [{start:0,end:3}, {start:3,end:6}, {start:6,end:9}, {start:9,end:10}]
 * ```
 */
export function makeChunks(
  totalSize: number,
  chunkSize: number,
): Array<{ start: number; end: number }> {
  const chunks: Array<{ start: number; end: number }> = [];
  let offset = 0;

  while (offset < totalSize) {
    const end = Math.min(offset + chunkSize, totalSize);
    chunks.push({ start: offset, end });
    offset = end;
  }

  return chunks;
}

// ---------------------------------------------------------------------------
// Chunk download
// ---------------------------------------------------------------------------

/** Options for {@link downloadChunks}. */
export interface DownloadChunksOptions {
  /** Abort signal for cancelling the download. */
  signal?: AbortSignal;
  /** Extra HTTP headers (e.g. authentication). */
  headers?: Record<string, string>;
  /** Maximum number of concurrent chunk downloads (default: 4). */
  concurrency?: number;
  /** Progress callback invoked with cumulative bytes downloaded. */
  onProgress?: (bytes: number) => void;
}

/**
 * Download a file in parallel chunks, writing each chunk at the correct
 * offset within the target file.
 *
 * Already-completed chunks (per the resume state) are skipped. After each
 * chunk finishes, the resume state is updated on disk so progress survives
 * interruptions.
 *
 * @param url       - Direct download URL for the file.
 * @param chunks    - Byte ranges to download (from {@link makeChunks}).
 * @param partPath  - Path to the temporary `.part` file being assembled.
 * @param state     - Resume state tracking chunk completion (mutated in place).
 * @param opts      - Download options.
 */
export async function downloadChunks(
  url: string,
  chunks: Array<{ start: number; end: number }>,
  partPath: string,
  state: ResumeState,
  opts: DownloadChunksOptions,
): Promise<void> {
  const concurrency = opts.concurrency ?? 4;
  const limit = pLimit(concurrency);

  // Open the file once for random-access writes.
  const fileHandle = await open(partPath, 'r+');

  try {
    let downloadedBytes = 0;

    // Count bytes already completed so the initial progress is correct.
    for (const chunk of state.chunks) {
      if (chunk.completed) {
        downloadedBytes += chunk.end - chunk.start;
      }
    }

    const tasks = state.chunks.map((chunkState) =>
      limit(async () => {
        // Skip already-completed chunks.
        if (isChunkComplete(state, chunkState.index)) {
          return;
        }

        // Build the byte range header for this chunk.
        const rangeStart = chunkState.start;
        const rangeEnd = chunkState.end - 1; // Range header is inclusive.
        const rangeHeader: Record<string, string> = {
          ...opts.headers,
          Range: `bytes=${rangeStart}-${rangeEnd}`,
        };

        // Download the chunk as a stream.
        let chunkBytes = 0;
        for await (const data of streamDownload(url, {
          signal: opts.signal,
          headers: rangeHeader,
        })) {
          // Write data at the correct offset.
          await fileHandle.write(data, 0, data.length, rangeStart + chunkBytes);
          chunkBytes += data.length;

          // Update cumulative progress.
          const totalSoFar = downloadedBytes + chunkBytes;
          opts.onProgress?.(totalSoFar);
        }

        // Verify we got the expected number of bytes.
        const expectedSize = chunkState.end - chunkState.start;
        if (chunkBytes !== expectedSize) {
          throw new Error(
            `Chunk ${chunkState.index} size mismatch: expected ${expectedSize} bytes, received ${chunkBytes} bytes`,
          );
        }

        // Mark the chunk as completed and persist.
        markChunkComplete(state, chunkState.index);
        downloadedBytes += chunkBytes;
        opts.onProgress?.(downloadedBytes);
      }),
    );

    await Promise.all(tasks);
  } finally {
    await fileHandle.close();
  }
}
