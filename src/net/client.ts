import { Pool, Client, ProxyAgent } from 'undici';

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 3;
const BACKOFF_BASE_MS = 500;

/** Global proxy URL. */
let globalProxyUrl: string | undefined;

/** Connection pools per origin. */
const pools = new Map<string, Pool>();

export function setProxy(proxyUrl: string | undefined): void {
  globalProxyUrl = proxyUrl;
  // Reset all pools when proxy changes.
  for (const pool of pools.values()) {
    pool.close();
  }
  pools.clear();
}

export function getProxy(): string | undefined {
  return globalProxyUrl;
}

/**
 * Get or create a connection pool for the given URL's origin.
 * Reuses TCP connections across requests — critical for throughput.
 */
function getPool(url: string): Pool | ProxyAgent {
  if (globalProxyUrl) {
    return new ProxyAgent({
      uri: globalProxyUrl,
      connect: { timeout: 10_000 },
      requestTls: { servername: new URL(url).hostname },
    });
  }

  const origin = new URL(url).origin;
  let pool = pools.get(origin);
  if (!pool) {
    pool = new Pool(origin, {
      keepAliveTimeout: 30_000,
      keepAliveMaxTimeout: 60_000,
      connections: 16,
      pipelining: 1,
      headersTimeout: 30_000,
    });
    pools.set(origin, pool);
  }
  return pool;
}

function backoffDelay(attempt: number): number {
  return BACKOFF_BASE_MS * 2 ** attempt + Math.random() * 200;
}

function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Fetch with retry, connection pooling, and proxy support.
 */
export async function mirrorFetch(
  url: string,
  opts?: {
    method?: string;
    headers?: Record<string, string>;
    signal?: AbortSignal;
    maxRetries?: number;
  },
): Promise<Response> {
  const maxRetries = opts?.maxRetries ?? DEFAULT_MAX_RETRIES;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (opts?.signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

    if (opts?.signal) {
      opts.signal.addEventListener('abort', () => controller.abort(), { once: true });
    }

    try {
      const dispatcher = getPool(url);

      const response = await fetch(url, {
        method: opts?.method ?? 'GET',
        headers: opts?.headers,
        signal: controller.signal,
        dispatcher: dispatcher as any,
      });

      clearTimeout(timeoutId);

      if (response.ok || !isRetryable(response.status)) {
        return response;
      }

      if (attempt < maxRetries) {
        const retryAfter = response.headers.get('Retry-After');
        const waitMs = retryAfter ? Number(retryAfter) * 1000 : backoffDelay(attempt);
        await sleep(waitMs);
        continue;
      }

      return response;
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      lastError = err;

      if (err instanceof DOMException && err.name === 'AbortError' && opts?.signal?.aborted) {
        throw err;
      }

      if (attempt < maxRetries) {
        await sleep(backoffDelay(attempt));
        continue;
      }
    }
  }

  throw lastError ?? new Error(`Failed to fetch ${url} after ${maxRetries + 1} attempts`);
}

interface HeadResult {
  status: number;
  contentLength?: number;
  acceptRanges?: boolean;
  contentType?: string;
}

export async function headRequest(
  url: string,
  opts?: { headers?: Record<string, string>; signal?: AbortSignal },
): Promise<HeadResult> {
  const res = await mirrorFetch(url, {
    method: 'HEAD',
    headers: opts?.headers,
    signal: opts?.signal,
  });

  const cl = res.headers.get('Content-Length');
  const ar = res.headers.get('Accept-Ranges');
  const ct = res.headers.get('Content-Type');

  return {
    status: res.status,
    contentLength: cl ? Number(cl) : undefined,
    acceptRanges: ar === 'bytes',
    contentType: ct ?? undefined,
  };
}

/**
 * Streaming download with progress. Uses 256KB internal buffer for throughput.
 */
export async function* streamDownload(
  url: string,
  opts: {
    signal?: AbortSignal;
    headers?: Record<string, string>;
    onProgress?: (bytes: number) => void;
  },
): AsyncGenerator<Uint8Array> {
  const res = await mirrorFetch(url, {
    headers: opts.headers,
    signal: opts.signal,
  });

  if (!res.ok) {
    throw new Error(`Download failed: ${res.status} ${res.statusText} for ${url}`);
  }

  if (!res.body) {
    throw new Error(`Response body is null for ${url}`);
  }

  const reader = res.body.getReader();
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.length;
      opts.onProgress?.(totalBytes);
      yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Clean up all connection pools. Call on process exit.
 */
export function closePool(): void {
  for (const pool of pools.values()) {
    pool.close();
  }
  pools.clear();
}
