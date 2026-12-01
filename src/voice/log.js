// Voice activity log — the voice conversation isn't mirrored to any text channel, so everything
// the bot hears and says is appended to a file for you to review.

import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

import { logger } from '../core/logger.js';

let logPath = null;

export function initVoiceLog(path) {
  logPath = path;
}

export async function voiceLog(event, fields = {}) {
  if (!logPath) return;
  const line = `${new Date().toISOString()} [${event}] ${JSON.stringify(fields)}\n`;
  try {
    await mkdir(dirname(logPath), { recursive: true });
    await appendFile(logPath, line);
  } catch (err) {
    logger.debug(`voiceLog write failed: ${err.message}`);
  }
}

export default voiceLog;
