// Short-lived, per-channel buffer of recently-shared images (the actual inline-data parts).
// Lets the bot still "see" an image on follow-up turns — e.g. "who is this?" then "why does he
// look like that?" — by re-attaching the real bytes (no hallucinated text descriptions).
// Purely in-memory and bounded by count + TTL, so it can't grow without limit.

export class MediaContextService {
  constructor(config) {
    this.cfg = config.vision?.recentMedia ?? { enabled: false };
    this.buffers = new Map(); // channelId -> [{ part, ts }]
  }

  // Parts shared in this channel recently (within TTL), oldest first. Excludes whatever was
  // pushed this same turn since recent() is read before push().
  recent(channelId) {
    if (!this.cfg.enabled) return [];
    const ttl = (this.cfg.ttlSeconds ?? 600) * 1000;
    const now = Date.now();
    const items = (this.buffers.get(channelId) ?? []).filter((i) => now - i.ts <= ttl);
    this.buffers.set(channelId, items);
    return items.map((i) => i.part);
  }

  // Drop all buffered media across every channel (used by !forget / persona swap).
  clearAll() {
    this.buffers.clear();
  }

  // Remember this turn's shared media for upcoming follow-ups. Keeps only the newest maxItems.
  push(channelId, parts) {
    if (!this.cfg.enabled || !parts?.length) return;
    const now = Date.now();
    const max = this.cfg.maxItems ?? 3;
    const items = (this.buffers.get(channelId) ?? []).concat(parts.map((p) => ({ part: p, ts: now })));
    this.buffers.set(channelId, items.slice(-max));
  }
}

export default MediaContextService;
