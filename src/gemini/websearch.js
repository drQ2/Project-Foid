// Live web search via Gemini's Google Search grounding. Exposed to the model as the `web_search`
// tool so ANY turn — DeepSeek or Gemini — can "go online": DeepSeek's API has no native browsing,
// but the tool's executor runs a grounded Gemini call using the Gemini key you already have, then
// hands the answer + source links back to whichever model asked. Gated by config.webSearch.enabled.

import { getGemini } from './client.js';
import { logger } from '../core/logger.js';
import { withRetry } from './retry.js';

// Rate guards (grounded searches cost real tokens): a per-user cooldown + a global sliding window.
const lastByUser = new Map(); // userId -> last search timestamp
const recentGlobal = []; // timestamps of recent searches (any user)

function rateLimited(config, userId) {
  const cooldownMs = (config.webSearch?.cooldownSeconds ?? 8) * 1000;
  const now = Date.now();
  if (userId && cooldownMs > 0) {
    const last = lastByUser.get(userId) ?? 0;
    if (now - last < cooldownMs) return `slow down — you can search again in ${Math.ceil((cooldownMs - (now - last)) / 1000)}s`;
  }
  const maxPerMin = config.webSearch?.maxPerMinute ?? 15;
  while (recentGlobal.length && recentGlobal[0] < now - 60_000) recentGlobal.shift();
  if (recentGlobal.length >= maxPerMin) return `web search is busy right now (${maxPerMin}/min limit) — try again shortly`;
  if (userId) lastByUser.set(userId, now);
  recentGlobal.push(now);
  return null;
}

export async function webSearch({ config, query, userId = null }) {
  const q = String(query ?? '').trim();
  if (!q) return { error: 'empty search query' };

  const limited = rateLimited(config, userId);
  if (limited) return { error: limited };

  const ai = getGemini();
  const model = config.webSearch?.model || config.gemini?.models?.chat;
  const maxResults = config.webSearch?.maxResults ?? 5;
  const today = new Date().toISOString().slice(0, 10);

  try {
    const response = await withRetry(
      () =>
        ai.models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text:
                    `Search the web and answer concisely and factually. Today's date is ${today}. ` +
                    `Include concrete details (names, numbers, dates) where relevant.\n\nQuery: ${q}`,
                },
              ],
            },
          ],
          // The Google Search grounding tool. Must be the only tool on the call (no function decls).
          config: { tools: [{ googleSearch: {} }], temperature: 0.3 },
        }),
      { retries: config.gemini?.retries ?? 2, label: 'web-search' },
    );

    let answer = '';
    try {
      answer = response.text ?? '';
    } catch {
      answer = '';
    }

    const meta = response.candidates?.[0]?.groundingMetadata ?? {};
    const sources = (meta.groundingChunks ?? [])
      .map((c) => c.web)
      .filter((w) => w?.uri)
      .map((w) => ({ title: w.title ?? w.domain ?? w.uri, url: w.uri }))
      .slice(0, maxResults);

    logger.debug(`[web_search] "${q}" → ${answer.length} chars, ${sources.length} source(s)`);

    if (!answer && !sources.length) return { error: 'no results found for that query' };
    return {
      success: true,
      answer: answer.slice(0, 4000),
      sources,
      searchedFor: meta.webSearchQueries ?? [],
    };
  } catch (err) {
    logger.warn(`web_search failed: ${err.message}`);
    return { error: `web search failed: ${err.message}` };
  }
}

export default webSearch;
