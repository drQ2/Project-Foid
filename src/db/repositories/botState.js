// bot_state — small key/value store for the bot's world state (e.g. current self-chosen mood).

import { getDb } from '../database.js';

export const botStateRepo = {
  get(key) {
    const row = getDb().prepare('SELECT value FROM bot_state WHERE key = ?').get(key);
    return row ? row.value : null;
  },

  set(key, value) {
    getDb()
      .prepare(
        `INSERT INTO bot_state (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  },
};

export default botStateRepo;
