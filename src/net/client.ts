const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 3;
const BACKOFF_BASE_MS = 500;

function backoffDelay(attempt: number): number {
  // Exponential backoff with jitter: base * 2^attempt + random jitter
  return BACKOFF_BASE_MS * 2 ** attempt + Math.random() * 200;
}

function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * Fetch with exponential backoff retry (3 attempts by default) and timeout support.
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
    // If caller already aborted, bail immediately
    if (opts?.signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

    // Chain the caller's signal if provided
    if (opts?.signal) {
      opts.signal.addEventListener('abort', () => controller.abort(), {
        once: true,
      });
    }

    try {
      const response = await fetch(url, {
        method: opts?.method ?? 'GET',
        headers: opts?.headers,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (response.ok || !isRetryable(response.status)) {
        return response;
      }

      // Retryable HTTP status (429 or 5xx)
      if (attempt < maxRetries) {
        const retryAfter = response.headers.get('Retry-After');
        const waitMs = retryAfter
          ? Number(retryAfter) * 1000
          : backoffDelay(attempt);
        await sleep(waitMs);
        continue;
      }

      return response; // Last attempt, return whatever we got
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      lastError = err;

      // Do not retry if the caller aborted
      if (
        err instanceof DOMException && err.name === 'AbortError' &&
        opts?.signal?.aborted
      ) {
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

/**
 * HEAD request returning parsed headers: status, contentLength, acceptRanges, contentType.
 */
export async function headRequest(
  url: string,
  opts?: {
    headers?: Record<string, string>;
    signal?: AbortSignal;
  },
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
 * Streaming download with progress callback. Yields chunks as Uint8Array.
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
    throw new Error(
      `Download failed: ${res.status} ${res.statusText} for ${url}`,
    );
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
