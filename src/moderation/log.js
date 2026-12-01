// Append-only audit log for moderation actions. Every executed action (and every confirmation
// decision) is written here AND to the normal logger, so there's a durable record of what the bot
// did on whose orders. Best-effort: a logging failure never blocks the action.

import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { logger } from '../core/logger.js';

let logPath = null;

export function initModerationLog(config) {
  const file = config.moderation?.logFile ?? 'data/moderation.log';
  logPath = resolve(config.paths.root, file);
}

// entry: { actor, action, detail, result }  (actor = "name (id)")
export function auditModeration(entry) {
  const line = `[${new Date().toISOString()}] ${entry.actor} :: ${entry.action} :: ${entry.detail ?? ''} :: ${entry.result ?? ''}`;
  logger.info(`MOD ${line}`);
  if (!logPath) return;
  try {
    appendFileSync(logPath, line + '\n', 'utf8');
  } catch (err) {
    logger.debug(`moderation audit write failed: ${err.message}`);
  }
}

export default { initModerationLog, auditModeration };
