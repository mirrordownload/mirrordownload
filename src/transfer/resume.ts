/**
 * Resume state management for chunked downloads.
 *
 * Tracks per-chunk completion so interrupted downloads can be resumed
 * without re-downloading completed portions.
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ResumeState, ChunkState } from '../lib/types.js';

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

/**
 * Load a resume state from disk.
 *
 * @param statePath - Absolute path to the JSON resume-state file.
 * @returns         - The persisted {@link ResumeState}, or `null` if the file
 *                    does not exist or cannot be parsed.
 */
export async function loadResume(statePath: string): Promise<ResumeState | null> {
  try {
    const raw = await readFile(statePath, 'utf-8');
    const parsed: unknown = JSON.parse(raw);

    // Minimal shape validation
    if (
      parsed &&
      typeof parsed === 'object' &&
      'chunks' in (parsed as Record<string, unknown>) &&
      'totalBytes' in (parsed as Record<string, unknown>) &&
      Array.isArray((parsed as ResumeState).chunks) &&
      typeof (parsed as ResumeState).totalBytes === 'number'
    ) {
      return parsed as ResumeState;
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Persist a resume state to disk, creating parent directories as needed.
 *
 * @param statePath - Absolute path to write the JSON resume-state file.
 * @param state     - The resume state to persist.
 */
export async function saveResume(
  statePath: string,
  state: ResumeState,
): Promise<void> {
  await mkdir(dirname(statePath), { recursive: true });
  await writeFile(statePath, JSON.stringify(state, null, 2), 'utf-8');
}

// ---------------------------------------------------------------------------
// Initialisation
// ---------------------------------------------------------------------------

/**
 * Create a fresh {@link ResumeState} with chunk boundaries computed from
 * the total file size and desired chunk size.
 *
 * All chunks start as incomplete.
 *
 * @param totalBytes - Total size of the file in bytes.
 * @param chunkSize  - Desired size of each chunk in bytes.
 * @returns          - A new {@link ResumeState} with no completed chunks.
 */
export function initResume(totalBytes: number, chunkSize: number): ResumeState {
  const chunks: ChunkState[] = [];
  let offset = 0;
  let index = 0;

  while (offset < totalBytes) {
    const end = Math.min(offset + chunkSize, totalBytes);
    chunks.push({
      index,
      start: offset,
      end,
      completed: false,
    });
    offset = end;
    index++;
  }

  return { chunks, totalBytes };
}

// ---------------------------------------------------------------------------
// Query helpers
// ---------------------------------------------------------------------------

/**
 * Check whether a specific chunk has been fully downloaded.
 *
 * @param state - Current resume state.
 * @param index - Zero-based chunk index.
 * @returns     - `true` if the chunk is marked complete.
 */
export function isChunkComplete(state: ResumeState, index: number): boolean {
  const chunk = state.chunks[index];
  return chunk?.completed === true;
}

// ---------------------------------------------------------------------------
// Mutation helpers
// ---------------------------------------------------------------------------

/**
 * Mark a chunk as fully downloaded.
 *
 * @param state - Current resume state (mutated in place).
 * @param index - Zero-based chunk index to mark complete.
 */
export function markChunkComplete(state: ResumeState, index: number): void {
  const chunk = state.chunks[index];
  if (chunk) {
    chunk.completed = true;
  }
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

/**
 * Sum the byte sizes of all completed chunks.
 *
 * @param state - Current resume state.
 * @returns     - Total number of bytes downloaded so far.
 */
export function completedBytes(state: ResumeState): number {
  let total = 0;
  for (const chunk of state.chunks) {
    if (chunk.completed) {
      total += chunk.end - chunk.start;
    }
  }
  return total;
}
