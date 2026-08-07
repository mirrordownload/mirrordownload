/**
 * Shared types for the mirror-downloader CLI tool.
 *
 * Covers source enums, remote file metadata, resolved repositories,
 * download plan items, resume state, probe results, and option interfaces.
 */
/** The kind of repository being downloaded. */
declare enum RepoType {
    Model = "model",
    Dataset = "dataset"
}
/** The upstream source from which a repository is fetched. */
declare enum SourceKind {
    /** Hugging Face official (huggingface.co) */
    Hf = "hf",
    /** Hugging Face mirror (e.g. hf-mirror.com) */
    HfMirror = "hf-mirror",
    /** ModelScope (modelscope.cn) */
    ModelScope = "modelscope"
}
/** Human-readable labels for each {@link SourceKind}. */
declare const SourceLabel: Record<SourceKind, string>;
/** Describes a single file in a remote repository. */
interface RemoteFile {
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
/** A fully resolved repository with its file listing. */
interface ResolvedRepo {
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
/** State of a single chunk within a resumable download. */
interface ChunkState {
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
interface ResumeState {
    /** Per-chunk completion state. */
    chunks: ChunkState[];
    /** Total expected size of the file in bytes. */
    totalBytes: number;
}
/** A single item in the download plan. */
interface DownloadPlanItem {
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
/** Result of probing a source for availability and latency. */
interface ProbeResult {
    /** The source that was probed. */
    source: SourceKind;
    /** Round-trip latency in milliseconds, or null if unreachable. */
    latencyMs: number | null;
    /** Whether the source responded successfully. */
    available: boolean;
    /** Error message if the probe failed. */
    error?: string;
}
/** Options for the `pull` command. */
interface PullOptions {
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
interface ProbeOptions {
    /** Timeout in milliseconds for each probe request. */
    timeout?: number;
    /** Authentication token (if needed). */
    token?: string;
}
/** Persisted configuration loaded from file or environment. */
interface MirrorConfig {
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

/**
 * Source adapter interface for multi-source model/dataset downloads.
 *
 * Each upstream source (Hugging Face, HF Mirror, ModelScope) implements
 * this interface so the rest of the CLI operates source-agnostically.
 */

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
interface SourceAdapter {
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

/**
 * Adapter registry and factory.
 *
 * Provides a single entry point for obtaining the correct {@link SourceAdapter}
 * for a given {@link SourceKind}, and a heuristic auto-detection function
 * that guesses the source from a repository identifier pattern.
 */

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
declare function getAdapter(kind: SourceKind, opts?: {
    baseUrl?: string;
    token?: string;
}): SourceAdapter;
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
declare function autoDetect(repoId: string): SourceKind;

/**
 * HEAD-probes a source endpoint and measures latency in milliseconds.
 */
declare function probeSource(kind: SourceKind, opts?: {
    timeout?: number;
    token?: string;
}): Promise<ProbeResult>;
/**
 * Concurrently probes all 3 sources and returns their results.
 */
declare function probeAll(opts?: {
    timeout?: number;
    token?: string;
}): Promise<ProbeResult[]>;
/**
 * Picks the best source from probe results.
 * Strategy: prefer HuggingFace if its latency is <= 200ms;
 * otherwise pick the source with the lowest latency
 * (only considering sources that responded available).
 */
declare function chooseBest(results: ProbeResult[]): SourceKind;

/**
 * Resolves a token for the given source, checking:
 * 1. CLI argument (explicit)
 * 2. Environment variables
 * 3. Config file (~/.mirror-dl/config.toml)
 */
declare function resolveToken(source: SourceKind, cliToken?: string): string | undefined;

/**
 * Download orchestrator.
 *
 * Builds a download plan from a resolved repository and a filter predicate,
 * then executes the plan concurrently with progress reporting.
 */

/**
 * Build a download plan by filtering remote files, computing local target
 * paths, and checking existing resume state.
 *
 * Files that already have a complete local copy (verified against expected
 * hashes/size) are still included in the plan -- the worker will skip them
 * at execution time. This keeps the plan deterministic.
 *
 * @param repo      - The fully-resolved repository.
 * @param outputDir - Local output directory (e.g. `./models`).
 * @param filter    - Predicate that returns `true` for files that should be
 *                    included in the download plan.
 * @returns          - An ordered array of {@link DownloadPlanItem}s.
 */
declare function buildPlan(repo: ResolvedRepo, outputDir: string, filter: (f: RemoteFile) => boolean): Promise<DownloadPlanItem[]>;
/** Options for {@link executePlan}. */
interface ExecutePlanOptions {
    /** Maximum number of concurrent file downloads (default: 3). */
    threads?: number;
    /** Abort signal for cancelling all downloads. */
    signal?: AbortSignal;
    /**
     * Callback invoked before a file download begins.
     *
     * @param item  - The download plan item about to be downloaded.
     * @param index - Zero-based index of this file in the plan.
     * @param total - Total number of files in the plan.
     */
    onFileStart?: (item: DownloadPlanItem, index: number, total: number) => void;
    /**
     * Callback invoked after a file download completes (or is skipped).
     *
     * @param item  - The download plan item that was processed.
     * @param index - Zero-based index of this file in the plan.
     * @param total - Total number of files in the plan.
     */
    onFileComplete?: (item: DownloadPlanItem, index: number, total: number) => void;
    /** Per-file progress callback forwarded to the download worker. */
    onProgress?: (bytes: number) => void;
}
/** Result summary returned by {@link executePlan}. */
interface ExecutePlanResult {
    /** Number of files successfully downloaded (or verified existing). */
    downloaded: number;
    /** Number of files skipped (already complete locally). */
    skipped: number;
    /** Number of files that failed to download or verify. */
    failed: number;
}
/**
 * Execute a download plan concurrently, reporting progress via callbacks.
 *
 * Uses `p-limit` for concurrency control. Each file is downloaded via
 * {@link downloadFile}. Files that are already present and pass integrity
 * checks are counted as skipped without being re-downloaded.
 *
 * @param plan    - The download plan from {@link buildPlan}.
 * @param adapter - The source adapter for generating download URLs.
 * @param repo    - The resolved repository (used for URL generation).
 * @param opts    - Execution options.
 * @returns       - A summary of downloaded, skipped, and failed files.
 */
declare function executePlan(plan: DownloadPlanItem[], adapter: SourceAdapter, repo: ResolvedRepo, opts: ExecutePlanOptions): Promise<ExecutePlanResult>;

/**
 * Path resolution for mirror-downloader.
 *
 * Computes output directories, platform-appropriate cache locations,
 * and sanitises path components for safe filesystem operations.
 */

/**
 * Compute the output directory for a downloaded repository.
 *
 * - If `output` is explicitly provided, it is used as-is.
 * - Otherwise, the default location is
 *   `{cacheDir}/{source}/{repoId}`.
 *
 * The `repoId` is sanitised component-by-component to ensure it is
 * filesystem-safe.
 *
 * @param repoId - The canonical repository identifier (e.g. `"meta-llama/Llama-2-7b"`).
 * @param source - The upstream source kind.
 * @param output - Optional user-supplied output directory override.
 * @returns      - The absolute output directory path.
 */
declare function resolveOutputDir(repoId: string, source: SourceKind, output?: string): string;

/**
 * Cache compatibility symlinks for mirror-downloader.
 *
 * After files are downloaded into the mirror-dl cache layout, this module
 * creates symlinks that mirror the directory conventions used by:
 *
 * - **Hugging Face Hub** (`~/.cache/hub/models--{org}--{repo}/snapshots/{rev}`)
 * - **ModelScope** (its own cache layout)
 *
 * This allows tools that expect the native cache layout (e.g. `transformers`,
 * `datasets`) to discover downloaded files transparently.
 */

/**
 * Create compatibility symlinks in the appropriate native cache layout.
 *
 * For Hugging Face sources this creates the HF Hub snapshot layout.
 * For ModelScope it creates the ModelScope cache layout.
 * HF Mirror uses the same layout as Hugging Face.
 *
 * Symlinks are created for every file in `repo.files`, pointing from the
 * native cache path to the actual file inside the mirror-dl output directory.
 *
 * @param outputDir - The directory where files were downloaded.
 * @param repo      - The fully resolved repository.
 * @param opts      - Optional flags.
 * @param opts.noSymlinks - If `true`, skip symlink creation entirely.
 */
declare function createCompatLinks(outputDir: string, repo: ResolvedRepo, opts?: {
    noSymlinks?: boolean;
}): Promise<void>;

/**
 * Configuration loading and merging for mirror-downloader.
 *
 * Loads TOML config from the platform-appropriate config directory using
 * cosmiconfig, then merges CLI arguments on top (CLI wins).
 */

/**
 * Load configuration from the platform config directory.
 *
 * Searches `~/.config/mirror-dl/config.toml` (Linux),
 * `~/Library/Application Support/mirror-dl/config.toml` (macOS), or
 * `%APPDATA%/mirror-dl/config.toml` (Windows).
 *
 * @returns The merged configuration, or a default empty config if no file is found.
 */
declare function loadConfig(): Promise<MirrorConfig>;
/**
 * Merge a file-based config with CLI overrides.
 *
 * CLI arguments take precedence: if a CLI option is defined (not `undefined`)
 * it overwrites the corresponding file-config value.
 *
 * @param file - Configuration loaded from the TOML file.
 * @param cli  - Partial CLI overrides (only defined fields win).
 * @returns    - A new merged config object.
 */
declare function mergeConfig(file: MirrorConfig, cli: Partial<PullOptions>): MirrorConfig;

/**
 * Formatting utilities for mirror-downloader.
 *
 * Provides human-readable byte sizes, durations, path truncation, and
 * re-exports the `chalk` library for terminal styling.
 */

/**
 * Format a byte count into a human-readable string using binary (IEC) units.
 *
 * @param bytes - The number of bytes.
 * @returns     - A formatted string, e.g. `"1.50 GiB"`.
 */
declare function formatBytes(bytes: number): string;
/**
 * Format a duration in milliseconds into a human-readable string.
 *
 * Examples:
 * - `0` -> `"0ms"`
 * - `1500` -> `"1.5s"`
 * - `90_000` -> `"1m 30s"`
 * - `3_661_000` -> `"1h 1m 1s"`
 *
 * @param ms - Duration in milliseconds.
 * @returns  - A human-readable string.
 */
declare function formatDuration(ms: number): string;
/**
 * Truncate a file path to fit within a maximum display length.
 *
 * If the path is longer than `maxLen`, the beginning and/or end are replaced
 * with an ellipsis character (…) so the tail (filename) is usually preserved.
 *
 * @param p       - The path to truncate.
 * @param maxLen  - Maximum number of characters (default 60).
 * @returns       - The (possibly truncated) path string.
 */
declare function truncatePath(p: string, maxLen?: number): string;

/**
 * File filtering utilities for mirror-downloader.
 *
 * Builds a predicate that decides whether a given {@link RemoteFile} should be
 * downloaded based on exact-path matches, include globs, and exclude globs.
 */

/** Options for constructing a file filter. */
interface FilterOptions {
    /** If provided, only files whose relative path is in this list are included. */
    files?: string[];
    /** Glob patterns that a file must match (any match passes). */
    include?: string[];
    /** Glob patterns that exclude a file (any match rejects). */
    exclude?: string[];
}
/**
 * Build a predicate that tests whether a {@link RemoteFile} should be downloaded.
 *
 * The filter evaluates in this order:
 *
 * 1. **Exact match (`files`)** — If `files` is provided and non-empty, only
 *    files whose `path` appears in the list pass. Include/exclude patterns are
 *    ignored when an explicit file list is given.
 *
 * 2. **Exclude** — If `exclude` patterns are provided, any file matching at
 *    least one pattern is rejected.
 *
 * 3. **Include** — If `include` patterns are provided, only files matching at
 *    least one pattern pass. If no include patterns are specified, all files
 *    pass this step.
 *
 * A file with no matching include pattern is rejected when include patterns
 * exist; otherwise it passes. Exclude always takes precedence over include.
 *
 * @param opts - Filter configuration.
 * @returns    - A predicate function: `true` to download the file, `false` to skip.
 */
declare function buildFilter(opts: FilterOptions): (file: RemoteFile) => boolean;

export { type ChunkState, type DownloadPlanItem, type MirrorConfig, type ProbeOptions, type ProbeResult, type PullOptions, type RemoteFile, RepoType, type ResolvedRepo, type ResumeState, type SourceAdapter, SourceKind, SourceLabel, autoDetect, buildFilter, buildPlan, chooseBest, createCompatLinks, executePlan, formatBytes, formatDuration, getAdapter, loadConfig, mergeConfig, probeAll, probeSource, resolveOutputDir, resolveToken, truncatePath };
