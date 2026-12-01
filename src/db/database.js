// Single better-sqlite3 connection, opened once and shared. Heard it's good for local single-process bots.

import Database from 'better-sqlite3';

import { logger } from '../core/logger.js';
import { runMigrations } from './migrations.js';

let db = null;

export function initDatabase(config) {
  if (db) return db;
  db = new Database(config.paths.db);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  runMigrations(db);
  logger.info(`Database ready at ${config.paths.db}`);
  return db;
}

export function getDb() {
  if (!db) throw new Error('Database not initialized. Call initDatabase(config) first.');
  return db;
}

export default { initDatabase, getDb };
