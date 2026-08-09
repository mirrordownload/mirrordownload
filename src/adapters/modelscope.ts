/**
 * ModelScope adapter.
 *
 * Resolves and downloads from ModelScope (https://modelscope.cn) using
 * the v1 REST API. Supports both model and dataset repositories, file
 * listing (recursive for models, paginated for datasets), and search.
 *
 * Requires a ModelScope token for private repos and certain API calls.
 */

import { SourceKind, RepoType } from '../lib/types.js';
import type { RemoteFile, ResolvedRepo } from '../lib/types.js';
import { mirrorFetch } from '../net/client.js';
import { msAuthHeaders, resolveToken } from '../net/auth.js';
import type { SourceAdapter } from './types.js';

// ---------------------------------------------------------------------------
// ModelScope API response shapes (subset we actually use)
// ---------------------------------------------------------------------------

interface MsFileInfo {
  /** Path of the file within the repo. */
  path: string;
  /** File size in bytes (may be absent for directories). */
  size?: number;
  /** Whether this entry is a directory. */
  is_dir?: boolean;
  /** SHA-256 hex digest, if available. */
  sha256?: string;
}

interface MsRepoInfo {
  /** Canonical repository identifier (e.g. `"AI-ModelScope/Llama-2-7b"`). */
  name?: string;
  /** Human-readable description. */
  description?: string;
  /** Default branch (usually `"master"` for ModelScope). */
  default_branch?: string;
  /** List of tags. */
  tags?: string[];
}

/** ModelScope API response wrapper. */
interface MsApiResponse<T> {
  Code?: number;
  Data?: T;
  Message?: string;
  Success?: boolean;
}

/** File entry from ModelScope repo/files endpoint. */
interface MsFileEntry {
  Path?: string;
  path?: string;
  Size?: number;
  size?: number;
  Sha256?: string;
  sha256?: string;
  Type?: string;
  type?: string;
}

/** ModelScope repo/files response data. */
interface MsRepoFilesData {
  Files?: MsFileEntry[] | null;
}

interface MsFileTreeEntry {
  /** Relative path of the file. */
  path: string;
  /** Whether this is a directory. */
  type: 'tree' | 'blob';
  /** File size (only for blobs). */
  size?: number;
}

interface MsSearchResult {
  /** List of model objects. */
  Data?: {
    Models?: Array<{
      /** Model identifier (e.g. `"AI-ModelScope/Llama-2-7b"`). */
      Name?: string;
      /** The namespace / org. */
      Namespace?: string;
    }>;
  };
}

// ---------------------------------------------------------------------------
// Known prefix mappings for ModelScope
// ---------------------------------------------------------------------------

/**
 * ModelScope renames certain upstream namespaces. This mapping covers
 * well-known cases so that a user can type `meta-llama/Llama-3-8B` and
 * the adapter transparently resolves it to `LLM-Research/Llama-3-8B`.
 */
const PREFIX_MAPPINGS: Record<string, string> = {
  'meta-llama': 'LLM-Research',
};

// ---------------------------------------------------------------------------
// ModelScopeAdapter
// ---------------------------------------------------------------------------

/**
 * Adapter for ModelScope (modelscope.cn).
 *
 * Uses `/api/v1/models/{id}` and `/api/v1/datasets/{id}` for repo metadata,
 * file listing endpoints for file enumeration, and `/resolve/` for downloads.
 */
export class ModelScopeAdapter implements SourceAdapter {
  /** Base URL for the ModelScope API. */
  private readonly baseUrl: string;

  /** Authentication token, resolved lazily if not provided. */
  private readonly token?: string;

  /**
   * @param opts       - Optional configuration.
   * @param opts.baseUrl - Override the default base URL.
   * @param opts.token   - Explicit auth token (skips env/config resolution).
   */
  constructor(opts?: { baseUrl?: string; token?: string }) {
    this.baseUrl = opts?.baseUrl ?? 'https://modelscope.cn';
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
    const resolvedToken = this.token ?? resolveToken(SourceKind.ModelScope);
    const headers = msAuthHeaders(resolvedToken);

    // Apply known prefix mappings (e.g. meta-llama -> LLM-Research)
    const mappedId = mapPrefix(repoId);

    // Fetch repo metadata
    const metaPath = repoType === RepoType.Model
      ? `/api/v1/models/${mappedId}`
      : `/api/v1/datasets/${mappedId}`;

    const metaRes = await mirrorFetch(`${this.baseUrl}${metaPath}`, { headers });

    if (!metaRes.ok) {
      throw new Error(
        `Failed to resolve ${repoType} "${mappedId}" on ModelScope: ${metaRes.status} ${metaRes.statusText}`,
      );
    }

    const meta: MsRepoInfo = await metaRes.json() as MsRepoInfo;
    const rev = revision ?? meta.default_branch ?? 'master';

    // Fetch file listing
    const files = repoType === RepoType.Model
      ? await this.fetchModelFiles(mappedId, rev, headers)
      : await this.fetchDatasetFiles(mappedId, rev, headers);

    return {
      id: mappedId,
      source: SourceKind.ModelScope,
      revision: rev,
      repoType,
      files,
    };
  }

  /**
   * {@inheritdoc SourceAdapter.listFiles}
   */
  async listFiles(repo: ResolvedRepo): Promise<RemoteFile[]> {
    const resolvedToken = this.token ?? resolveToken(SourceKind.ModelScope);
    const headers = msAuthHeaders(resolvedToken);

    return repo.repoType === RepoType.Model
      ? this.fetchModelFiles(repo.id, repo.revision, headers)
      : this.fetchDatasetFiles(repo.id, repo.revision, headers);
  }

  /**
   * {@inheritdoc SourceAdapter.downloadUrl}
   *
   * URL format: `https://modelscope.cn/models/{id}/resolve/{rev}/{path}`
   *
   * For datasets the path prefix changes to `datasets/` instead of `models/`.
   */
  downloadUrl(repo: ResolvedRepo, filePath: string): string {
    const typePrefix = repo.repoType === RepoType.Model ? 'models' : 'datasets';
    const encodedPath = encodeFilePath(filePath);
    return `${this.baseUrl}/${typePrefix}/${repo.id}/resolve/${repo.revision}/${encodedPath}`;
  }

  /**
   * {@inheritdoc SourceAdapter.search}
   *
   * Searches ModelScope for models matching a query string.
   *
   * @param query - Search query (e.g. `"llama"`, `"stable diffusion"`).
   * @returns     - An array of model identifiers matching the query.
   */
  async search(query: string): Promise<string[]> {
    const resolvedToken = this.token ?? resolveToken(SourceKind.ModelScope);
    const headers = msAuthHeaders(resolvedToken);

    const searchUrl = `${this.baseUrl}/api/v1/models?Query=${encodeURIComponent(query)}&PageSize=20`;
    const res = await mirrorFetch(searchUrl, { headers });

    if (!res.ok) {
      throw new Error(
        `ModelScope search failed: ${res.status} ${res.statusText}`,
      );
    }

    const body: MsSearchResult = await res.json() as MsSearchResult;
    const models = body.Data?.Models ?? [];

    return models
      .map((m) => {
        if (m.Namespace && m.Name) {
          return `${m.Namespace}/${m.Name}`;
        }
        return m.Name;
      })
      .filter((name): name is string => typeof name === 'string' && name.length > 0);
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  /**
   * Fetch the file listing for a model repository using the recursive
   * `/repo/files` endpoint.
   */
  private async fetchModelFiles(
    repoId: string,
    revision: string,
    headers: Record<string, string>,
  ): Promise<RemoteFile[]> {
    const url = `${this.baseUrl}/api/v1/models/${repoId}/repo/files?Revision=${encodeURIComponent(revision)}`;
    const res = await mirrorFetch(url, { headers });

    if (!res.ok) {
      throw new Error(
        `Failed to list files for model "${repoId}": ${res.status} ${res.statusText}`,
      );
    }

    const body: MsApiResponse<MsRepoFilesData> = await res.json() as MsApiResponse<MsRepoFilesData>;
    const entries = body.Data?.Files ?? [];

    return entries
      .filter((f) => (f.Type ?? f.type) !== 'tree')
      .map((f) => ({
        path: f.Path ?? f.path ?? '',
        size: f.Size ?? f.size,
        sha256: f.Sha256 ?? f.sha256,
        lfs: undefined,
      }));
  }

  /**
   * Fetch the file listing for a dataset repository using the paginated
   * tree API. ModelScope datasets can be large, so this fetches pages
   * until exhausted.
   */
  private async fetchDatasetFiles(
    repoId: string,
    revision: string,
    headers: Record<string, string>,
  ): Promise<RemoteFile[]> {
    const files: RemoteFile[] = [];
    let page = 1;
    const pageSize = 100;

    while (true) {
      const url = `${this.baseUrl}/api/v1/datasets/${repoId}/repo/tree?Revision=${encodeURIComponent(revision)}&Page=${page}&PageSize=${pageSize}`;
      const res = await mirrorFetch(url, { headers });

      if (!res.ok) {
        throw new Error(
          `Failed to list files for dataset "${repoId}" (page ${page}): ${res.status} ${res.statusText}`,
        );
      }

      const entries: MsFileTreeEntry[] = await res.json() as MsFileTreeEntry[];

      for (const entry of entries) {
        if (entry.type === 'blob') {
          files.push({
            path: entry.path,
            size: entry.size,
          });
        }
      }

      // If we got fewer entries than the page size, we've reached the end.
      if (entries.length < pageSize) {
        break;
      }

      page++;
    }

    return files;
  }
}

// ---------------------------------------------------------------------------
// Module-level helpers
// ---------------------------------------------------------------------------

/**
 * Apply known prefix mappings to a repository identifier.
 *
 * For example, `"meta-llama/Llama-3-8B"` is mapped to
 * `"LLM-Research/Llama-3-8B"` because ModelScope uses a different
 * namespace for the official Meta Llama releases.
 *
 * @param repoId - The original repository identifier.
 * @returns      - The mapped identifier, or the original if no mapping exists.
 */
function mapPrefix(repoId: string): string {
  const slashIdx = repoId.indexOf('/');
  if (slashIdx === -1) return repoId;

  const prefix = repoId.slice(0, slashIdx);
  const mapped = PREFIX_MAPPINGS[prefix];

  if (mapped) {
    return `${mapped}${repoId.slice(slashIdx)}`;
  }

  return repoId;
}

/**
 * Encode a file path for use in a ModelScope URL.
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
