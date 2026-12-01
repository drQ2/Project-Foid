// scheduled_messages — queued messages (text/embed/media) to send at a future time. 
// Written by the schedule_message tool, polled + sent by the scheduler service (src/scheduler).
// by far this is THE most unused feature of the bot and im planning to remove it after the implementation of "skills"

import { getDb } from '../database.js';

export const scheduledMessagesRepo = {
  // entry: { kind, targetId, targetName, guildId, payload (object), runAt, createdBy }
  add(entry) {
    const info = getDb()
      .prepare(
        `INSERT INTO scheduled_messages (kind, target_id, target_name, guild_id, payload, run_at, created_by, created_at, status)
         VALUES (@kind, @targetId, @targetName, @guildId, @payload, @runAt, @createdBy, @createdAt, 'pending')`,
      )
      .run({
        kind: entry.kind,
        targetId: entry.targetId,
        targetName: entry.targetName ?? null,
        guildId: entry.guildId ?? null,
        payload: JSON.stringify(entry.payload ?? {}),
        runAt: entry.runAt,
        createdBy: entry.createdBy ?? null,
        createdAt: Date.now(),
      });
    return Number(info.lastInsertRowid);
  },

  // Due pending messages (run_at reached), oldest first.
  due(now, limit = 20) {
    return getDb()
      .prepare(`SELECT * FROM scheduled_messages WHERE status = 'pending' AND run_at <= ? ORDER BY run_at ASC LIMIT ?`)
      .all(now, limit);
  },

  // All still-pending messages, soonest first (for list_scheduled_messages).
  pending(limit = 50) {
    return getDb()
      .prepare(`SELECT * FROM scheduled_messages WHERE status = 'pending' ORDER BY run_at ASC LIMIT ?`)
      .all(limit);
  },

  setStatus(id, status, result = null) {
    getDb().prepare('UPDATE scheduled_messages SET status = ?, result = ? WHERE id = ?').run(status, result, id);
  },

  // Cancel a pending message; returns the number of rows changed (0 if it didn't exist / already ran).
  cancel(id) {
    return getDb()
      .prepare(`UPDATE scheduled_messages SET status = 'cancelled' WHERE id = ? AND status = 'pending'`)
      .run(id).changes;
  },
};

export default scheduledMessagesRepo;
