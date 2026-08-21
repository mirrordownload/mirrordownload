/**
 * mirror-downloader — public API
 *
 * Re-export the key types and functions so downstream consumers can
 * use this package as a library (not just a CLI).
 */

// --- Types ---
export {
  RepoType,
  SourceKind,
  SourceLabel,
  type RemoteFile,
  type ResolvedRepo,
  type DownloadPlanItem,
  type ProbeResult,
  type PullOptions,
  type ProbeOptions,
  type MirrorConfig,
} from './lib/types.js'

// --- Adapters ---
export { getAdapter, autoDetect } from './adapters/registry.js'
export type { SourceAdapter } from './adapters/types.js'

// --- Network ---
export { probeAll, probeSource, chooseBest } from './net/probe.js'
export { resolveToken } from './net/auth.js'

// --- Transfer ---
export { buildPlan, executePlan } from './transfer/orchestrator.js'
export { downloadFile } from './transfer/worker.js'
export { DEFAULT_RESUME_STORE_DIR } from './transfer/worker.js'
export {
  DownloadProgressAggregator,
  LowSpeedMonitor,
  normalizeDownloadThreads,
  formatDownloadPlanSummary,
} from './transfer/progress.js'
export type {
  AggregatedProgress,
  DownloadCompletionStatus,
  DownloadProgressInfo,
  LowSpeedMonitorOptions,
  ProgressSample,
} from './transfer/progress.js'

// --- Store ---
export { resolveOutputDir } from './store/paths.js'
export { createCompatLinks } from './store/links.js'

// --- Config ---
export { loadConfig, mergeConfig } from './lib/config.js'

// --- Format ---
export { formatBytes, formatDuration, truncatePath } from './lib/format.js'

// --- Filter ---
export { buildFilter } from './lib/filter.js'
