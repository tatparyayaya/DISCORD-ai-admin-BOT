/**
 * Sleeps for the specified duration in milliseconds.
 * @param {number} ms
 * @returns {Promise<void>}
 */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Determines if an error looks transient (rate limit, timeout, or 5xx).
 * @param {any} error
 * @returns {boolean}
 */
export function isTransientError(error) {
  if (!error) return false;

  const status = error.status ?? error.httpStatus ?? error.code;
  if ([429, 500, 502, 503, 504].includes(Number(status))) {
    return true;
  }

  const code = String(error.code || '').toUpperCase();
  if (
    ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'UND_ERR_SOCKET'].includes(
      code
    )
  ) {
    return true;
  }

  const message = String(error.message || '').toLowerCase();
  return (
    message.includes('rate limit') ||
    message.includes('resource exhausted') ||
    message.includes('temporarily unavailable') ||
    message.includes('timeout') ||
    message.includes('503') ||
    message.includes('429')
  );
}

/**
 * Executes an async operation with exponential backoff and jitter.
 * Never retries non-transient validation or permission errors.
 *
 * @template T
 * @param {() => Promise<T>} fn
 * @param {{
 *   maxRetries?: number,
 *   baseDelayMs?: number,
 *   maxDelayMs?: number,
 *   shouldRetry?: (err: any) => boolean,
 *   onRetry?: (err: any, attempt: number, delayMs: number) => void
 * }} [options]
 * @returns {Promise<T>}
 */
export async function withRetry(fn, options = {}) {
  const maxRetries = options.maxRetries ?? 2;
  const baseDelayMs = options.baseDelayMs ?? 800;
  const maxDelayMs = options.maxDelayMs ?? 8000;
  const shouldRetry = options.shouldRetry ?? isTransientError;

  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt >= maxRetries || !shouldRetry(error)) {
        throw error;
      }

      const retryAfterSec = Number(error?.retryAfter ?? error?.headers?.['retry-after']);
      const backoff = Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? retryAfterSec * 1000
        : Math.min(maxDelayMs, baseDelayMs * 2 ** attempt + Math.floor(Math.random() * 250));

      if (options.onRetry) {
        options.onRetry(error, attempt + 1, backoff);
      }
      await sleep(backoff);
    }
  }

  throw lastError;
}
