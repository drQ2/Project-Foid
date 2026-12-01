// blocked_users table: users the bot ignores entirely. Set either manually (!block) or by the bot itself (block_user tool).

import { getDb } from '../database.js';

export const blockedRepo = {
  block(userId, reason, by) {
    getDb()
      .prepare(
        `INSERT INTO blocked_users (user_id, reason, blocked_by, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET reason = excluded.reason, blocked_by = excluded.blocked_by, created_at = excluded.created_at`,
      )
      .run(userId, reason ?? null, by ?? null, Date.now());
  },

  unblock(userId) {
    return getDb().prepare('DELETE FROM blocked_users WHERE user_id = ?').run(userId).changes;
  },

  get(userId) {
    return getDb().prepare('SELECT * FROM blocked_users WHERE user_id = ?').get(userId);
  },
};

export default blockedRepo;
