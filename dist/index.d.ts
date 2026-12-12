/**
 * Shared types for the mirrordl CLI tool.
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
/** A single item in the download plan. */
interface DownloadPlanItem {
    /** The remote file metadata. */
    file: RemoteFile;
    /** Final destination path on disk. */
    targetPath: string;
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
 * 3. For any other id, default to {@link SourceKind.HfMirror} — the mirror
 *    is generally the fastest reachable source for most regions.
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
 * 3. Config file (~/.mirrordl/config.toml)
 */
declare function resolveToken(source: SourceKind, cliToken?: string): string | undefined;

declare function setProxy(proxyUrl: string | undefined): void;
/**
 * Clean up all connection pools and the cached proxy agent. Call on process exit.
 */
declare function closePool(): void;

type DownloadCompletionStatus = 'downloaded' | 'skipped' | 'failed' | 'cancelled';
interface DownloadProgressInfo {
    /** Remote path identifying the file that emitted this sample. */
    filePath: string;
    downloadedBytes: number;
    speed: number;
    averageSpeed: number;
}
type ProgressSample = Omit<DownloadProgressInfo, 'filePath'>;
interface AggregatedProgress {
    downloadedBytes: number;
    speed: number;
    averageSpeed: number;
    percent: number | null;
    etaSeconds: number | null;
}
/**
 * Tracks one progress snapshot per active file and exposes plan-wide totals.
 */
declare class DownloadProgressAggregator {
    private readonly totalBytes;
    private readonly startTime;
    private readonly files;
    private readonly completedFiles;
    private completedBytes;
    constructor(totalBytes: number, startTime?: number);
    update(fileId: string, sample: ProgressSample, now?: number): AggregatedProgress;
    complete(fileId: string, fileBytes: number, status: DownloadCompletionStatus): AggregatedProgress;
    snapshot(now?: number): AggregatedProgress;
}
interface LowSpeedMonitorOptions {
    thresholdBytesPerSecond?: number;
    durationMs?: number;
}
/** Detects a continuous low-throughput window without relying on wall-clock time. */
declare class LowSpeedMonitor {
    private belowSince;
    private triggered;
    private readonly thresholdBytesPerSecond;
    private readonly durationMs;
    constructor(opts?: LowSpeedMonitorOptions);
    update(speedBytesPerSecond: number, now?: number): boolean;
    reset(): void;
}
declare function formatDownloadPlanSummary(fileCount: number, totalBytes: number, outputDir: string): string;
/**
 * Default number of files downloaded in parallel when the user gives no
 * `--threads`. Chosen high enough that a typical multi-shard GGUF plan is fully
 * parallel out of the box — performance should not require tuning.
 */
declare const DEFAULT_PARALLEL_FILES = 8;
/** Put the CLI and transfer worker on the same safe positive thread count. */
declare function normalizeDownloadThreads(raw: number | undefined, fallback?: number): number;

/**
 * Single-file download worker — powered by @transferx/downloader.
 *
 * Uses the library's parallel chunk engine with byte-level resume,
 * adaptive concurrency, and crash-safe session persistence.
 */

declare const DEFAULT_RESUME_STORE_DIR = ".transferx-downloads";
/**
 * Hard ceiling on sockets a single file download can actually use.
 *
 * `@transferx/downloader`'s PooledHttpClient clamps its undici.Pool to
 * `Math.min(Math.max(1, connections), 8)` regardless of what the engine asks
 * for, so eight is the real per-file ceiling — not 64.
 *
 * Asking for more than eight does not add sockets. It deepens the queue that
 * chunks sit in, and a queued chunk is still burning its per-chunk timeout
 * budget even though no bytes are moving. Keep dispatch at pool size so the
 * queue stays shallow.
 */
declare const MAX_SOCKETS_PER_FILE = 8;
/**
 * Resolve the engine's initial concurrency for one file.
 *
 * Requested threads are honoured up to {@link MAX_SOCKETS_PER_FILE}; beyond
 * that they are clamped so dispatch matches real pool capacity.
 */
declare function effectiveFileConcurrency(threads?: number): number;
/**
 * Choose a chunk size that cannot outlive its own timeout budget.
 *
 * The engine applies `timeoutMs` to each chunk's whole wall clock — queue wait
 * plus transfer. That makes chunk size and timeout a fixed pair: a 32 MiB chunk
 * needs a sustained 273 KiB/s per socket to finish inside 120s, and anything
 * slower is guaranteed to abort no matter how many connections are open.
 * Because a CDN can collapse to ~160 KiB/s per socket, a fixed 32 MiB/120s pair
 * turns a temporary slowdown into a hard failure.
 *
 * Rather than only widening the timeout (which would let a genuinely stalled
 * socket hang around for longer), scale the chunk down so the *floor*
 * throughput a chunk tolerates stays low. The floor is held at
 * {@link MIN_SUSTAINED_BYTES_PER_SECOND}, which is well under what even a badly
 * degraded CDN delivers per socket.
 *
 * @param timeoutMs - Per-chunk budget in milliseconds.
 * @returns           Chunk size in bytes, clamped to [1 MiB, 32 MiB].
 */
declare function chooseChunkSize(timeoutMs: number): number;
interface DownloadFileOptions {
    signal?: AbortSignal;
    headers?: Record<string, string>;
    onProgress?: (info: DownloadProgressInfo) => void;
    concurrency?: number;
    lowSpeedThresholdBytesPerSecond?: number;
    lowSpeedDurationMs?: number;
    maxAutoRecoveries?: number;
    now?: () => number;
    storeDir?: string;
    /** Per-chunk transfer budget in ms (default 120s). */
    timeoutMs?: number;
}
/**
 * Download a single file using @transferx/downloader.
 *
 * A sustained low-throughput window cancels the current task so TransferX
 * persists its session, then creates a new task that resumes from that
 * session. A DownloadTask is never started twice.
 */
declare function downloadFile(item: DownloadPlanItem, url: string, opts: DownloadFileOptions): Promise<void>;

/**
 * Download orchestrator — powered by @transferx/downloader.
 *
 * Builds a download plan from a resolved repository and a filter predicate,
 * then executes the plan using DownloadManager for concurrent downloads.
 */

/**
 * Build a download plan by filtering remote files and computing local target paths.
 *
 * @param repo      - The fully-resolved repository.
 * @param outputDir - Local output directory (e.g. `./models`).
 * @param filter    - Predicate that returns `true` for files to download.
 * @returns          - An ordered array of {@link DownloadPlanItem}s.
 */
declare function buildPlan(repo: ResolvedRepo, outputDir: string, filter: (f: RemoteFile) => boolean): Promise<DownloadPlanItem[]>;
interface ExecutePlanOptions {
    threads?: number;
    signal?: AbortSignal;
    headers?: Record<string, string>;
    /** Directory for crash-safe resume sessions (default: `.transferx-downloads`). */
    storeDir?: string;
    /** Sustained low-throughput thresholds forwarded to the per-file worker. */
    lowSpeedThresholdBytesPerSecond?: number;
    lowSpeedDurationMs?: number;
    maxAutoRecoveries?: number;
    onFileStart?: (item: DownloadPlanItem, index: number, total: number) => void;
    onFileComplete?: (item: DownloadPlanItem, index: number, total: number, status: DownloadCompletionStatus) => void;
    onProgress?: (info: DownloadProgressInfo) => void;
}
interface ExecutePlanResult {
    downloaded: number;
    skipped: number;
    failed: number;
}
/**
 * Execute a download plan concurrently.
 *
 * Each file is downloaded via @transferx/downloader which handles parallel
 * range downloads, resume, retry, and progress. Files that already exist
 * with correct size are counted as skipped.
 */
declare function executePlan(plan: DownloadPlanItem[], adapter: SourceAdapter, repo: ResolvedRepo, opts: ExecutePlanOptions): Promise<ExecutePlanResult>;

/**
 * Path resolution for mirrordl.
 *
 * Computes output directories, platform-appropriate cache locations,
 * and sanitises path components for safe filesystem operations.
 *
 * Default download paths:
 * - HuggingFace / HF Mirror: `~/.cache/huggingface`
 * - ModelScope: `~/.cache/modelscope`
 */

/**
 * Return the default HuggingFace cache directory.
 *
 * This matches the standard `huggingface_hub` cache location:
 * - **Linux/macOS**: `~/.cache/huggingface`
 * - **Windows**: `C:\Users\<user>\.cache\huggingface`
 *
 * @returns The absolute path to the HuggingFace cache directory.
 */
declare function getHuggingFaceCacheDir(): string;
/**
 * Return the default ModelScope cache directory.
 *
 * This matches the standard `modelscope` cache location:
 * - **Linux/macOS**: `~/.cache/modelscope`
 * - **Windows**: `C:\Users\<user>\.cache\modelscope`
 *
 * @returns The absolute path to the ModelScope cache directory.
 */
declare function getModelScopeCacheDir(): string;
/**
 * Return the platform-specific cache directory for mirrordl itself.
 *
 * @returns The absolute path to the mirrordl cache directory.
 */
declare function getCacheDir(): string;
/**
 * Compute the output directory for a downloaded repository.
 *
 * - If `output` is explicitly provided, it is used as-is.
 * - Otherwise, uses the standard cache directory for each source:
 *   - HF / HF Mirror: `~/.cache/huggingface/{repoId}`
 *   - ModelScope: `~/.cache/modelscope/{repoId}`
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
 * Cache compatibility symlinks for mirrordl.
 *
 * After files are downloaded into the mirrordl cache layout, this module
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
 * native cache path to the actual file inside the mirrordl output directory.
 *
 * @param outputDir - The directory where files were downloaded.
 * @param repo      - The fully resolved repository.
 * @param opts      - Optional flags.
 * @param opts.noSymlinks - If `true`, skip symlink creation entirely.
 */
declare function createCompatLinks(outputDir: string, repo: ResolvedRepo, opts?: {
    noSymlinks?: boolean;
    linkTarget?: 'hf' | 'modelscope' | 'all';
}): Promise<void>;

/**
 * ComfyUI model file classification and routing.
 *
 * Classifies model files (by filename patterns and optional repository path
 * context) into the correct ComfyUI subdirectory so downloaded artifacts land
 * where the ComfyUI loader expects them.
 */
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
declare function classifyModelFile(filename: string, repoPath?: string): string;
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
declare function getComfyuiModelDir(comfyuiRoot: string, subdir: string): string;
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
declare function printClassificationTable(): void;

/**
 * LM Studio model file classification and routing.
 *
 * Classifies model files (by filename patterns) into the correct LM Studio
 * subdirectory structure.
 */
/**
 * Get the LM Studio models directory.
 *
 * @param root - Optional custom root directory (defaults to ~/.lmstudio)
 * @returns The full path to the models directory
 */
declare function getLmstudioModelsDir(root?: string): string;
/**
 * Get the model directory for a specific model.
 *
 * @param repoId - The repository ID (e.g., "meta-llama/Llama-2-7b")
 * @param root - Optional custom root directory
 * @returns The full path to the model directory
 */
declare function getLmstudioModelDir(repoId: string, root?: string): string;

/**
 * Configuration loading and merging for mirrordl.
 *
 * Loads TOML config from the platform-appropriate config directory using
 * cosmiconfig, then merges CLI arguments on top (CLI wins).
 */

/**
 * Load configuration from the platform config directory.
 *
 * Searches `~/.config/mirrordl/config.toml` (Linux),
 * `~/Library/Application Support/mirrordl/config.toml` (macOS), or
 * `%APPDATA%/mirrordl/config.toml` (Windows).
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
 * Formatting utilities for mirrordl.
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
 * File filtering utilities for mirrordl.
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

interface QuantPreset {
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
declare const QUANT_PRESETS: Record<string, QuantPreset>;
/**
 * Match a filename against quantization patterns.
 *
 * @param filename - The file name (not full path).
 * @param quant    - The quantization preset key (e.g. "q4_k_m", "fp16", "awq").
 * @returns        - `true` if the filename matches the quant preset.
 */
declare function matchQuant(filename: string, quant: string): boolean;
/**
 * List all available quantization presets with descriptions.
 */
declare function listQuantPresets(): Array<{
    key: string;
    name: string;
    description: string;
}>;
/**
 * Whether a file is a multimodal (vision) companion that must be downloaded
 * together with the main model for image recognition.
 *
 * Only `.gguf` files qualify — vision companions are always distributed as
 * GGUFs next to the quantized main model, and this keeps non-model files out
 * of the auto-inclusion path.
 */
declare function isVisionCompanionFile(filename: string): boolean;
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
declare function selectVisionCompanions(files: readonly RemoteFile[]): RemoteFile[];
/** Result of combining a base file predicate with an optional quant selection. */
interface QuantSelectionResult {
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
declare function buildQuantSelection(repoFiles: readonly RemoteFile[], baseFilter: (file: RemoteFile) => boolean, quant: string | undefined): QuantSelectionResult;

export { type AggregatedProgress, DEFAULT_PARALLEL_FILES, DEFAULT_RESUME_STORE_DIR, type DownloadCompletionStatus, type DownloadPlanItem, DownloadProgressAggregator, type DownloadProgressInfo, LowSpeedMonitor, type LowSpeedMonitorOptions, MAX_SOCKETS_PER_FILE, type MirrorConfig, type ProbeOptions, type ProbeResult, type ProgressSample, type PullOptions, QUANT_PRESETS, type QuantPreset, type QuantSelectionResult, type RemoteFile, RepoType, type ResolvedRepo, type SourceAdapter, SourceKind, SourceLabel, autoDetect, buildFilter, buildPlan, buildQuantSelection, chooseBest, chooseChunkSize, classifyModelFile, closePool, createCompatLinks, downloadFile, effectiveFileConcurrency, executePlan, formatBytes, formatDownloadPlanSummary, formatDuration, getAdapter, getCacheDir, getComfyuiModelDir, getHuggingFaceCacheDir, getLmstudioModelDir, getLmstudioModelsDir, getModelScopeCacheDir, isVisionCompanionFile, listQuantPresets, loadConfig, matchQuant, mergeConfig, normalizeDownloadThreads, printClassificationTable, probeAll, probeSource, resolveOutputDir, resolveToken, selectVisionCompanions, setProxy, truncatePath };
