/**
 * Hugging Face Hub adapter.
 *
 * Resolves and downloads from the official Hugging Face Hub
 * (https://huggingface.co) using the public REST API.
 *
 * Requires a Bearer token for private repositories; public repos work
 * without authentication.
 */

import { SourceKind, RepoType } from '../lib/types.js';
import type { RemoteFile, ResolvedRepo } from '../lib/types.js';
import { mirrorFetch } from '../net/client.js';
import { authHeaders, resolveToken } from '../net/auth.js';
import type { SourceAdapter } from './types.js';

// ---------------------------------------------------------------------------
// HF API response shapes (subset we actually use)
// ---------------------------------------------------------------------------

interface HfSibling {
  filename: string;
  rfilename?: string;
  size?: number;
  lfs?: {
    sha256?: string;
    size?: number;
  };
}

interface HfModelInfo {
  id: string;
  siblings?: HfSibling[];
  /** The default branch (usually `main`). */
  defaultBranch?: string;
  /** Tag for the resolved revision. */
  sha?: string;
  /** Model tags like `pytorch`, `safetensors`, etc. */
  tags?: string[];
}

interface HfDatasetInfo {
  id: string;
  siblings?: HfSibling[];
  defaultBranch?: string;
  sha?: string;
}

// ---------------------------------------------------------------------------
// HuggingFaceAdapter
// ---------------------------------------------------------------------------

/**
 * Adapter for the official Hugging Face Hub.
 *
 * Uses `/api/models/{id}` and `/api/datasets/{id}` for metadata,
 * and the `/resolve/` path for direct download URLs.
 */
export class HuggingFaceAdapter implements SourceAdapter {
  /** Base URL for the Hugging Face Hub. */
  protected readonly baseUrl: string;

  /** Authentication token, resolved lazily if not provided. */
  private readonly token?: string;

  /**
   * @param opts       - Optional configuration.
   * @param opts.baseUrl - Override the default base URL (used by hf-mirror).
   * @param opts.token   - Explicit auth token (skips env/config resolution).
   */
  constructor(opts?: { baseUrl?: string; token?: string }) {
    this.baseUrl = opts?.baseUrl ?? 'https://huggingface.co';
    this.token = opts?.token;
  }

  // -------------------------------------------------------------------------
  // SourceAdapter implementation
  // -------------------------------------------------------------------------

  /**
   * {@inheritdoc SourceAdapter.resolve}
   */
  async resolve(
    repoId: string,
    repoType: RepoType,
    revision?: string,
  ): Promise<ResolvedRepo> {
    const rev = revision ?? 'main';
    const resolvedToken = this.token ?? resolveToken(SourceKind.Hf);

    const apiPath = repoType === RepoType.Model
      ? `/api/models/${repoId}`
      : `/api/datasets/${repoId}`;

    // `blobs=true` is what makes the listing carry real byte sizes; without it
    // every entry is size-less and progress/ETA degrade to indeterminate.
    const url = `${this.baseUrl}${apiPath}?blobs=true`;
    const headers: Record<string, string> = {
      ...authHeaders(resolvedToken),
    };

    const res = await mirrorFetch(url, { headers });

    if (!res.ok) {
      throw new Error(
        `Failed to resolve ${repoType} "${repoId}" on Hugging Face: ${res.status} ${res.statusText}`,
      );
    }

    const info: HfModelInfo | HfDatasetInfo = await res.json() as HfModelInfo;

    const siblings = info.siblings ?? [];

    const files: RemoteFile[] = siblings.map((s) => ({
      path: s.rfilename ?? s.filename ?? '',
      size: s.size ?? s.lfs?.size,
      sha256: s.lfs?.sha256,
      lfs: s.lfs !== undefined && s.lfs !== null,
    }));

    return {
      id: repoId,
      source: SourceKind.Hf,
      revision: rev,
      repoType,
      files,
    };
  }

  /**
   * {@inheritdoc SourceAdapter.listFiles}
   *
   * On Hugging Face the file list is already populated by {@link resolve},
   * so this method simply re-fetches the API for a fresh listing.
   */
  async listFiles(repo: ResolvedRepo): Promise<RemoteFile[]> {
    const refreshed = await this.resolve(repo.id, repo.repoType, repo.revision);
    return refreshed.files;
  }

  /**
   * {@inheritdoc SourceAdapter.downloadUrl}
   *
   * URL format: `https://huggingface.co/{id}/resolve/{rev}/{path}`
   */
  downloadUrl(repo: ResolvedRepo, filePath: string): string {
    const encodedPath = encodeFilePath(filePath);
    return `${this.baseUrl}/${repo.id}/resolve/${repo.revision}/${encodedPath}`;
  }

  /**
   * {@inheritdoc SourceAdapter.search}
   *
   * Search is not supported on the official Hub via this adapter.
   */
  async search(_query: string): Promise<string[]> {
    throw new Error(
      'Search is not supported on Hugging Face Hub via this adapter. Use ModelScope search instead.',
    );
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Encode a file path for use in a URL.
 *
 * Slashes are preserved (they represent directory structure), but other
 * special characters are percent-encoded.
 */
function encodeFilePath(filePath: string): string {
  return filePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}
