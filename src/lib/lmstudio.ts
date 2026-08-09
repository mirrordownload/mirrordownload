/**
 * LM Studio model file classification and routing.
 *
 * Classifies model files (by filename patterns) into the correct LM Studio
 * subdirectory structure.
 */

import path from 'node:path';
import os from 'node:os';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** The default subdirectory when classification is uncertain. */
const DEFAULT_SUBDIR = '';

/**
 * LM Studio models directory structure:
 * ~/.lmstudio/models/<org>/<model>/...
 */
const LMSTUDIO_MODELS_DIR = path.join(os.homedir(), '.lmstudio', 'models');

/**
 * Get the LM Studio models directory.
 *
 * @param root - Optional custom root directory (defaults to ~/.lmstudio)
 * @returns The full path to the models directory
 */
export function getLmstudioModelsDir(root?: string): string {
  if (root) {
    return path.join(root, 'models');
  }
  return LMSTUDIO_MODELS_DIR;
}

/**
 * Get the model directory for a specific model.
 *
 * @param repoId - The repository ID (e.g., "meta-llama/Llama-2-7b")
 * @param root - Optional custom root directory
 * @returns The full path to the model directory
 */
export function getLmstudioModelDir(repoId: string, root?: string): string {
  const modelsDir = getLmstudioModelsDir(root);
  return path.join(modelsDir, repoId);
}
