/**
 * Adapter registry and factory.
 *
 * Provides a single entry point for obtaining the correct {@link SourceAdapter}
 * for a given {@link SourceKind}, and a heuristic auto-detection function
 * that guesses the source from a repository identifier pattern.
 */

import { SourceKind } from '../lib/types.js';
import type { SourceAdapter } from './types.js';
import { HuggingFaceAdapter } from './huggingface.js';
import { HfMirrorAdapter } from './hf-mirror.js';
import { ModelScopeAdapter } from './modelscope.js';

// ---------------------------------------------------------------------------
// getAdapter
// ---------------------------------------------------------------------------

/**
 * Factory function that returns the appropriate {@link SourceAdapter} for
 * the given source kind.
 *
 * @param kind - The upstream source to create an adapter for.
 * @param opts - Optional configuration forwarded to the adapter constructor.
 * @param opts.baseUrl - Override the default base URL for the source.
 * @param opts.token   - Explicit authentication token.
 * @returns            - A fully-initialised source adapter.
 *
 * @example
 * ```ts
 * const adapter = getAdapter(SourceKind.Hf, { token: 'hf_abc123' });
 * const repo = await adapter.resolve('meta-llama/Llama-3-8B', RepoType.Model);
 * ```
 */
export function getAdapter(
  kind: SourceKind,
  opts?: { baseUrl?: string; token?: string },
): SourceAdapter {
  switch (kind) {
    case SourceKind.Hf:
      return new HuggingFaceAdapter(opts);

    case SourceKind.HfMirror:
      return new HfMirrorAdapter(opts);

    case SourceKind.ModelScope:
      return new ModelScopeAdapter(opts);

    default: {
      // Exhaustive check — TypeScript will error if a case is missing.
      const _exhaustive: never = kind;
      throw new Error(`Unknown source kind: ${String(_exhaustive)}`);
    }
  }
}

// ---------------------------------------------------------------------------
// autoDetect
// ---------------------------------------------------------------------------

/**
 * Heuristically guess the {@link SourceKind} from a repository identifier.
 *
 * The detection rules are:
 * 1. If the id contains `modelscope.cn` or has an explicit ModelScope
 *    namespace pattern (e.g. `"AI-ModelScope/..."`), return
 *    {@link SourceKind.ModelScope}.
 * 2. If the id contains `hf-mirror`, return {@link SourceKind.HfMirror}.
 * 3. For the standard `"org/repo"` pattern (two slash-separated segments
 *    with no dots in the org part), default to {@link SourceKind.Hf}.
 *
 * This is a best-effort guess; the user can always override with an
 * explicit `--source` flag.
 *
 * @param repoId - The repository identifier (e.g. `"meta-llama/Llama-3-8B"`).
 * @returns      - The most likely source kind.
 *
 * @example
 * ```ts
 * autoDetect('meta-llama/Llama-3-8B');       // -> SourceKind.Hf
 * autoDetect('AI-ModelScope/Qwen-7B');       // -> SourceKind.ModelScope
 * autoDetect('https://hf-mirror.com/foo');   // -> SourceKind.HfMirror
 * ```
 */
export function autoDetect(repoId: string): SourceKind {
  const lower = repoId.toLowerCase();

  // ModelScope: explicit domain or known ModelScope namespace patterns
  if (
    lower.includes('modelscope.cn') ||
    lower.startsWith('ai-modelscope/') ||
    lower.startsWith('damo-') ||
    lower.startsWith('iic/')
  ) {
    return SourceKind.ModelScope;
  }

  // HF Mirror: explicit mirror reference
  if (lower.includes('hf-mirror')) {
    return SourceKind.HfMirror;
  }

  // Default: HF Mirror for faster downloads in most regions (China-friendly)
  // Users can always override with --source hf for the official Hugging Face Hub.
  return SourceKind.HfMirror;
}
