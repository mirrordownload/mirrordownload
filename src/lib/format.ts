/**
 * Formatting utilities for mirror-downloader.
 *
 * Provides human-readable byte sizes, durations, path truncation, and
 * re-exports the `chalk` library for terminal styling.
 */

import chalk from 'chalk';

// ---------------------------------------------------------------------------
// Re-export chalk so consumers can import from this module
// ---------------------------------------------------------------------------

export { chalk };

// ---------------------------------------------------------------------------
// formatBytes
// ---------------------------------------------------------------------------

const BYTE_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB'] as const;

/**
 * Format a byte count into a human-readable string using binary (IEC) units.
 *
 * @param bytes - The number of bytes.
 * @returns     - A formatted string, e.g. `"1.50 GiB"`.
 */
export function formatBytes(bytes: number): string {
  if (bytes < 0) {
    return `-${formatBytes(-bytes)}`;
  }

  if (bytes === 0) {
    return '0 B';
  }

  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    BYTE_UNITS.length - 1,
  );

  const value = bytes / 1024 ** exponent;
  const unit = BYTE_UNITS[exponent];

  // Show two decimal places for units above B; for B show no decimals.
  if (exponent === 0) {
    return `${bytes} ${unit}`;
  }

  return `${value.toFixed(2)} ${unit}`;
}

// ---------------------------------------------------------------------------
// formatDuration
// ---------------------------------------------------------------------------

/**
 * Format a duration in milliseconds into a human-readable string.
 *
 * Examples:
 * - `0` -> `"0ms"`
 * - `1500` -> `"1.5s"`
 * - `90_000` -> `"1m 30s"`
 * - `3_661_000` -> `"1h 1m 1s"`
 *
 * @param ms - Duration in milliseconds.
 * @returns  - A human-readable string.
 */
export function formatDuration(ms: number): string {
  if (ms < 0) {
    return `-${formatDuration(-ms)}`;
  }

  if (ms === 0) {
    return '0ms';
  }

  const parts: string[] = [];

  const totalSeconds = Math.floor(ms / 1000);
  const remainingMs = ms % 1000;

  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    parts.push(`${hours}h`);
  }

  if (minutes > 0) {
    parts.push(`${minutes}m`);
  }

  if (seconds > 0) {
    parts.push(`${seconds}s`);
  }

  // Only show milliseconds if the total duration is under one minute.
  if (parts.length === 0 || (parts.length === 1 && parts[0] === '0s')) {
    return `${remainingMs}ms`;
  }

  return parts.join(' ');
}

// ---------------------------------------------------------------------------
// truncatePath
// ---------------------------------------------------------------------------

/** Default maximum display length for a truncated path. */
const DEFAULT_MAX_LEN = 60;

/**
 * Truncate a file path to fit within a maximum display length.
 *
 * If the path is longer than `maxLen`, the beginning and/or end are replaced
 * with an ellipsis character (…) so the tail (filename) is usually preserved.
 *
 * @param p       - The path to truncate.
 * @param maxLen  - Maximum number of characters (default 60).
 * @returns       - The (possibly truncated) path string.
 */
export function truncatePath(p: string, maxLen: number = DEFAULT_MAX_LEN): string {
  if (p.length <= maxLen) {
    return p;
  }

  // Reserve 1 char for the ellipsis.
  const available = maxLen - 1;

  // Keep as much of the tail (filename) as possible.
  const tailLen = Math.min(available, Math.floor(available * 0.7));
  const headLen = available - tailLen;

  const head = p.slice(0, headLen);
  const tail = p.slice(p.length - tailLen);

  return `${head}…${tail}`;
}

// ---------------------------------------------------------------------------
// formatSpeed
// ---------------------------------------------------------------------------

/**
 * Format a speed in bytes per second into a human-readable string.
 *
 * @param bytesPerSecond - Speed in bytes per second.
 * @returns              - A formatted string, e.g. `"12.50 MiB/s"`.
 */
export function formatSpeed(bytesPerSecond: number): string {
  if (bytesPerSecond < 0) {
    return `-${formatSpeed(-bytesPerSecond)}`;
  }

  if (bytesPerSecond === 0) {
    return '0 B/s';
  }

  const exponent = Math.min(
    Math.floor(Math.log(bytesPerSecond) / Math.log(1024)),
    BYTE_UNITS.length - 1,
  );

  const value = bytesPerSecond / 1024 ** exponent;
  const unit = BYTE_UNITS[exponent];

  return `${value.toFixed(2)} ${unit}/s`;
}
