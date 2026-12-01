// affection_log table — an append-only history of every affection change, for debugging and auditing.

import { getDb } from '../database.js';

export const affectionLogRepo = {
  add(userId, delta, reason) {
    getDb()
      .prepare('INSERT INTO affection_log (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)')
      .run(userId, delta, reason ?? null, Date.now());
  },

  recent(userId, limit = 20) {
    return getDb()
      .prepare('SELECT * FROM affection_log WHERE user_id = ? ORDER BY id DESC LIMIT ?')
      .all(userId, limit);
  },
};

export default affectionLogRepo;
