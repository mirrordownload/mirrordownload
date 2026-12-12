import { formatBytes } from '../lib/format.js';

export type DownloadCompletionStatus = 'downloaded' | 'skipped' | 'failed' | 'cancelled';

export interface DownloadProgressInfo {
  /** Remote path identifying the file that emitted this sample. */
  filePath: string;
  downloadedBytes: number;
  speed: number;
  averageSpeed: number;
}

export type ProgressSample = Omit<DownloadProgressInfo, 'filePath'>;

export interface AggregatedProgress {
  downloadedBytes: number;
  speed: number;
  averageSpeed: number;
  percent: number | null;
  etaSeconds: number | null;
}

interface FileProgressState {
  downloadedBytes: number;
  speed: number;
}

/**
 * Tracks one progress snapshot per active file and exposes plan-wide totals.
 */
export class DownloadProgressAggregator {
  private readonly files = new Map<string, FileProgressState>();
  private readonly completedFiles = new Set<string>();
  private completedBytes = 0;

  constructor(
    private readonly totalBytes: number,
    private readonly startTime = performance.now(),
  ) {}

  update(
    fileId: string,
    sample: ProgressSample,
    now = performance.now(),
  ): AggregatedProgress {
    this.files.set(fileId, {
      downloadedBytes: Math.max(0, sample.downloadedBytes),
      speed: Math.max(0, Number.isFinite(sample.speed) ? sample.speed : 0),
    });
    return this.snapshot(now);
  }

  complete(
    fileId: string,
    fileBytes: number,
    status: DownloadCompletionStatus,
  ): AggregatedProgress {
    this.files.delete(fileId);

    if (
      (status === 'downloaded' || status === 'skipped') &&
      !this.completedFiles.has(fileId)
    ) {
      this.completedFiles.add(fileId);
      this.completedBytes += Math.max(0, fileBytes);
    }

    return this.snapshot();
  }

  snapshot(now = performance.now()): AggregatedProgress {
    let activeBytes = 0;
    let speed = 0;

    for (const file of this.files.values()) {
      activeBytes += file.downloadedBytes;
      speed += file.speed;
    }

    const downloadedBytes = this.completedBytes + activeBytes;
    const elapsedSeconds = Math.max(0, (now - this.startTime) / 1000);
    const averageSpeed = elapsedSeconds > 0 ? downloadedBytes / elapsedSeconds : 0;
    const percent = this.totalBytes > 0
      ? Math.round((downloadedBytes / this.totalBytes) * 1000) / 10
      : null;
    const etaSeconds = averageSpeed > 0 && this.totalBytes > downloadedBytes
      ? Math.ceil((this.totalBytes - downloadedBytes) / averageSpeed)
      : null;

    return {
      downloadedBytes,
      speed,
      averageSpeed,
      percent,
      etaSeconds,
    };
  }
}

export interface LowSpeedMonitorOptions {
  thresholdBytesPerSecond?: number;
  durationMs?: number;
}

/** Detects a continuous low-throughput window without relying on wall-clock time. */
export class LowSpeedMonitor {
  private belowSince: number | undefined;
  private triggered = false;

  private readonly thresholdBytesPerSecond: number;
  private readonly durationMs: number;

  constructor(opts: LowSpeedMonitorOptions = {}) {
    this.thresholdBytesPerSecond = opts.thresholdBytesPerSecond ?? 100 * 1024;
    this.durationMs = opts.durationMs ?? 60_000;
  }

  update(speedBytesPerSecond: number, now = performance.now()): boolean {
    if (this.triggered) return false;

    const isLow = !Number.isFinite(speedBytesPerSecond) ||
      speedBytesPerSecond <= this.thresholdBytesPerSecond;

    if (!isLow) {
      this.belowSince = undefined;
      return false;
    }

    this.belowSince ??= now;
    if (now - this.belowSince < this.durationMs) return false;

    this.triggered = true;
    return true;
  }

  reset(): void {
    this.belowSince = undefined;
    this.triggered = false;
  }
}

export function formatDownloadPlanSummary(
  fileCount: number,
  totalBytes: number,
  outputDir: string,
): string {
  return `Download: ${fileCount} files | ${formatBytes(totalBytes)} | ${outputDir}`;
}

/**
 * Default number of files downloaded in parallel when the user gives no
 * `--threads`. Chosen high enough that a typical multi-shard GGUF plan is fully
 * parallel out of the box — performance should not require tuning.
 */
export const DEFAULT_PARALLEL_FILES = 8;

/** Put the CLI and transfer worker on the same safe positive thread count. */
export function normalizeDownloadThreads(
  raw: number | undefined,
  fallback = DEFAULT_PARALLEL_FILES,
): number {
  const safeFallback = Number.isFinite(fallback) && fallback >= 1
    ? Math.floor(fallback)
    : DEFAULT_PARALLEL_FILES;
  if (raw === undefined || !Number.isFinite(raw) || raw < 1) {
    return safeFallback;
  }
  return Math.floor(raw);
}
