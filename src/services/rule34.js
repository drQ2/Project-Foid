// Rule34 (rule34.xxx) search client for the !r34 command. Everything tunable lives under the
// `rule34` block in config.json — endpoint, credentials, result count, sorting, rating and score
// filters, and the tag blacklist.
//
// Blacklisting is applied TWICE on purpose: as negative tags in the query (cheap, server-side) and
// again on every returned post's own tag list (authoritative — posts are frequently mis-tagged, and
// the query-side negative list is capped by what the API accepts). A post only ships if it clears
// both. The shipped default blacklist blocks the illegal/underage categories; it's config-editable
// but the post-filter always runs, so an empty query-side list can't quietly disable it.

import { logger } from '../core/logger.js';

const POST_URL = (id) => `https://rule34.xxx/index.php?page=post&s=view&id=${id}`;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v)(\?|$)/i;
// rule34 returns ratings either as full words ("explicit") or single letters ("e") depending on
// the endpoint version — normalize both onto the full word.
const RATING_WORD = { e: 'explicit', q: 'questionable', s: 'safe', g: 'general' };

// Rate guards, mirroring the web_search pattern: a per-user cooldown + a global sliding window.
const lastByUser = new Map();
const recentGlobal = [];

function rateLimited(cfg, userId) {
  const cooldownMs = (cfg.cooldownSeconds ?? 5) * 1000;
  const now = Date.now();
  if (userId && cooldownMs > 0) {
    const last = lastByUser.get(userId) ?? 0;
    if (now - last < cooldownMs) {
      return `slow down — you can search again in ${Math.ceil((cooldownMs - (now - last)) / 1000)}s`;
    }
  }
  const maxPerMin = cfg.maxPerMinute ?? 20;
  while (recentGlobal.length && recentGlobal[0] < now - 60_000) recentGlobal.shift();
  if (recentGlobal.length >= maxPerMin) {
    return `too many searches right now (${maxPerMin}/min limit) — try again shortly`;
  }
  if (userId) lastByUser.set(userId, now);
  recentGlobal.push(now);
  return null;
}

// Normalize a tag for comparison: lowercase, underscores, no leading '-'.
export function normalizeTag(tag) {
  return String(tag ?? '').trim().toLowerCase().replace(/^-/, '').replace(/\s+/g, '_');
}

// A blacklist entry matches a tag exactly, or as a prefix when written with a trailing '*'
// (e.g. "young_*" blocks young_girl / young_boy).
function matchesEntry(entry, tag) {
  const e = normalizeTag(entry);
  if (!e) return false;
  return e.endsWith('*') ? tag.startsWith(e.slice(0, -1)) : tag === e;
}

// Returns the blacklisted tag a post trips on, or null when it's clean.
export function blacklistHit(postTags, blacklist) {
  for (const tag of postTags) {
    for (const entry of blacklist) {
      if (matchesEntry(entry, tag)) return tag;
    }
  }
  return null;
}

// Split the raw tag string a user typed into normalized positive/negative tags.
export function parseUserTags(input) {
  const positive = [];
  const negative = [];
  for (const raw of String(input ?? '').trim().split(/\s+/)) {
    if (!raw) continue;
    const tag = normalizeTag(raw);
    if (!tag) continue;
    (raw.startsWith('-') ? negative : positive).push(tag);
  }
  return { positive, negative };
}

function ratingOf(post) {
  const r = String(post.rating ?? '').toLowerCase();
  return RATING_WORD[r] ?? r;
}

// Build the API URL for one search.
function buildUrl(cfg, tags) {
  const params = new URLSearchParams({
    page: 'dapi',
    s: 'post',
    q: 'index',
    json: '1',
    limit: String(Math.min(Math.max(cfg.searchLimit ?? 100, 1), 1000)),
    tags: tags.join(' '),
  });
  // rule34.xxx now issues per-account API credentials; both are required together when set.
  if (cfg.apiKey && cfg.userId) {
    params.set('api_key', cfg.apiKey);
    params.set('user_id', String(cfg.userId));
  }
  return `${cfg.baseUrl ?? 'https://api.rule34.xxx/index.php'}?${params}`;
}

// Assemble the full tag query: the user's tags + configured extras + sort + the query-side slice
// of the blacklist (capped, since the API rejects overly long tag lists).
function buildTagQuery(cfg, userTags) {
  const blacklist = (cfg.blacklistTags ?? []).map(normalizeTag).filter(Boolean);
  const tags = [...userTags.positive];

  for (const t of cfg.extraTags ?? []) {
    const norm = String(t ?? '').trim();
    if (norm) tags.push(norm);
  }
  for (const t of userTags.negative) tags.push(`-${t}`);

  // Wildcard entries can't be expressed as query tags — those are caught by the post-filter only.
  const queryable = blacklist.filter((t) => !t.includes('*'));
  const cap = cfg.maxQueryBlacklist ?? 8;
  for (const t of queryable.slice(0, cap)) tags.push(`-${t}`);

  const sort = String(cfg.sort ?? '').toLowerCase();
  if (sort === 'random') tags.push('sort:random');
  else if (sort === 'score') tags.push('sort:score:desc');
  else if (sort === 'id') tags.push('sort:id:desc');

  return tags;
}

// Fetch + filter. Returns { ok: true, posts, stats } or { ok: false, error }.
export async function searchRule34({ config, tags, count = null, userId = null }) {
  const cfg = config.rule34 ?? {};
  if (!cfg.enabled) return { ok: false, error: 'the r34 command is disabled.' };

  const userTags = parseUserTags(tags);
  if (!userTags.positive.length && !userTags.negative.length && !(cfg.allowEmptyTags ?? false)) {
    return { ok: false, error: 'give me at least one tag to search for.' };
  }

  const blacklist = (cfg.blacklistTags ?? []).map(normalizeTag).filter(Boolean);
  // Refuse outright if the user ASKED for something blacklisted — don't silently return junk.
  const askedFor = blacklistHit([...userTags.positive], blacklist);
  if (askedFor) return { ok: false, error: `\`${askedFor}\` is on the blacklist — not searching for that.` };

  const limited = rateLimited(cfg, userId);
  if (limited) return { ok: false, error: limited };

  const wanted = Math.min(
    Math.max(count ?? cfg.resultsPerSearch ?? 1, 1),
    cfg.maxResultsPerSearch ?? 5,
  );
  const url = buildUrl(cfg, buildTagQuery(cfg, userTags));

  let data;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': cfg.userAgent ?? 'Foid-Chan-Discord-Bot/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(cfg.timeoutMs ?? 10_000),
    });
    if (!res.ok) return { ok: false, error: `rule34 returned HTTP ${res.status}.` };
    const body = (await res.text()).trim();
    // An empty body (not "[]") is how the API reports "no matches" on some queries.
    if (!body) return { ok: false, error: 'no results for those tags.' };
    data = JSON.parse(body);
  } catch (err) {
    const msg = err.name === 'TimeoutError' ? 'rule34 took too long to respond.' : `rule34 request failed: ${err.message}`;
    logger.warn(`[r34] ${msg}`);
    return { ok: false, error: msg };
  }

  // The API answers errors with HTTP 200 and a bare JSON *string* (e.g. "Missing authentication.
  // Go to api.rule34.xxx for more information") — surface that instead of the misleading
  // "no results", since as of 2025 rule34.xxx requires account credentials for API access.
  if (typeof data === 'string' || typeof data?.message === 'string') {
    const apiMsg = typeof data === 'string' ? data : data.message;
    logger.warn(`[r34] API error: ${apiMsg}`);
    return {
      ok: false,
      error: /auth/i.test(apiMsg)
        ? 'rule34 needs API credentials — set `rule34.apiKey` and `rule34.userId` in config.json (get them from your rule34.xxx account: Account → Options → API Access Credentials).'
        : `rule34 said: ${apiMsg}`,
    };
  }

  const raw = Array.isArray(data) ? data : Array.isArray(data?.post) ? data.post : [];
  if (!raw.length) return { ok: false, error: 'no results for those tags.' };

  const allowedRatings = (cfg.ratings ?? ['explicit', 'questionable', 'safe']).map((r) => String(r).toLowerCase());
  const minScore = cfg.minScore ?? 0;
  const allowVideo = cfg.allowVideo !== false;
  const stats = { fetched: raw.length, blacklisted: 0, rating: 0, score: 0, video: 0 };

  const posts = [];
  for (const p of raw) {
    const fileUrl = p.file_url ?? p.sample_url ?? p.preview_url;
    if (!fileUrl) continue;
    const postTags = String(p.tags ?? '').toLowerCase().split(/\s+/).filter(Boolean);

    // Authoritative blacklist pass — runs on the FULL list, wildcards included, regardless of
    // what made it into the query.
    const hit = blacklistHit(postTags, blacklist);
    if (hit) { stats.blacklisted += 1; continue; }

    const rating = ratingOf(p);
    if (allowedRatings.length && !allowedRatings.includes(rating)) { stats.rating += 1; continue; }
    if (Number(p.score ?? 0) < minScore) { stats.score += 1; continue; }

    const isVideo = VIDEO_EXT.test(fileUrl);
    if (isVideo && !allowVideo) { stats.video += 1; continue; }

    posts.push({
      id: p.id,
      fileUrl,
      pageUrl: POST_URL(p.id),
      tags: postTags,
      score: Number(p.score ?? 0),
      rating,
      isVideo,
      width: p.width,
      height: p.height,
    });
  }

  if (!posts.length) {
    const reasons = [];
    if (stats.blacklisted) reasons.push(`${stats.blacklisted} blacklisted`);
    if (stats.rating) reasons.push(`${stats.rating} wrong rating`);
    if (stats.score) reasons.push(`${stats.score} below min score`);
    if (stats.video) reasons.push(`${stats.video} video`);
    return {
      ok: false,
      error: reasons.length
        ? `all ${stats.fetched} results were filtered out (${reasons.join(', ')}).`
        : 'no usable results for those tags.',
    };
  }

  // Pick from the filtered set. `random` shuffles; otherwise keep the API's own ordering.
  const pool = cfg.random === false ? posts : posts.slice().sort(() => Math.random() - 0.5);
  logger.debug(`[r34] "${userTags.positive.join(' ')}" → ${stats.fetched} fetched, ${posts.length} passed filters, sending ${Math.min(wanted, pool.length)}`);
  return { ok: true, posts: pool.slice(0, wanted), stats };
}

export default searchRule34;
