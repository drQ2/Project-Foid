// Idempotent schema creation. Safe to run on every boot.

import { logger } from '../core/logger.js';

export function runMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      user_id               TEXT PRIMARY KEY,
      affection             INTEGER NOT NULL,
      interaction_count     INTEGER NOT NULL DEFAULT 0,
      first_impression_done INTEGER NOT NULL DEFAULT 0,
      created_at            INTEGER NOT NULL,
      last_seen             INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS affection_log (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    TEXT NOT NULL,
      delta      INTEGER NOT NULL,
      reason     TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_affection_log_user ON affection_log (user_id);

    CREATE TABLE IF NOT EXISTS memory (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id TEXT NOT NULL,
      user_id    TEXT,
      role       TEXT NOT NULL,            -- 'user' | 'model'
      content    TEXT NOT NULL,
      persona    TEXT,                     -- which persona produced this exchange
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_memory_channel ON memory (channel_id, id);
    CREATE INDEX IF NOT EXISTS idx_memory_user ON memory (user_id, id);

    CREATE TABLE IF NOT EXISTS saved_media (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      type       TEXT,                     -- gif | meme | image | sticker | ...
      url        TEXT,
      local_path TEXT,
      tags       TEXT,                     -- comma-separated, lowercased
      note       TEXT,
      uses       INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS blocked_users (
      user_id    TEXT PRIMARY KEY,
      reason     TEXT,
      blocked_by TEXT,                     -- 'bot' or an admin user id
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_artifacts (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    TEXT NOT NULL,
      content    TEXT NOT NULL,
      category   TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_user_artifacts_user ON user_artifacts (user_id, id);

    -- Small key/value store for the bot's world state (e.g. current self-chosen mood).
    CREATE TABLE IF NOT EXISTS bot_state (
      key   TEXT PRIMARY KEY,
      value TEXT
    );

    -- Users "married" to the bot (multiple allowed by design). Freezes affection at max.
    CREATE TABLE IF NOT EXISTS marriages (
      user_id    TEXT PRIMARY KEY,
      married_at INTEGER NOT NULL
    );

    -- Scheduled messages: queued text/embed/media to fire at a future time (the schedule_message tool).
    CREATE TABLE IF NOT EXISTS scheduled_messages (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      kind        TEXT NOT NULL,                    -- 'channel' | 'dm'
      target_id   TEXT NOT NULL,                    -- channel id or user id
      target_name TEXT,                             -- for display
      guild_id    TEXT,
      payload     TEXT NOT NULL,                    -- JSON { content, embed, mediaUrls, allowMentions }
      run_at      INTEGER NOT NULL,                 -- epoch ms when it should send
      created_by  TEXT,                             -- admin user id who scheduled it
      created_at  INTEGER NOT NULL,
      status      TEXT NOT NULL DEFAULT 'pending',  -- pending | sent | failed | cancelled
      result      TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sched_status_runat ON scheduled_messages (status, run_at);
  `);


  
  // DEEPSEEK WROTE EVERYTHING BELOW.
  
  // Persona-scoped memory: older DBs created the memory table without a `persona` column.
  // Add it if missing, then drop any legacy unscoped (NULL) rows — they predate this feature
  // and can't be attributed to a persona, so they'd otherwise leak the old voice forever.
  ensureColumn(db, 'memory', 'persona', 'TEXT');
  const orphaned = db.prepare('DELETE FROM memory WHERE persona IS NULL').run();
  if (orphaned.changes > 0) {
    logger.info(`Cleared ${orphaned.changes} legacy memory row(s) with no persona tag.`);
  }

  logger.debug('Migrations applied (idempotent).');
}

// Adds a column to a table only if it doesn't already exist (ALTER TABLE ADD COLUMN errors
// if the column is present, so guard with PRAGMA table_info).
function ensureColumn(db, table, column, type) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

export default runMigrations;
