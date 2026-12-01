// user_artifacts table: durable notes the bot chooses to remember about a user ("artifacts"). Append-only, bounded per user by the service.

import { getDb } from '../database.js';

export const artifactsRepo = {
  add(userId, content, category) {
    const info = getDb()
      .prepare('INSERT INTO user_artifacts (user_id, content, category, created_at) VALUES (?, ?, ?, ?)')
      .run(userId, content, category ?? null, Date.now());
    return getDb().prepare('SELECT * FROM user_artifacts WHERE id = ?').get(info.lastInsertRowid);
  },

  forUser(userId) {
    return getDb()
      .prepare('SELECT * FROM user_artifacts WHERE user_id = ? ORDER BY id ASC')
      .all(userId);
  },

  count(userId) {
    return getDb().prepare('SELECT COUNT(*) AS n FROM user_artifacts WHERE user_id = ?').get(userId).n;
  },

  countAll() {
    return getDb().prepare('SELECT COUNT(*) AS n FROM user_artifacts').get().n;
  },

  oldestForUser(userId) {
    return getDb()
      .prepare('SELECT * FROM user_artifacts WHERE user_id = ? ORDER BY id ASC LIMIT 1')
      .get(userId);
  },

  remove(id) {
    getDb().prepare('DELETE FROM user_artifacts WHERE id = ?').run(id);
  },

  clearForUser(userId) {
    return getDb().prepare('DELETE FROM user_artifacts WHERE user_id = ?').run(userId).changes;
  },
};

export default artifactsRepo;
