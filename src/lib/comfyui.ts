/**
 * ComfyUI model file classification and routing.
 *
 * Classifies model files (by filename patterns and optional repository path
 * context) into the correct ComfyUI subdirectory so downloaded artifacts land
 * where the ComfyUI loader expects them.
 */

import path from 'node:path';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** The default subdirectory when classification is uncertain. */
const DEFAULT_SUBDIR = 'checkpoints';

/**
 * All recognised ComfyUI model subdirectories.
 *
 * Used by {@link printClassificationTable} to show a complete reference.
 */
const COMFYUI_DIRS = [
  'checkpoints',
  'clip',
  'clip_vision',
  'controlnet',
  'diffusion_models',
  'embeddings',
  'loras',
  'upscale_models',
  'vae',
  'vae_approx',
  'hypernetworks',
  'style_models',
  'unet',
  'text_encoders',
  'gligen',
  'photomaker',
  'latent_upscale_models',
  'configs',
  'audio_encoders',
  'background_removal',
  'detection',
  'diffusers',
  'frame_interpolation',
  'geometry_estimation',
  'model_patches',
  'optical_flow',
] as const;

/**
 * A single classification rule: test a lowercased filename against a pattern
 * and return the matching ComfyUI subdirectory.
 */
interface Rule {
  /** Human-readable label shown in the classification table. */
  label: string;
  /** The ComfyUI subdirectory for a match. */
  subdir: string;
  /** Test function applied to the lowercased filename. */
  test: (nameLower: string) => boolean;
}

// ---------------------------------------------------------------------------
// Filename classification rules
// ---------------------------------------------------------------------------
//
// Rules are evaluated in order. The first match wins.
// More specific patterns come before general ones to avoid false positives
// (e.g. "vae_approx" must be tested before the generic "vae" rule).

const FILENAME_RULES: Rule[] = [
  // --- Config files (not weight files, but still useful to route) ----------
  {
    label: '*.yaml, *.json, *.toml, *.cfg',
    subdir: 'configs',
    test: (n) => /\.(?:ya?ml|json|toml|cfg)$/i.test(n),
  },

  // --- LoRA / LyCORIS -----------------------------------------------------
  {
    label: 'lora, lycoris',
    subdir: 'loras',
    test: (n) => /lora|lycoris/i.test(n),
  },

  // --- ControlNet ---------------------------------------------------------
  {
    label: 'controlnet',
    subdir: 'controlnet',
    test: (n) => /controlnet/i.test(n),
  },

  // --- VAE (must check before generic patterns) ---------------------------
  {
    label: 'vae_approx (VAE approximation)',
    subdir: 'vae_approx',
    test: (n) => /vae.?approx/i.test(n),
  },
  {
    label: 'vae',
    subdir: 'vae',
    test: (n) => /vae/i.test(n),
  },

  // --- Embeddings / Textual Inversion -------------------------------------
  {
    label: 'embed, ti_, textual_inversion',
    subdir: 'embeddings',
    test: (n) => /embed|ti_|textual.?inversion/i.test(n),
  },

  // --- Latent upscale (must be checked before generic "upscale") -----------
  {
    label: 'latent upscale',
    subdir: 'latent_upscale_models',
    test: (n) => /latent.*upscale|upscale.*latent/i.test(n),
  },

  // --- Upscale models -----------------------------------------------------
  {
    label: 'upscale, esrgan, realesrgan, 4x, 2x',
    subdir: 'upscale_models',
    test: (n) => /upscale|esrgan|realesrgan|4[xuup]|2[xuup]/i.test(n),
  },

  // --- Hypernetworks ------------------------------------------------------
  {
    label: 'hypernetwork',
    subdir: 'hypernetworks',
    test: (n) => /hypernetwork/i.test(n),
  },

  // --- Style models -------------------------------------------------------
  {
    label: 'style + model',
    subdir: 'style_models',
    test: (n) => /style.*model|style.*adapter/i.test(n),
  },

  // --- GLIGEN -------------------------------------------------------------
  {
    label: 'gligen',
    subdir: 'gligen',
    test: (n) => /gligen/i.test(n),
  },

  // --- PhotoMaker ---------------------------------------------------------
  {
    label: 'photomaker',
    subdir: 'photomaker',
    test: (n) => /photomaker/i.test(n),
  },

  // --- Diffusion models ---------------------------------------------------
  {
    label: 'diffusion',
    subdir: 'diffusion_models',
    test: (n) => /diffusion/i.test(n),
  },

  // --- UNet / DiT ---------------------------------------------------------
  {
    label: 'unet, dit',
    subdir: 'unet',
    test: (n) => /\bunet\b|dit/i.test(n),
  },

  // --- CLIP (vision-specific must come first) -----------------------------
  {
    label: 'clip vision',
    subdir: 'clip_vision',
    test: (n) => /clip.*vision|vision.*clip/i.test(n),
  },
  {
    label: 'clip',
    subdir: 'clip',
    test: (n) => /clip/i.test(n),
  },

  // --- Text encoders ------------------------------------------------------
  {
    label: 't5, gemma, llama, text_encoder, textencoder',
    subdir: 'text_encoders',
    test: (n) => /t5|gemma|llama|text.?encoder/i.test(n),
  },

  // --- Audio encoders -----------------------------------------------------
  {
    label: 'audio',
    subdir: 'audio_encoders',
    test: (n) => /audio/i.test(n),
  },

  // --- Background removal -------------------------------------------------
  {
    label: 'bg, rembg, background',
    subdir: 'background_removal',
    test: (n) => /\bbg\b|rembg|background.?remov/i.test(n),
  },

  // --- Detection (YOLO, SAM, segment) ------------------------------------
  {
    label: 'detection, yolo, sam, segment',
    subdir: 'detection',
    test: (n) => /detection|yolo|\bsam\b|segment/i.test(n),
  },

  // --- Frame interpolation ------------------------------------------------
  {
    label: 'interpolation, rife, frame',
    subdir: 'frame_interpolation',
    test: (n) => /interpol|rife|\bframe/i.test(n),
  },

  // --- Optical flow -------------------------------------------------------
  {
    label: 'optical, flow',
    subdir: 'optical_flow',
    test: (n) => /optical|(?<!\w)flow(?!\w)/i.test(n),
  },

  // --- Geometry estimation ------------------------------------------------
  {
    label: 'geometry, depth, normal',
    subdir: 'geometry_estimation',
    test: (n) => /geometry|depth|normal/i.test(n),
  },

  // --- Diffusers format ---------------------------------------------------
  {
    label: 'diffusers',
    subdir: 'diffusers',
    test: (n) => /diffusers/i.test(n),
  },

  // --- Model patches ------------------------------------------------------
  {
    label: 'patch',
    subdir: 'model_patches',
    test: (n) => /\bpatch/i.test(n),
  },

  // --- Well-known checkpoint name prefixes --------------------------------
  {
    label: 'sd1*, sd2*, sdxl, sd3, flux, wuerstchen, pixart, ltx, hunyuan',
    subdir: 'checkpoints',
    test: (n) =>
      /^sd[123x]|^sdxl|^sd3|^flux|^wuerstchen|^pixart|^ltx|^hunyuan/i.test(n),
  },
];

// ---------------------------------------------------------------------------
// Repo path context rules
// ---------------------------------------------------------------------------
//
// When the repository path hints at the model type (e.g. Hugging Face repos
// that use a `split_files/<type>` layout), use that as a secondary signal.

interface RepoPathRule {
  /** Substring that must appear in the (forward-slash-normalised) repo path. */
  pattern: string;
  /** The ComfyUI subdirectory for a match. */
  subdir: string;
}

const REPO_PATH_RULES: RepoPathRule[] = [
  { pattern: 'split_files/text_encoders', subdir: 'text_encoders' },
  { pattern: 'split_files/vae', subdir: 'vae' },
  { pattern: 'split_files/unet', subdir: 'diffusion_models' },
  { pattern: 'split_files/clip', subdir: 'clip' },
];

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Classify a model file into a ComfyUI subdirectory.
 *
 * The classification is performed in two passes:
 *
 * 1. **Filename rules** -- A set of ordered regular-expression tests applied
 *    to the lowercased basename. The first matching rule wins.
 *
 * 2. **Repo path hints** -- If the caller supplies a `repoPath` and no
 *    filename rule matched, the repository path is checked for well-known
 *    directory structures (e.g. `split_files/unet`) that indicate the model
 *    type.
 *
 * If neither pass produces a match the function returns {@link DEFAULT_SUBDIR}
 * (`"checkpoints"`), which is the most common fallback in ComfyUI.
 *
 * @param filename  - The full or relative path of the file (only the basename
 *                    is used for classification).
 * @param repoPath  - Optional repository path that may provide additional
 *                    context (e.g. a Hugging Face repo layout).
 * @returns          - The ComfyUI model subdirectory name.
 *
 * @example
 * ```ts
 * classifyModelFile("my_lora_v1.safetensors");  // "loras"
 * classifyModelFile("sd_xl_base.safetensors");  // "checkpoints"
 * classifyModelFile("t5xxl_fp16.bin", "repo/split_files/text_encoders");  // "text_encoders"
 * ```
 */
export function classifyModelFile(
  filename: string,
  repoPath?: string,
): string {
  const basename = path.basename(filename);
  const nameLower = basename.toLowerCase();

  // --- Pass 1: filename rules ---------------------------------------------
  for (const rule of FILENAME_RULES) {
    if (rule.test(nameLower)) {
      return rule.subdir;
    }
  }

  // --- Pass 2: repo path context ------------------------------------------
  if (repoPath) {
    const normalisedPath = repoPath.replace(/\\/g, '/').toLowerCase();
    for (const rule of REPO_PATH_RULES) {
      if (normalisedPath.includes(rule.pattern)) {
        return rule.subdir;
      }
    }
  }

  // --- Fallback -----------------------------------------------------------
  return DEFAULT_SUBDIR;
}

/**
 * Build the full filesystem path to a ComfyUI model subdirectory.
 *
 * ComfyUI stores models under `<comfyui_root>/models/<subdir>`.
 * This function joins them with the platform-appropriate separator.
 *
 * @param comfyuiRoot - Absolute path to the ComfyUI installation root.
 * @param subdir      - The model subdirectory (e.g. `"loras"`, `"checkpoints"`).
 * @returns            - The full path to the model directory.
 *
 * @example
 * ```ts
 * getComfyuiModelDir("/opt/ComfyUI", "loras");
 * // "/opt/ComfyUI/models/loras"
 * ```
 */
export function getComfyuiModelDir(
  comfyuiRoot: string,
  subdir: string,
): string {
  return path.join(comfyuiRoot, 'models', subdir);
}

/**
 * Print a reference table of all ComfyUI model directories and the keyword
 * patterns used to classify files into each one.
 *
 * Useful for debugging classification or for users who want to understand
 * how files are routed.
 *
 * @example
 * ```ts
 * printClassificationTable();
 * // Prints to stdout:
 * // ComfyUI Model Directories
 * // =========================
 * // checkpoints     .safetensors, .ckpt (default for unrecognised files)
 * // loras           lora, lycoris
 * // controlnet      controlnet
 * // ...
 * ```
 */
export function printClassificationTable(): void {
  /** Short description shown per directory for quick reference. */
  const descriptions: Record<string, string> = {
    checkpoints:
      'SD/SDXL/FLUX main model checkpoints (.safetensors, .ckpt)',
    clip: 'CLIP text encoders',
    clip_vision: 'CLIP vision encoders',
    controlnet: 'ControlNet models',
    diffusion_models: 'Diffusion model files (unet/dit variants)',
    embeddings: 'Textual Inversion embeddings',
    loras: 'LoRA adapter models',
    upscale_models: 'Upscale / ESRGAN models',
    vae: 'VAE models',
    vae_approx: 'VAE approximation models',
    hypernetworks: 'Hypernetwork models',
    style_models: 'Style adapter models',
    unet: 'UNet models',
    text_encoders: 'Text encoder models (Gemma, T5, Llama, etc.)',
    gligen: 'GLIGEN models',
    photomaker: 'PhotoMaker models',
    latent_upscale_models: 'Latent upscale models',
    configs: 'Config files (.yaml, .json, .toml, .cfg)',
    audio_encoders: 'Audio encoder models',
    background_removal: 'Background removal models',
    detection: 'Detection models (YOLO, SAM, etc.)',
    diffusers: 'Diffusers format models',
    frame_interpolation: 'Frame interpolation models',
    geometry_estimation: 'Geometry estimation models (depth, normal)',
    model_patches: 'Model patches',
    optical_flow: 'Optical flow models',
  };

  /** Keywords shown per directory for quick reference. */
  const keywords: Record<string, string> = {
    checkpoints: 'sd1, sd2, sdxl, sd3, flux, wuerstchen, pixart, ltx',
    clip: 'clip',
    clip_vision: 'clip + vision',
    controlnet: 'controlnet',
    diffusion_models: 'diffusion, split_files/unet',
    embeddings: 'embed, ti_, textual_inversion',
    loras: 'lora, lycoris',
    upscale_models: 'upscale, esrgan, realesrgan, 4x, 2x',
    vae: 'vae (not vae_approx), split_files/vae',
    vae_approx: 'vae_approx',
    hypernetworks: 'hypernetwork',
    style_models: 'style + model',
    unet: 'unet, dit',
    text_encoders: 't5, gemma, llama, text_encoder, split_files/text_encoders',
    gligen: 'gligen',
    photomaker: 'photomaker',
    latent_upscale_models: 'latent + upscale',
    configs: '*.yaml, *.json, *.toml, *.cfg',
    audio_encoders: 'audio',
    background_removal: 'bg, rembg, background',
    detection: 'detection, yolo, sam, segment',
    diffusers: 'diffusers',
    frame_interpolation: 'interpolation, rife, frame',
    geometry_estimation: 'geometry, depth, normal',
    model_patches: 'patch',
    optical_flow: 'optical, flow',
  };

  const header = 'ComfyUI Model Directories';
  const separator = '='.repeat(header.length);
  const colDir = 24;
  const colKeys = 50;

  console.log('');
  console.log(header);
  console.log(separator);
  console.log(
    'Directory'.padEnd(colDir) +
      'Keywords / Patterns'.padEnd(colKeys) +
      'Description',
  );
  console.log('-'.repeat(colDir + colKeys + 40));

  for (const dir of COMFYUI_DIRS) {
    const dirStr = dir.padEnd(colDir);
    const keyStr = (keywords[dir] ?? '').padEnd(colKeys);
    const desc = descriptions[dir] ?? '';
    console.log(`${dirStr}${keyStr}${desc}`);
  }

  console.log('');
}
