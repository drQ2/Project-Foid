// memory table. Stores both the user message and the bot's reply as separate rows (role: 'user' | 'model').

import { getDb } from '../database.js';

export const memoryRepo = {
  add({ channelId, userId, role, content, persona }) {
    getDb()
      .prepare('INSERT INTO memory (channel_id, user_id, role, content, persona, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(channelId, userId ?? null, role, content, persona ?? null, Date.now());
  },

  // Most recent N rows for the ACTIVE PERSONA (all channels, all users mixed together), returned in chronological order ready to feed into contents. 
  // Scoping by persona keeps a swapped-in character from inheriting the previous one's voice.
  recent(limit, persona) {
    const rows = getDb()
      .prepare('SELECT * FROM memory WHERE persona = ? ORDER BY id DESC LIMIT ?')
      .all(persona, limit);
    return rows.reverse();
  },

  // Delete all remembered exchanges for a persona. Returns how many rows were removed.
  // I feel like im doing something wrong here but who cares lmaooooo
  clearForPersona(persona) {
    return getDb().prepare('DELETE FROM memory WHERE persona = ?').run(persona).changes;
  },

  // Delete every remembered row tied to a specific user (across personas). Used by memory_wipe.
  clearForUser(userId) {
    return getDb().prepare('DELETE FROM memory WHERE user_id = ?').run(userId).changes;
  },

  // Most recent things a specific user has said (their own message rows), chronological.
  // Used to give the profile blurb some material to work from.
  recentForUser(userId, limit) {
    const rows = getDb()
      .prepare("SELECT * FROM memory WHERE user_id = ? AND role = 'user' ORDER BY id DESC LIMIT ?")
      .all(userId, limit);
    return rows.reverse();
  },

  // Keep each persona's memory bounded: within a persona, delete everything older than the
  // newest `keep` rows. Per-persona so one character's chatter can't evict another's.
  prune(persona, keep) {
    getDb()
      .prepare(
        `DELETE FROM memory
           WHERE persona = ?
             AND id NOT IN (
               SELECT id FROM memory WHERE persona = ? ORDER BY id DESC LIMIT ?
             )`,
      )
      .run(persona, persona, keep);
  },
};

export default memoryRepo;
