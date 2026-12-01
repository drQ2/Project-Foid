// Retry helper for Gemini API calls. Network blips (ECONNRESET, timeouts, "fetch failed")
// and transient server errors (500/502/503, overloaded/UNAVAILABLE) shouldn't kill a whole
// turn — especially image edits, whose large payloads are more prone to connection resets.
// Non-transient errors (bad request, safety, auth) are re-thrown immediately.

import { logger } from '../core/logger.js';

const TRANSIENT = /ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|fetch failed|socket hang up|network|timeout|\b50[0-9]\b|\b429\b|rate limit|rate_limit|too many requests|overloaded|unavailable|try again/i;

function isTransient(err) {
  const msg = `${err?.message ?? ''} ${err?.cause?.message ?? ''} ${err?.cause?.code ?? ''} ${err?.status ?? ''}`;
  return TRANSIENT.test(msg);
}

export async function withRetry(fn, { retries = 2, baseDelayMs = 600, label = 'gemini' } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt === retries || !isTransient(err)) throw err;
      const delay = baseDelayMs * 2 ** attempt;
      logger.warn(`${label} call failed (${err?.message ?? err}); retrying ${attempt + 1}/${retries} in ${delay}ms`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

export default withRetry;
