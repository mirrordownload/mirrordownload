/**
 * Quantization version classifier.
 *
 * Maps user-friendly quantization labels to filename patterns,
 * providing a直观 way to select which quantized variant to download.
 *
 * Also detects the companion vision (multimodal projector) files that
 * multimodal GGUF repositories ship next to the main model — without them
 * image recognition in LM Studio / llama.cpp silently breaks when only a
 * single quantization is selected.
 */

import type { RemoteFile } from './types.js';

// ---------------------------------------------------------------------------
// Quantization presets
// ---------------------------------------------------------------------------

export interface QuantPreset {
  /** Display name. */
  name: string;
  /** Filename patterns (case-insensitive substring match). */
  patterns: string[];
  /** Human-readable description. */
  description: string;
}

/**
 * All supported quantization presets, grouped by family.
 */
export const QUANT_PRESETS: Record<string, QuantPreset> = {
  // ── GGUF K-quant family ──
  'q2_k':    { name: 'Q2_K',    patterns: ['q2_k'],    description: '2-bit quantization (K-quant, smallest)' },
  'q3_k_s':  { name: 'Q3_K_S',  patterns: ['q3_k_s'],  description: '3-bit quantization (K-quant, small)' },
  'q3_k_m':  { name: 'Q3_K_M',  patterns: ['q3_k_m'],  description: '3-bit quantization (K-quant, medium)' },
  'q3_k_l':  { name: 'Q3_K_L',  patterns: ['q3_k_l'],  description: '3-bit quantization (K-quant, large)' },
  'q4_0':    { name: 'Q4_0',    patterns: ['q4_0'],    description: '4-bit quantization (legacy)' },
  'q4_1':    { name: 'Q4_1',    patterns: ['q4_1'],    description: '4-bit quantization (legacy, slightly better)' },
  'q4_k_s':  { name: 'Q4_K_S',  patterns: ['q4_k_s'],  description: '4-bit quantization (K-quant, small)' },
  'q4_k_m':  { name: 'Q4_K_M',  patterns: ['q4_k_m'],  description: '4-bit quantization (K-quant, medium, recommended)' },
  'q5_0':    { name: 'Q5_0',    patterns: ['q5_0'],    description: '5-bit quantization (legacy)' },
  'q5_1':    { name: 'Q5_1',    patterns: ['q5_1'],    description: '5-bit quantization (legacy, slightly better)' },
  'q5_k_s':  { name: 'Q5_K_S',  patterns: ['q5_k_s'],  description: '5-bit quantization (K-quant, small)' },
  'q5_k_m':  { name: 'Q5_K_M',  patterns: ['q5_k_m'],  description: '5-bit quantization (K-quant, medium)' },
  'q6_k':    { name: 'Q6_K',    patterns: ['q6_k'],    description: '6-bit quantization (K-quant)' },
  'q8_0':    { name: 'Q8_0',    patterns: ['q8_0'],    description: '8-bit quantization (near lossless)' },

  // ── IQ (imatrix) family ──
  'iq1_s':   { name: 'IQ1_S',   patterns: ['iq1_s'],   description: '1-bit imatrix quantization (smallest)' },
  'iq1_m':   { name: 'IQ1_M',   patterns: ['iq1_m'],   description: '1-bit imatrix quantization (medium)' },
  'iq2_xxs': { name: 'IQ2_XXS', patterns: ['iq2_xxs'], description: '2-bit imatrix quantization (ultra small)' },
  'iq2_xs':  { name: 'IQ2_XS',  patterns: ['iq2_xs'],  description: '2-bit imatrix quantization (extra small)' },
  'iq2_s':   { name: 'IQ2_S',   patterns: ['iq2_s'],   description: '2-bit imatrix quantization (small)' },
  'iq2_m':   { name: 'IQ2_M',   patterns: ['iq2_m'],   description: '2-bit imatrix quantization (medium)' },
  'iq2_l':   { name: 'IQ2_L',   patterns: ['iq2_l'],   description: '2-bit imatrix quantization (large)' },
  'iq2_xl':  { name: 'IQ2_XL',  patterns: ['iq2_xl'],  description: '2-bit imatrix quantization (extra large)' },
  'iq2_xxl': { name: 'IQ2_XXL', patterns: ['iq2_xxl'], description: '2-bit imatrix quantization (ultra large)' },
  'iq3_xxs': { name: 'IQ3_XXS', patterns: ['iq3_xxs'], description: '3-bit imatrix quantization (ultra small)' },
  'iq3_xs':  { name: 'IQ3_XS',  patterns: ['iq3_xs'],  description: '3-bit imatrix quantization (extra small)' },
  'iq3_s':   { name: 'IQ3_S',   patterns: ['iq3_s'],   description: '3-bit imatrix quantization (small)' },
  'iq3_m':   { name: 'IQ3_M',   patterns: ['iq3_m'],   description: '3-bit imatrix quantization (medium)' },
  'iq3_l':   { name: 'IQ3_L',   patterns: ['iq3_l'],   description: '3-bit imatrix quantization (large)' },
  'iq3_xl':  { name: 'IQ3_XL',  patterns: ['iq3_xl'],  description: '3-bit imatrix quantization (extra large)' },
  'iq4_xxs': { name: 'IQ4_XXS', patterns: ['iq4_xxs'], description: '4-bit imatrix quantization (ultra small)' },
  'iq4_xs':  { name: 'IQ4_XS',  patterns: ['iq4_xs'],  description: '4-bit imatrix quantization (extra small)' },
  'iq4_nl':  { name: 'IQ4_NL',  patterns: ['iq4_nl'],  description: '4-bit imatrix quantization (non-linear)' },

  // ── UD (Ultra-Dense) family ──
  'ud_q2_k_xl':  { name: 'UD-Q2_K_XL',  patterns: ['ud-q2_k_xl'],  description: 'Ultra-Dense Q2_K XL' },
  'ud_q3_k_xl':  { name: 'UD-Q3_K_XL',  patterns: ['ud-q3_k_xl'],  description: 'Ultra-Dense Q3_K XL' },
  'ud_q4_k_xl':  { name: 'UD-Q4_K_XL',  patterns: ['ud-q4_k_xl'],  description: 'Ultra-Dense Q4_K XL' },
  'ud_q8_k_xl':  { name: 'UD-Q8_K_XL',  patterns: ['ud-q8_k_xl'],  description: 'Ultra-Dense Q8_K XL' },

  // ── Precision family ──
  'fp16':    { name: 'FP16',    patterns: ['fp16'],          description: 'Half precision (16-bit float)' },
  'fp32':    { name: 'FP32',    patterns: ['fp32'],          description: 'Full precision (32-bit float)' },
  'bf16':    { name: 'BF16',    patterns: ['bf16'],          description: 'Brain float 16' },

  // ── Quantization method family ──
  'awq':     { name: 'AWQ',     patterns: ['awq'],           description: 'Activation-aware Weight Quantization' },
  'gptq':    { name: 'GPTQ',    patterns: ['gptq'],          description: 'GPTQ quantization' },
  'exl2':    { name: 'EXL2',    patterns: ['exl2'],          description: 'ExLlamaV2 quantization' },
  'bnb':     { name: 'BnB',     patterns: ['bitsandbytes', 'bnb'], description: 'BitsAndBytes quantization' },

  // ── Format family ──
  'gguf':    { name: 'GGUF',    patterns: ['gguf'],          description: 'GGUF format (llama.cpp compatible)' },
  'safetensors': { name: 'SafeTensors', patterns: ['safetensors'], description: 'SafeTensors format' },
};

// ---------------------------------------------------------------------------
// Functions
// ---------------------------------------------------------------------------

/**
 * Match a filename against quantization patterns.
 *
 * @param filename - The file name (not full path).
 * @param quant    - The quantization preset key (e.g. "q4_k_m", "fp16", "awq").
 * @returns        - `true` if the filename matches the quant preset.
 */
export function matchQuant(filename: string, quant: string): boolean {
  const preset = QUANT_PRESETS[quant.toLowerCase()];
  if (!preset) return false;

  const lower = filename.toLowerCase();
  return preset.patterns.some((p) => lower.includes(p));
}

/**
 * List all available quantization presets with descriptions.
 */
export function listQuantPresets(): Array<{ key: string; name: string; description: string }> {
  return Object.entries(QUANT_PRESETS).map(([key, preset]) => ({
    key,
    name: preset.name,
    description: preset.description,
  }));
}

// ---------------------------------------------------------------------------
// Multimodal (vision) companion files
// ---------------------------------------------------------------------------

/**
 * Filename patterns identifying the companion vision file of a multimodal
 * (VLM) GGUF model — the projector/encoder that must be loaded alongside the
 * main text model for image input to work.
 *
 * Naming conventions observed across real repositories:
 * - `mmproj-model-f16.gguf`                     (lmstudio-community, openbmb)
 * - `mmproj-BF16.gguf` / `mmproj-F16.gguf`      (unsloth; one per precision)
 * - `mmproj-Qwen2.5-VL-7B-Instruct-f16.gguf`    (ggml-org, bartowski)
 * - `Phi-3.5-...-vision-instruct-mmproj-F16.gguf` (abetlen — mid-name mmproj)
 * - legacy LLaVA-style standalone CLIP vision encoders (`clip-vision*.gguf`)
 */
const VISION_COMPANION_PATTERNS: RegExp[] = [
  /mmproj/i,
  /clip[-_]?vision/i,
];

/** Extract the bare filename from a repository-relative path. */
function basenameOf(repoPath: string): string {
  return repoPath.split('/').pop() ?? repoPath;
}

/**
 * Whether a file is a multimodal (vision) companion that must be downloaded
 * together with the main model for image recognition.
 *
 * Only `.gguf` files qualify — vision companions are always distributed as
 * GGUFs next to the quantized main model, and this keeps non-model files out
 * of the auto-inclusion path.
 */
export function isVisionCompanionFile(filename: string): boolean {
  const lower = filename.toLowerCase();
  if (!lower.endsWith('.gguf')) return false;
  return VISION_COMPANION_PATTERNS.some((p) => p.test(lower));
}

/**
 * Precision/quant tokens ranked from "best default pairing" to worst, used to
 * pick a single companion when a repository ships several variants.
 *
 * f16/bf16 is the standard llama.cpp / LM Studio pairing (near-lossless for
 * the projector at ~half the size of f32); q8_0 is a good compact fallback;
 * anything else (including f32, which doubles the download for no practical
 * vision gain) is only chosen when nothing better exists.
 */
const VISION_VARIANT_PRIORITY: string[] = ['bf16', 'f16', 'fp16', 'q8_0'];

function visionVariantScore(filename: string): number {
  const lower = filename.toLowerCase();
  for (let i = 0; i < VISION_VARIANT_PRIORITY.length; i++) {
    if (lower.includes(VISION_VARIANT_PRIORITY[i])) return i;
  }
  return VISION_VARIANT_PRIORITY.length;
}

/**
 * Pick the companion vision file to download from a candidate list.
 *
 * When a repository ships several precision variants of the projector (e.g.
 * unsloth's `mmproj-BF16/F16/F32.gguf`), only the best-ranked variant is
 * returned instead of all of them, so selecting a quantization does not
 * silently balloon the download by gigabytes of redundant projectors.
 *
 * @param files - Candidate remote files (usually the repository listing).
 * @returns     - The selected companion file(s); empty when none qualify.
 */
export function selectVisionCompanions(files: readonly RemoteFile[]): RemoteFile[] {
  const candidates = files.filter((f) => isVisionCompanionFile(basenameOf(f.path)));
  if (candidates.length === 0) return [];

  let best: RemoteFile | undefined;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const score = visionVariantScore(basenameOf(candidate.path));
    // Strict `<` keeps the first file among equally ranked variants, which is
    // deterministic given a stable repository listing.
    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }

  return best ? [best] : [];
}

/** Result of combining a base file predicate with an optional quant selection. */
export interface QuantSelectionResult {
  /** Predicate: `true` when the file should be downloaded. */
  filter: (file: RemoteFile) => boolean;
  /** Companion vision files auto-included by this selection (may be empty). */
  companions: RemoteFile[];
}

/**
 * Combine a base file predicate with an optional quantization selection,
 * auto-including the multimodal companion vision file when applicable.
 *
 * Rules:
 * - Without `quant`, the base filter is returned unchanged.
 * - With `quant`, files matching the quant pass; additionally, the best
 *   companion vision file passes **only if at least one main model file
 *   matches the selected quant** — this prevents downloading an orphan
 *   projector when the requested quantization does not exist in the repo.
 * - The base filter always applies first: explicit `--file` lists, include and
 *   exclude patterns still take full precedence (a companion is only ever
 *   picked from files that already survive the base filter).
 */
export function buildQuantSelection(
  repoFiles: readonly RemoteFile[],
  baseFilter: (file: RemoteFile) => boolean,
  quant: string | undefined,
): QuantSelectionResult {
  if (!quant) {
    return { filter: baseFilter, companions: [] };
  }

  const hasMainMatch = repoFiles.some(
    (f) => baseFilter(f) && matchQuant(basenameOf(f.path), quant),
  );

  const companions = hasMainMatch
    ? selectVisionCompanions(repoFiles.filter((file) => baseFilter(file)))
    : [];
  const companionPaths = new Set(companions.map((f) => f.path));

  return {
    filter: (file: RemoteFile): boolean =>
      baseFilter(file) &&
      (matchQuant(basenameOf(file.path), quant) || companionPaths.has(file.path)),
    companions,
  };
}
