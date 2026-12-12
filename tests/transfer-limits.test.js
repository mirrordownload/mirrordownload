import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseChunkSize,
  effectiveFileConcurrency,
  MAX_SOCKETS_PER_FILE,
} from '../dist/index.js';

/**
 * Regression guards for the Q4_K_M abort.
 *
 * Two independent defects produced "This operation was aborted":
 *   1. Dispatch concurrency exceeded the engine's real 8-socket pool, so chunks
 *      queued while their per-chunk timeout drained.
 *   2. Chunk size was hardcoded to 32 MiB against a fixed 120s budget, requiring
 *      a 273 KiB/s floor per socket. A collapsed CDN (~160 KiB/s) made progress
 *      structurally impossible.
 */

test('concurrency is clamped to the engine real socket ceiling', () => {
  assert.equal(MAX_SOCKETS_PER_FILE, 8);

  // User asks for more than the pool can open -> clamp, do not queue.
  assert.equal(effectiveFileConcurrency(64), 8);
  assert.equal(effectiveFileConcurrency(128), 8);

  // Values inside the ceiling are honoured as-is.
  assert.equal(effectiveFileConcurrency(1), 1);
  assert.equal(effectiveFileConcurrency(4), 4);
  assert.equal(effectiveFileConcurrency(8), 8);

  // Garbage from the CLI still resolves to something usable.
  assert.equal(effectiveFileConcurrency(undefined), 8);
  assert.equal(effectiveFileConcurrency(Number.NaN), 8);
  assert.equal(effectiveFileConcurrency(0), 8);
  assert.equal(effectiveFileConcurrency(-5), 8);
});

test('chunk size stays transferable at the minimum sustainable speed', () => {
  const FLOOR_BYTES_PER_SEC = 64 * 1024;
  const MIN_CHUNK = 1024 * 1024;

  for (const timeoutMs of [30_000, 60_000, 120_000, 300_000]) {
    const chunk = chooseChunkSize(timeoutMs);
    const seconds = timeoutMs / 1000;
    // Throughput a chunk demands to finish within its own budget.
    const requiredBytesPerSec = chunk / seconds;

    // The design contract: a chunk must be finishable at the floor speed.
    // Chunks are rounded DOWN to whole MiB, so they demand at most the floor.
    // The only exception is the physical 1 MiB minimum, which cannot shrink
    // further and therefore demands more when the budget is very tight.
    const hitMinimumChunk = chunk === MIN_CHUNK;
    assert.ok(
      requiredBytesPerSec <= FLOOR_BYTES_PER_SEC + 1 || hitMinimumChunk,
      `chunk ${chunk} over ${seconds}s demands ${Math.round(requiredBytesPerSec)} B/s, ` +
      `above the ${FLOOR_BYTES_PER_SEC} B/s target without hitting the 1 MiB minimum`,
    );

    assert.ok(chunk >= MIN_CHUNK, `chunk ${chunk} is below the 1 MiB floor`);
    assert.ok(chunk <= 32 * 1024 * 1024, `chunk ${chunk} exceeds the 32 MiB cap`);
    assert.equal(chunk % MIN_CHUNK, 0, `chunk ${chunk} is not a whole MiB`);
  }
});

test('a 1 MiB floor still beats a hardcoded 32 MiB chunk at every budget', () => {
  // Whatever the budget, the chosen chunk must never be larger than 32 MiB;
  // the failure mode was the pair, not either value alone.
  for (const timeoutMs of [10_000, 30_000, 60_000, 120_000, 600_000]) {
    assert.ok(chooseChunkSize(timeoutMs) <= 32 * 1024 * 1024);
  }
});

test('a slow CDN gets smaller chunks, not an aborted download', () => {
  // The production failure: 32 MiB chunks under a 120s budget needed 273 KiB/s
  // per socket; the run collapsed to ~160 KiB/s and aborted.
  const productionTimeoutMs = 120_000;
  const observedBytesPerSec = 160 * 1024;

  const chunk = chooseChunkSize(productionTimeoutMs);
  assert.ok(
    chunk < 32 * 1024 * 1024,
    'production timeout must no longer pair 32 MiB chunks with 120s',
  );

  const secondsNeeded = chunk / observedBytesPerSec;
  assert.ok(
    secondsNeeded < productionTimeoutMs / 1000,
    `chosen chunk ${chunk} needs ${Math.round(secondsNeeded)}s at the observed ` +
    `${observedBytesPerSec / 1024} KiB/s, still over the ${productionTimeoutMs / 1000}s budget`,
  );
});
