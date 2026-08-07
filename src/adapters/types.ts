/**
 * Source adapter interface for multi-source model/dataset downloads.
 *
 * Each upstream source (Hugging Face, HF Mirror, ModelScope) implements
 * this interface so the rest of the CLI operates source-agnostically.
 */

import type { RepoType, RemoteFile, ResolvedRepo, SourceKind } from '../lib/types.js';

// ---------------------------------------------------------------------------
// SourceAdapter interface
// ---------------------------------------------------------------------------

/**
 * Contract that every source adapter must fulfil.
 *
 * Adapters are responsible for:
 * 1. **Resolving** a repository identifier into concrete metadata (revision,
 *    file listing, etc.).
 * 2. **Listing** files in a resolved repository.
 * 3. **Generating** direct-download URLs for individual files.
 * 4. Optionally **searching** for repositories by keyword (used by ModelScope).
 */
export interface SourceAdapter {
  /**
   * Resolve a repository identifier into fully-qualified metadata.
   *
   * The adapter contacts the upstream API, verifies the repo exists, and
   * returns a {@link ResolvedRepo} containing the resolved revision and
   * the complete file listing.
   *
   * @param repoId   - Canonical repo identifier (e.g. `"meta-llama/Llama-3-8B"`).
   * @param repoType - Whether this is a model or dataset repository.
   * @param revision - Optional branch, tag, or commit hash. Defaults to `"main"`.
   * @returns        - A fully resolved repository with its file listing.
   * @throws         - If the repo is not found or the API returns an error.
   */
  resolve(repoId: string, repoType: RepoType, revision?: string): Promise<ResolvedRepo>;

  /**
   * List all files in an already-resolved repository.
   *
   * Typically this is a lightweight operation since {@link resolve} already
   * populates the file list. This method exists for adapters where the
   * listing is paginated or needs a separate call.
   *
   * @param repo - A resolved repository from {@link resolve}.
   * @returns    - An array of remote files.
   */
  listFiles(repo: ResolvedRepo): Promise<RemoteFile[]>;

  /**
   * Build a direct-download URL for a single file.
   *
   * The returned URL should be usable as-is with any HTTP client (no auth
   * headers required for public repos; private repos may need Bearer tokens).
   *
   * @param repo     - The resolved repository.
   * @param filePath - Relative path of the file inside the repo.
   * @returns        - An absolute download URL.
   */
  downloadUrl(repo: ResolvedRepo, filePath: string): string;

  /**
   * Search for repositories by keyword (optional).
   *
   * Only ModelScope implements this; other sources return `undefined`.
   *
   * @param query - Search query string.
   * @returns     - An array of matching repository identifiers, or `undefined`
   *               if search is not supported.
   */
  search?(query: string): Promise<string[]>;
}
