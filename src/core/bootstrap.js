// Boot-time preparation: make sure dependencies, directories, the database, and
// required content files all exist before we try to log in.

import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';

import { ROOT } from './config.js';
import { logger } from './logger.js';

const require = createRequire(import.meta.url);

const REQUIRED_DEPS = ['discord.js', '@google/genai', 'better-sqlite3'];

// Detect any missing dependency and run `npm install` once to recover. This makes a
// fresh checkout self-healing without the user having to remember the install step.
export function ensureDependencies() {
  const missing = REQUIRED_DEPS.filter((dep) => {
    try {
      require.resolve(dep);
      return false;
    } catch {
      return true;
    }
  });

  if (missing.length === 0) return;

  logger.warn(`Missing dependencies: ${missing.join(', ')}. Running "npm install"...`);
  try {
    execSync('npm install', { cwd: ROOT, stdio: 'inherit' });
  } catch (err) {
    logger.error('Automatic "npm install" failed. Please run it manually.', err.message);
    process.exit(1);
  }
  logger.info('Dependencies installed.');
}

// Create the runtime directories the bot writes into.
export function ensureDirectories(config) {
  for (const dir of [dirname(config.paths.db), config.paths.mediaDir]) {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
      logger.debug(`Created directory: ${dir}`);
    }
  }
}

// Verify content files. SYSTEM_INSTRUCTIONS is mandatory (the bot can't operate without its
// manual). A missing persona file is non-fatal: warn and let PersonalityService fall back to a
// generic persona, so deleting/renaming persona files never bricks the bot.
export function ensureContentFiles(config) {
  if (!existsSync(config.paths.systemInstructions)) {
    logger.error(`Missing required file: ${config.paths.systemInstructions}`);
    logger.error('This ships with the project; restore it or fix files.systemInstructions in config.json.');
    process.exit(1);
  }
  if (!existsSync(config.paths.basePersona)) {
    logger.warn(
      `Persona file not found: ${config.paths.basePersona}. Falling back to a generic persona — ` +
        'point files.basePersona at an existing file, or use !swap_persona.',
    );
  }
}

export default { ensureDependencies, ensureDirectories, ensureContentFiles };
