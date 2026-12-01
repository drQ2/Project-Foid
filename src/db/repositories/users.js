// users table access. Services call these; no raw SQL leaks into the services layer.

import { getDb } from '../database.js';

const now = () => Date.now();

export const usersRepo = {
  get(userId) {
    return getDb().prepare('SELECT * FROM users WHERE user_id = ?').get(userId);
  },

  count() {
    return getDb().prepare('SELECT COUNT(*) AS n FROM users').get().n;
  },

  totalInteractions() {
    return getDb().prepare('SELECT IFNULL(SUM(interaction_count), 0) AS n FROM users').get().n;
  },

  // Users ranked for the leaderboard: most interactions first, affection as the tiebreaker.
  leaderboard(limit = 100) {
    return getDb()
      .prepare(
        `SELECT user_id, affection, interaction_count
           FROM users
          ORDER BY interaction_count DESC, affection DESC
          LIMIT ?`,
      )
      .all(limit);
  },

  // Insert a brand-new user row at the given starting affection. interaction_count
  // starts at 0 and is bumped separately as messages arrive.
  create(userId, affection) {
    const ts = now();
    getDb()
      .prepare(
        `INSERT INTO users (user_id, affection, interaction_count, first_impression_done, created_at, last_seen)
         VALUES (?, ?, 0, 0, ?, ?)`,
      )
      .run(userId, affection, ts, ts);
    return this.get(userId);
  },

  // Fetch the user, creating them at defaultAffection if absent. Always touches last_seen.
  getOrCreate(userId, defaultAffection) {
    let row = this.get(userId);
    if (!row) row = this.create(userId, defaultAffection);
    return row;
  },

  setAffection(userId, affection) {
    getDb()
      .prepare('UPDATE users SET affection = ?, last_seen = ? WHERE user_id = ?')
      .run(affection, now(), userId);
  },

  incrementInteractions(userId) {
    getDb()
      .prepare('UPDATE users SET interaction_count = interaction_count + 1, last_seen = ? WHERE user_id = ?')
      .run(now(), userId);
  },

  markFirstImpressionDone(userId) {
    getDb()
      .prepare('UPDATE users SET first_impression_done = 1, last_seen = ? WHERE user_id = ?')
      .run(now(), userId);
  },
};

export default usersRepo;
