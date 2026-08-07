import { SourceKind, type ProbeResult } from '../lib/types.js';
import { headRequest } from './client.js';
import { authHeaders } from './auth.js';

const PROBE_URLS: Record<SourceKind, string> = {
  [SourceKind.Hf]: 'https://huggingface.co',
  [SourceKind.HfMirror]: 'https://hf-mirror.com',
  [SourceKind.ModelScope]: 'https://modelscope.cn',
};

const HF_PREFER_THRESHOLD_MS = 200;

const ALL_SOURCES: SourceKind[] = [
  SourceKind.Hf,
  SourceKind.HfMirror,
  SourceKind.ModelScope,
];

/**
 * HEAD-probes a source endpoint and measures latency in milliseconds.
 */
export async function probeSource(
  kind: SourceKind,
  opts?: { timeout?: number; token?: string },
): Promise<ProbeResult> {
  const url = PROBE_URLS[kind];
  const controller = new AbortController();
  const timeoutMs = opts?.timeout ?? 5000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const start = performance.now();
    const result = await headRequest(url, {
      headers: authHeaders(opts?.token),
      signal: controller.signal,
    });
    const latencyMs = Math.round(performance.now() - start);

    return {
      source: kind,
      latencyMs,
      available: result.status >= 200 && result.status < 400,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      source: kind,
      latencyMs: null,
      available: false,
      error: message,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Concurrently probes all 3 sources and returns their results.
 */
export async function probeAll(
  opts?: { timeout?: number; token?: string },
): Promise<ProbeResult[]> {
  return Promise.all(ALL_SOURCES.map((kind) => probeSource(kind, opts)));
}

/**
 * Picks the best source from probe results.
 * Strategy: prefer HuggingFace if its latency is <= 200ms;
 * otherwise pick the source with the lowest latency
 * (only considering sources that responded available).
 */
export function chooseBest(results: ProbeResult[]): SourceKind {
  const available = results.filter((r) => r.available);

  // If nothing succeeded, fall back to HF
  if (available.length === 0) return SourceKind.Hf;

  const hf = available.find((r) => r.source === SourceKind.Hf);
  if (hf && hf.latencyMs !== null && hf.latencyMs <= HF_PREFER_THRESHOLD_MS) {
    return SourceKind.Hf;
  }

  // Otherwise, pick the lowest latency (skip any with null latency)
  const withLatency = available.filter((r) => r.latencyMs !== null);
  if (withLatency.length === 0) return SourceKind.Hf;

  withLatency.sort((a, b) => a.latencyMs! - b.latencyMs!);
  return withLatency[0].source;
}
