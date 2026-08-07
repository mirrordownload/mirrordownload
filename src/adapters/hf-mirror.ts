/**
 * HF Mirror adapter.
 *
 * Extends {@link HuggingFaceAdapter} with a different base URL to route
 * requests through the hf-mirror.com mirror (https://hf-mirror.com).
 *
 * The API contract is identical to the official Hub; only the origin
 * differs. This is useful in regions where the official Hub is slow
 * or unreachable.
 */

import { HuggingFaceAdapter } from './huggingface.js';

/** Default base URL for the HF Mirror. */
const HF_MIRROR_BASE_URL = 'https://hf-mirror.com';

/**
 * Adapter for the HF Mirror (hf-mirror.com).
 *
 * All behaviour is inherited from {@link HuggingFaceAdapter}; the only
 * override is the base URL used for API calls and download URLs.
 */
export class HfMirrorAdapter extends HuggingFaceAdapter {
  /**
   * @param opts       - Optional configuration.
   * @param opts.baseUrl - Override the mirror base URL.
   * @param opts.token   - Explicit auth token (skips env/config resolution).
   */
  constructor(opts?: { baseUrl?: string; token?: string }) {
    super({
      baseUrl: opts?.baseUrl ?? HF_MIRROR_BASE_URL,
      token: opts?.token,
    });
  }
}
