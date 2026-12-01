// MoodService — one global mood at a time, loaded from moods.json.
// - The bot self-chooses its mood via the switch_mood tool (persisted in bot_state).
// - A mood can be forced + locked for a while (currently only by !divorce); while locked the
//   model's switch_mood calls are ignored. When the lock expires, the mood returns to the
//   default, not the previously self-chosen one.

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { botStateRepo } from '../db/repositories/botState.js';
import { logger } from '../core/logger.js';

const MOOD_KEY = 'current_mood';
const FORCED_KEY = 'forced_mood'; // JSON { mood, until } (epoch ms)

// Fallback when moods.json is missing/unreadable — the bot always has at least this.
const FALLBACK_MOODS = {
  neutral: {
    name: 'Neutral',
    emoji: '😐',
    default: true,
    prompt: "You're in a level, ordinary mood — no strong leanings right now.",
    description: 'Even-keeled. No strong preferences.',
  },
};

// "1h 5m" / "42m" / "<1m" from a duration in ms.
function formatDuration(ms) {
  const mins = Math.ceil(ms / 60_000);
  if (mins < 1) return '<1m';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
}

export class MoodService {
  constructor(config) {
    this.enabled = config.moods?.enabled !== false;
    this.moods = this.#load(config);
  }

  #load(config) {
    if (!this.enabled) return FALLBACK_MOODS;
    const file = resolve(config.paths.root, config.moods?.file ?? 'moods.json');
    if (!existsSync(file)) {
      logger.warn(`Moods file not found (${file}) — running with a single neutral mood.`);
      return FALLBACK_MOODS;
    }
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      const moods = {};
      for (const [id, m] of Object.entries(raw)) {
        if (id.startsWith('_')) continue; // _comment etc.
        if (!m || typeof m !== 'object' || !m.name || !m.prompt) continue;
        moods[id] = m;
      }
      if (!Object.keys(moods).length) return FALLBACK_MOODS;
      return moods;
    } catch (err) {
      logger.warn(`Could not load moods file: ${err.message} — running with a single neutral mood.`);
      return FALLBACK_MOODS;
    }
  }

  // [{ id, name, emoji, description, ... }] for the switch_mood tool declaration.
  list() {
    return Object.entries(this.moods).map(([id, m]) => ({ id, ...m }));
  }

  mood(id) {
    return this.moods[id] ?? null;
  }

  defaultMoodId() {
    const entry = Object.entries(this.moods).find(([, m]) => m.default);
    return entry ? entry[0] : Object.keys(this.moods)[0];
  }

  // The active forced-mood lock, or null if none / expired (expired locks are cleared lazily).
  #forced() {
    const raw = botStateRepo.get(FORCED_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.until > Date.now() && this.mood(parsed.mood)) return parsed;
    } catch { /* corrupt — treat as no lock */ }
    botStateRepo.set(FORCED_KEY, '');
    return null;
  }

  isLocked() {
    return Boolean(this.#forced());
  }

  lockRemaining() {
    const forced = this.#forced();
    return forced ? formatDuration(forced.until - Date.now()) : null;
  }

  currentMoodId() {
    const forced = this.#forced();
    if (forced) return forced.mood;
    const stored = botStateRepo.get(MOOD_KEY);
    return stored && this.mood(stored) ? stored : this.defaultMoodId();
  }

  currentMood() {
    return this.mood(this.currentMoodId());
  }

  currentPrompt() {
    if (!this.enabled) return null;
    return this.currentMood()?.prompt ?? null;
  }

  // From the switch_mood tool. Rejected while a forced mood is locked or for unknown moods.
  requestSwitch(moodId, reason) {
    if (!this.enabled) return { success: false, error: 'the mood system is off' };
    if (this.isLocked()) {
      return { success: false, error: 'your mood is locked right now — it has to wear off first' };
    }
    if (!this.mood(moodId)) {
      return { success: false, error: `unknown mood "${moodId}"` };
    }
    botStateRepo.set(MOOD_KEY, moodId);
    return { success: true, mood: this.mood(moodId).name, reason };
  }

  // Force + lock a mood for N minutes (used by !divorce), and reset the stored mood to default
  // so it returns there when the lock lifts.
  force(moodId, minutes) {
    if (!this.mood(moodId)) return false;
    botStateRepo.set(MOOD_KEY, this.defaultMoodId());
    botStateRepo.set(FORCED_KEY, JSON.stringify({ mood: moodId, until: Date.now() + Math.max(1, minutes) * 60_000 }));
    return true;
  }
}

export default MoodService;
