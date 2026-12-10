// Fetching JSON from a rate-limited API. fetch and sleep are passed in, so tests run without
// the network or real waiting.

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export type Sleep = (ms: number) => Promise<void>;

export const sleep: Sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export interface GetJsonOptions {
  fetch?: Fetch;
  sleep?: Sleep;
  headers?: Record<string, string>;
  /** Sends this as a JSON POST body instead of a GET. */
  body?: unknown;
  timeoutMs?: number;
  /** Extra tries after a timeout, network error or 5xx. */
  retries?: number;
  /** Extra tries after 429 Too Many Requests. */
  rateLimitRetries?: number;
  /** Wait after a 429 without a Retry-After header, times the try number. */
  rateLimitWaitMs?: number;
}

/** Seconds or an HTTP date in Retry-After, as milliseconds; null when absent or unreadable. */
export function retryAfterMs(header: string | null, now: number): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

/**
 * GET a JSON body (POST with opts.body). A 4xx answer other than 429 is returned as is (its body carries the API's
 * error message). 429 waits as long as the API asks, then tries again; a non-JSON body becomes
 * "HTTP 503: Service Unavailable" instead of a JSON parse error.
 */
export async function getJson(url: string, opts: GetJsonOptions = {}): Promise<unknown> {
  const {
    fetch: doFetch = fetch,
    sleep: wait = sleep,
    headers = {},
    body: payload,
    timeoutMs = 5000,
    retries = 1,
    rateLimitRetries = 3,
    rateLimitWaitMs = 20_000,
  } = opts;
  let failures = 0;
  let limited = 0;
  for (;;) {
    let error: Error;
    try {
      const init: RequestInit =
        payload === undefined
          ? { headers }
          : {
              method: "POST",
              headers: { ...headers, "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            };
      const res = await doFetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      const text = await res.text();
      if (res.status === 429) {
        if (limited >= rateLimitRetries) throw new Error(`HTTP 429: ${text.trim()}`);
        limited++;
        const ms = retryAfterMs(res.headers.get("retry-after"), Date.now());
        await wait(ms ?? rateLimitWaitMs * limited);
        continue;
      }
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        throw new Error(`HTTP ${res.status}: ${text.trim().slice(0, 100) || "empty body"}`);
      }
      // 4xx answers carry a clear error message; retrying will not change them.
      if (res.status < 500) return body;
      error = new Error(`HTTP ${res.status}`);
    } catch (err) {
      error = err as Error;
      if (error.message.startsWith("HTTP 429")) throw error;
    }
    if (failures >= retries) throw error;
    failures++;
  }
}

/** Starts at most `perSecond` tasks a second, `concurrency` at a time, and keeps their order. */
export async function paced<T, R>(
  items: T[],
  task: (item: T) => Promise<R>,
  { perSecond, concurrency }: { perSecond: number; concurrency: number },
  wait: Sleep = sleep,
): Promise<R[]> {
  const results: R[] = [];
  const gap = 1000 / perSecond;
  for (let i = 0; i < items.length; i += concurrency) {
    const batch = items.slice(i, i + concurrency);
    const started = Date.now();
    results.push(...(await Promise.all(batch.map(task))));
    const minDuration = batch.length * gap;
    const elapsed = Date.now() - started;
    if (i + concurrency < items.length && elapsed < minDuration) await wait(minDuration - elapsed);
  }
  return results;
}
