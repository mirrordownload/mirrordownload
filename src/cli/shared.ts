/**
 * Shared CLI option definitions for mirrordl.
 *
 * Provides reusable option helpers for the `probe` and `pull` commands,
 * and small parsers that convert raw CLI strings into typed enums.
 */

import { Command } from 'commander';
import { RepoType, SourceKind } from '../lib/types.js';

// ---------------------------------------------------------------------------
// addCommonOptions
// ---------------------------------------------------------------------------

/**
 * Attach the common set of CLI options to a {@link Command}.
 *
 * The following options are added:
 *
 * | Flag         | Description                           |
 * |-------------|---------------------------------------|
 * | `--token`   | Authentication token for private repos |
 * | `--source`  | Upstream source (`hf`, `hf-mirror`, `modelscope`) |
 * | `--threads` | Number of concurrent download threads  |
 * | `--output`  | Local output directory                 |
 *
 * @param cmd - The commander Command to decorate.
 * @returns   - The same Command (for chaining).
 */
export interface CommonOptionConfig {
  /** Add options that only make sense for download commands. */
  download?: boolean;
}

export function addCommonOptions(
  cmd: Command,
  config: CommonOptionConfig = { download: true },
): Command {
  const withCommon = cmd
    .option('--token <string>', 'authentication token for private repos')
    .option(
      '-s, --source <kind>',
      'upstream source: hf (huggingface.co), hf-mirror (hf-mirror.com) or modelscope; ' +
      'defaults to the fastest reachable source',
    )
    .option('--proxy <url>', 'HTTP/HTTPS proxy URL (e.g. http://127.0.0.1:7890)');

  if (config.download !== false) {
    withCommon
      .option(
        '-t, --threads <n>',
        'concurrent download threads; also how many files download at once. ' +
        'Each file uses at most 8 parallel sockets, so values above 8 raise ' +
        'per-file throughput only up to that cap',
        parseInt,
      )
      .option('-o, --output <dir>', 'local output directory (defaults to the source cache)');
  }

  return withCommon;
}

// ---------------------------------------------------------------------------
// parseRepoType
// ---------------------------------------------------------------------------

/**
 * Infer the {@link RepoType} from boolean `--model` / `--dataset` flags.
 *
 * If both or neither are set, returns `undefined` (auto-detect later).
 *
 * @param opts - Object with optional `model` and `dataset` booleans.
 * @returns    - The inferred `RepoType`, or `undefined` if ambiguous.
 */
export function parseRepoType(
  opts: { model?: boolean; dataset?: boolean },
): RepoType | undefined {
  if (opts.model && !opts.dataset) return RepoType.Model;
  if (opts.dataset && !opts.model) return RepoType.Dataset;
  return undefined;
}

// ---------------------------------------------------------------------------
// parseSourceChoice
// ---------------------------------------------------------------------------

/**
 * Parse a user-provided source string into a {@link SourceKind} enum value.
 *
 * Matching is case-insensitive and tolerates common aliases:
 *
 * | Input          | Output                  |
 * |---------------|-------------------------|
 * | `"hf"`        | `SourceKind.Hf`         |
 * | `"huggingface"` / `"hugging-face"` | `SourceKind.Hf` |
 * | `"hf-mirror"` / `"mirror"`         | `SourceKind.HfMirror` |
 * | `"modelscope"` / `"ms"`            | `SourceKind.ModelScope` |
 *
 * @param source - Raw CLI string (may be `undefined`).
 * @returns      - The matching `SourceKind`, or `undefined` if unrecognised.
 */
export function parseSourceChoice(source?: string): SourceKind | undefined {
  if (!source) return undefined;

  const normalised = source.trim().toLowerCase();

  // Hugging Face aliases
  if (
    normalised === 'hf' ||
    normalised === 'huggingface' ||
    normalised === 'hugging-face' ||
    normalised === 'hugging_face'
  ) {
    return SourceKind.Hf;
  }

  // HF Mirror aliases
  if (
    normalised === 'hf-mirror' ||
    normalised === 'hf_mirror' ||
    normalised === 'mirror'
  ) {
    return SourceKind.HfMirror;
  }

  // ModelScope aliases
  if (
    normalised === 'modelscope' ||
    normalised === 'ms'
  ) {
    return SourceKind.ModelScope;
  }

  return undefined;
}
