// What a skill actually gets handed at runtime: the shared bot context plus the two things skills
// kept reaching for and not finding — persistent state (`ctx.store`) and the AI models (`ctx.ai`).
//
// On API keys: skills never receive one. `ctx.ai` calls the SAME provider router the chat pipeline
// uses (DeepSeek for text when enabled, Gemini otherwise, Gemini for images/vision/search), so the
// key stays in the bot process and a skill can't log, post, or leak what it never holds. It also
// means skills inherit retries, safety settings and rate limits for free instead of hand-rolling
// fetch() against an endpoint.

import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { generate } from '../gemini/generate.js';
import { generateImage } from '../gemini/image.js';
import { describeImage } from '../gemini/vision.js';
import { webSearch } from '../gemini/websearch.js';
import { logger } from '../core/logger.js';

// ponytail: whole-file read+write per operation. Fine for counters/small maps (these files are
// KBs); switch to the sqlite db if a skill ever needs real volume.
const MAX_BYTES = 1_048_576; // 1 MB per skill — a runaway loop shouldn't fill the disk

// Per-skill JSON key/value store. Namespaced by skill name, so one skill can neither read nor
// clobber another's state. Survives restarts; the file is plain JSON you can edit or delete.
export class SkillStore {
  constructor(dir, name) {
    this.dir = dir;
    this.file = join(dir, `${name}.json`);
    this.name = name;
  }

  #read() {
    try {
      return existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : {};
    } catch (err) {
      logger.warn(`Skill "${this.name}" store is corrupt (${err.message}) — starting empty.`);
      return {};
    }
  }

  #write(data) {
    const json = JSON.stringify(data, null, 2);
    if (json.length > MAX_BYTES) {
      throw new Error(`skill store limit reached (${MAX_BYTES} bytes) — store less, or summarize it`);
    }
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.file, json, 'utf8');
  }

  get(key, fallback = null) {
    const v = this.#read()[key];
    return v === undefined ? fallback : v;
  }

  set(key, value) {
    const data = this.#read();
    data[key] = value;
    this.#write(data);
    return value;
  }

  // Read-modify-write in one call — the shape counters actually need:
  //   ctx.store.update('counts', (c = {}) => ({ ...c, [id]: (c[id] ?? 0) + 1 }))
  update(key, fn, fallback = null) {
    return this.set(key, fn(this.get(key, fallback)));
  }

  delete(key) {
    const data = this.#read();
    if (!(key in data)) return false;
    delete data[key];
    this.#write(data);
    return true;
  }

  all() {
    return this.#read();
  }

  clear() {
    rmSync(this.file, { force: true });
  }
}

// The model helpers. Every call routes through the bot's existing provider layer — no keys, no
// endpoints, no fetch boilerplate in skill code.
export function createSkillAi(config) {
  return {
    // One-shot text generation. Returns a string ('' on failure — skills shouldn't have to try/catch
    // a chat call to stay alive).
    async chat(prompt, { system = null, maxOutputTokens = 500, temperature } = {}) {
      try {
        const generation = { maxOutputTokens, thinking: false, thinkingBudget: 0 };
        if (temperature != null) generation.temperature = temperature;
        const { text } = await generate({
          config,
          systemInstruction: system ?? 'You are a helpful assistant embedded in a Discord bot skill. Answer concisely.',
          contents: [{ role: 'user', parts: [{ text: String(prompt ?? '') }] }],
          tools: [],
          generation,
        });
        return (text ?? '').trim();
      } catch (err) {
        logger.warn(`skill ai.chat failed: ${err.message}`);
        return '';
      }
    },

    // Generate an image. Returns { buffer, mimeType } or { error } — attach it with
    // new AttachmentBuilder(result.buffer, { name: 'out.png' }).
    async image(prompt, { aspectRatio } = {}) {
      return generateImage({ config, prompt, aspectRatio, images: [] });
    },

    // Describe an image the skill has bytes for: ai.describe({ inlineData: { mimeType, data } }),
    // or pass a URL string and it's fetched first.
    async describe(image) {
      let part = image;
      if (typeof image === 'string') {
        const res = await fetch(image);
        if (!res.ok) return `(couldn't fetch that image: HTTP ${res.status})`;
        const buf = Buffer.from(await res.arrayBuffer());
        const mimeType = res.headers.get('content-type')?.split(';')[0] || 'image/png';
        part = { inlineData: { mimeType, data: buf.toString('base64') } };
      }
      return describeImage({ config, image: part });
    },

    // Live web search (Gemini grounding). Returns { success, answer, sources } or { error }.
    async search(query) {
      return webSearch({ config, query, userId: null });
    },
  };
}

// Build the ctx one skill sees. Everything shared (client/config/services/logger) is passed
// through; `store` is per-skill, `ai` and `skills` are stateless views.
export function createSkillContext({ base, dataDir, name, ai, skills }) {
  return { ...base, store: new SkillStore(dataDir, name), ai, skills };
}

export default { SkillStore, createSkillAi, createSkillContext };
