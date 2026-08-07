/**
 * Shared types for the mirror-downloader CLI tool.
 *
 * Covers source enums, remote file metadata, resolved repositories,
 * download plan items, resume state, probe results, and option interfaces.
 */

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

/** The kind of repository being downloaded. */
export enum RepoType {
  Model = 'model',
  Dataset = 'dataset',
}

/** The upstream source from which a repository is fetched. */
export enum SourceKind {
  /** Hugging Face official (huggingface.co) */
  Hf = 'hf',
  /** Hugging Face mirror (e.g. hf-mirror.com) */
  HfMirror = 'hf-mirror',
  /** ModelScope (modelscope.cn) */
  ModelScope = 'modelscope',
}

/** Human-readable labels for each {@link SourceKind}. */
export const SourceLabel: Record<SourceKind, string> = {
  [SourceKind.Hf]: 'Hugging Face',
  [SourceKind.HfMirror]: 'HF Mirror',
  [SourceKind.ModelScope]: 'ModelScope',
};

// ---------------------------------------------------------------------------
// Remote file metadata
// ---------------------------------------------------------------------------

/** Describes a single file in a remote repository. */
export interface RemoteFile {
  /** Relative path inside the repository (e.g. "config.json"). */
  path: string;
  /** File size in bytes, if known. */
  size?: number;
  /** SHA-256 hex digest, if available. */
  sha256?: string;
  /** MD5 hex digest, if available. */
  md5?: string;
  /** Whether the file is stored via Git LFS. */
  lfs?: boolean;
}

// ---------------------------------------------------------------------------
// Resolved repository
// ---------------------------------------------------------------------------

/** A fully resolved repository with its file listing. */
export interface ResolvedRepo {
  /** Canonical repo identifier (e.g. "meta-llama/Llama-2-7b"). */
  id: string;
  /** The source the repository was resolved from. */
  source: SourceKind;
  /** The revision / commit / branch that was resolved. */
  revision: string;
  /** Whether this is a model or dataset repository. */
  repoType: RepoType;
  /** All files available at the resolved revision. */
  files: RemoteFile[];
}

// ---------------------------------------------------------------------------
// Download plan & resume state
// ---------------------------------------------------------------------------

/** State of a single chunk within a resumable download. */
export interface ChunkState {
  /** Zero-based chunk index. */
  index: number;
  /** Inclusive start byte offset. */
  start: number;
  /** Exclusive end byte offset. */
  end: number;
  /** Whether this chunk has been fully downloaded. */
  completed: boolean;
}

/** Tracks resume progress for a partially downloaded file. */
export interface ResumeState {
  /** Per-chunk completion state. */
  chunks: ChunkState[];
  /** Total expected size of the file in bytes. */
  totalBytes: number;
}

/** A single item in the download plan. */
export interface DownloadPlanItem {
  /** The remote file metadata. */
  file: RemoteFile;
  /** Final destination path on disk. */
  targetPath: string;
  /** Temporary path for the in-progress download. */
  partPath: string;
  /** Path to the JSON resume-state file. */
  statePath: string;
  /** Existing resume state, or null if starting fresh. */
  resume: ResumeState | null;
}

// ---------------------------------------------------------------------------
// Probe
// ---------------------------------------------------------------------------

/** Result of probing a source for availability and latency. */
export interface ProbeResult {
  /** The source that was probed. */
  source: SourceKind;
  /** Round-trip latency in milliseconds, or null if unreachable. */
  latencyMs: number | null;
  /** Whether the source responded successfully. */
  available: boolean;
  /** Error message if the probe failed. */
  error?: string;
}

// ---------------------------------------------------------------------------
// CLI / library option interfaces
// ---------------------------------------------------------------------------

/** Options for the `pull` command. */
export interface PullOptions {
  /** Repository identifier (e.g. "meta-llama/Llama-2-7b"). */
  repoId: string;
  /** Preferred source to download from. */
  source?: SourceKind;
  /** Whether to treat the repo as a model or dataset. */
  repoType?: RepoType;
  /** Local output directory. */
  output?: string;
  /** Exact file paths to download (overrides include/exclude). */
  files?: string[];
  /** Glob patterns for files to include. */
  include?: string[];
  /** Glob patterns for files to exclude. */
  exclude?: string[];
  /** Authentication token for private repos. */
  token?: string;
  /** Number of concurrent download threads. */
  threads?: number;
  /** If true, skip symlinks when downloading. */
  noSymlinks?: boolean;
  /** If true, display the plan without downloading. */
  dryRun?: boolean;
}

/** Options for the `probe` command. */
export interface ProbeOptions {
  /** Timeout in milliseconds for each probe request. */
  timeout?: number;
  /** Authentication token (if needed). */
  token?: string;
}

/** Persisted configuration loaded from file or environment. */
export interface MirrorConfig {
  /** Default number of download threads. */
  threads?: number;
  /** Directory for caching download state and metadata. */
  cacheDir?: string;
  /** Default authentication token. */
  token?: string;
  /** Default source preference. */
  source?: SourceKind;
  /** Default request timeout in milliseconds. */
  timeout?: number;
}
