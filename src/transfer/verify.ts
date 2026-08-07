/**
 * File integrity verification.
 *
 * Computes SHA-256 and MD5 hashes of a local file via streaming, and
 * verifies a downloaded file against expected hashes and size.
 */

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';

// ---------------------------------------------------------------------------
// Low-level hashing
// ---------------------------------------------------------------------------

/**
 * Stream a file through SHA-256 and return the hex digest.
 *
 * @param filePath - Absolute path to the file.
 * @returns        - Lowercase hex-encoded SHA-256 digest.
 */
export async function hashFileSha256(filePath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);

    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

/**
 * Stream a file through MD5 and return the hex digest.
 *
 * @param filePath - Absolute path to the file.
 * @returns        - Lowercase hex-encoded MD5 digest.
 */
export async function hashFileMd5(filePath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash('md5');
    const stream = createReadStream(filePath);

    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

/**
 * Verify a downloaded file against expected hashes and/or size.
 *
 * All provided checks must pass for the result to be `{ ok: true }`.
 * If no checks are specified the file is considered valid.
 *
 * @param filePath - Absolute path to the downloaded file.
 * @param expected - Expected hash digests and/or file size.
 * @param expected.sha256 - Expected SHA-256 hex digest.
 * @param expected.md5    - Expected MD5 hex digest.
 * @param expected.size   - Expected file size in bytes.
 * @returns               - `{ ok: true }` if all checks pass, or
 *                          `{ ok: false, error }` with a description of the
 *                          first mismatch encountered.
 */
export async function verifyFile(
  filePath: string,
  expected: { sha256?: string; md5?: string; size?: number },
): Promise<{ ok: boolean; error?: string }> {
  // Size check (cheapest, run first).
  if (expected.size !== undefined) {
    try {
      const stats = await stat(filePath);
      if (stats.size !== expected.size) {
        return {
          ok: false,
          error: `Size mismatch: expected ${expected.size} bytes, got ${stats.size} bytes`,
        };
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, error: `Failed to stat file: ${message}` };
    }
  }

  // SHA-256 check.
  if (expected.sha256 !== undefined) {
    try {
      const actual = await hashFileSha256(filePath);
      if (actual !== expected.sha256) {
        return {
          ok: false,
          error: `SHA-256 mismatch: expected ${expected.sha256}, got ${actual}`,
        };
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, error: `Failed to compute SHA-256: ${message}` };
    }
  }

  // MD5 check.
  if (expected.md5 !== undefined) {
    try {
      const actual = await hashFileMd5(filePath);
      if (actual !== expected.md5) {
        return {
          ok: false,
          error: `MD5 mismatch: expected ${expected.md5}, got ${actual}`,
        };
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, error: `Failed to compute MD5: ${message}` };
    }
  }

  return { ok: true };
}
