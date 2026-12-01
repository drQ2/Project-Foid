// marriages — users "married" to the bot (multiple allowed by design). Affection is frozen at max for these users.

import { getDb } from '../database.js';

export const marriagesRepo = {
  isMarried(userId) {
    return Boolean(getDb().prepare('SELECT 1 FROM marriages WHERE user_id = ?').get(userId));
  },

  marry(userId) {
    getDb()
      .prepare('INSERT OR IGNORE INTO marriages (user_id, married_at) VALUES (?, ?)')
      .run(userId, Date.now());
  },

  divorce(userId) {
    return getDb().prepare('DELETE FROM marriages WHERE user_id = ?').run(userId).changes;
  },

  count() {
    return getDb().prepare('SELECT COUNT(*) AS n FROM marriages').get().n;
  },
};

export default marriagesRepo;
