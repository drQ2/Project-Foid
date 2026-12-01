// Load&validate config.json. Any missing/invalid required key print message naming the exact key path and exit. 
// mama says no magic numbers live in code because magic is haram
// every tunable is read from here.

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, basename, extname } from 'node:path';

import { withDefaults } from './defaults.js';

const LOG_LEVELS = new Set(['error', 'warn', 'info', 'debug', 'trace']);

const __dirname = dirname(fileURLToPath(import.meta.url));
// Project root is two levels up from src/core/.
export const ROOT = resolve(__dirname, '..', '..');

const CONFIG_PATH = join(ROOT, 'config.json');
const EXAMPLE_PATH = join(ROOT, 'config.example.json');

// Required keys expressed as dotted paths. Presence + non-placeholder is enforced.
// Placeholder values (the YOUR_* strings shipped in config.example.json) count as missing.
const REQUIRED = [
  'discord.token',
  'discord.clientId',
  'discord.guildId',
  'discord.prefix',
  'gemini.apiKey',
  'gemini.models.chat',
  'gemini.models.image',
];

const PLACEHOLDERS = new Set([
  'YOUR_BOT_TOKEN',
  'YOUR_APP_ID',
  'THE_ONE_SERVER_ID',
  'YOUR_GEMINI_API_KEY',
  'YOUR_DEEPSEEK_API_KEY',
]);

function getPath(obj, path) {
  return path.split('.').reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);
}

function fail(msg) {
  // Deliberately not using the logger here: config may have failed before logging is configured, and we want this to be unmissable.
  console.error('\n\x1b[31m✖ Configuration error\x1b[0m');
  console.error(`  ${msg}`);
  console.error(`  Fix it in: ${CONFIG_PATH}`);
  console.error('  See config.example.json and README.md for what each key means.\n');
  process.exit(1);
}

export function loadConfig() {
  if (!existsSync(CONFIG_PATH)) {
    fail(
      existsSync(EXAMPLE_PATH)
        ? 'config.json not found. Copy config.example.json to config.json and fill it in.'
        : 'config.json not found.',
    );
  }

  let raw;
  try {
    raw = readFileSync(CONFIG_PATH, 'utf8');
  } catch (err) {
    fail(`Could not read config.json: ${err.message}`);
  }

  let cfg;
  try {
    cfg = JSON.parse(raw);
  } catch (err) {
    fail(`config.json is not valid JSON: ${err.message}`);
  }

  for (const path of REQUIRED) {
    const val = getPath(cfg, path);
    if (val === undefined || val === null || val === '') {
      fail(`Missing required key: "${path}".`);
    }
    if (typeof val === 'string' && PLACEHOLDERS.has(val)) {
      fail(`Key "${path}" still holds the placeholder value "${val}". Replace it with a real value.`);
    }
  }

  // Fill in defaults for the newer optional subsystems from the single source of truth (config file always wins). 
  // After this, cfg.deepseek/moderation/scheduler/webSearch/moods/marriage/leaderboard/logging always exist.
  cfg = withDefaults(cfg);

  // Validate the log level (a typo here would otherwise silently keep the default and hide logs).
  if (!LOG_LEVELS.has(cfg.logging.level)) {
    fail(`Invalid logging.level "${cfg.logging.level}". Use one of: ${[...LOG_LEVELS].join(', ')}.`);
  }

  // DeepSeek "mode" is optional (the Gemini-only setup is the default). But if it is turned on, its key + chat model are required — fail loudly and specifically, the same way required keys do.
  if (cfg.deepseek?.enabled) {
    const key = cfg.deepseek.apiKey;
    if (key === undefined || key === null || key === '') {
      fail('deepseek.enabled is true but "deepseek.apiKey" is missing. Add your DeepSeek API key (from platform.deepseek.com).');
    }
    if (typeof key === 'string' && PLACEHOLDERS.has(key)) {
      fail(`Key "deepseek.apiKey" still holds the placeholder value "${key}". Replace it with a real DeepSeek API key.`);
    }
    if (!cfg.deepseek.models?.chat) {
      fail('deepseek.enabled is true but "deepseek.models.chat" is missing (e.g. "deepseek-v4-flash" or "deepseek-v4-pro").');
    }
  }

  // rule34: credentials are an all-or-nothing pair
  // ok so i found out that r34 is just gelburou but with blacklisted tags. you CAN'T return an empty blacklist table.
  if (cfg.rule34?.enabled) {
    const HOWTO =
      'Get it from rule34.xxx → Account → Options → "API Access Credentials", and put ONLY the key ' +
      'value in rule34.apiKey (not the whole "&api_key=...&user_id=..." string).';
    const disable = (why) => {
      console.warn(`\x1b[33m⚠ !r34 disabled — ${why}\x1b[0m`);
      cfg.rule34.enabled = false;
    };

    // rule34.xxx ("&api_key=abc&user_id=123")
    // bro GOON
    const rawKey = String(cfg.rule34.apiKey ?? '');
    if (rawKey.includes('api_key=')) {
      const parsed = new URLSearchParams(rawKey.replace(/^[?&]+/, ''));
      const key = (parsed.get('api_key') ?? '').trim();
      const uid = (parsed.get('user_id') ?? '').trim();
      cfg.rule34.apiKey = key;
      if (uid) cfg.rule34.userId = uid;
      if (!key) {
        disable(
          `rule34.apiKey holds the credential string from rule34.xxx but the api_key inside it is EMPTY ` +
            `("${rawKey}"), which means no API key has been generated on that account yet. ${HOWTO}`,
        );
      }
    }

    const { apiKey, userId } = cfg.rule34;
    if (cfg.rule34.enabled && typeof apiKey === 'string' && /[&=?\s]/.test(apiKey)) {
      disable(`rule34.apiKey looks like a URL or query string, not a key ("${apiKey.slice(0, 40)}"). ${HOWTO}`);
    } else if (cfg.rule34.enabled && Boolean(apiKey) !== Boolean(userId)) {
      disable('rule34.apiKey and rule34.userId must be set together — the API ignores one without the other.');
    } else if (cfg.rule34.enabled && !apiKey && !userId) {
      disable(
        'the rule34.xxx API rejects anonymous requests ("Missing authentication"), so credentials are ' +
          `required. ${HOWTO}`,
      );
    }

    if (cfg.rule34.enabled && (!Array.isArray(cfg.rule34.blacklistTags) || !cfg.rule34.blacklistTags.length)) {
      console.warn(
        '\x1b[33m⚠ rule34.blacklistTags is empty\x1b[0m — !r34 will return unfiltered results. ' +
          'See config.example.json for the recommended default list.',
      );
    }
  }

  // Resolve commonly-used file paths to absolute, relative to project root, so the rest of the code never has to think about cwd. Does code even think?
  // ^^ no, loser.
  // ^^^^ ok bro
  // ^^^^^^ you're talking to yourself
  // FUCK
  cfg.paths = {
    root: ROOT,
    db: resolve(ROOT, cfg.database?.path ?? 'data/bot.db'),
    mediaDir: resolve(ROOT, cfg.media?.saveDir ?? 'data/media'),
    systemInstructions: resolve(ROOT, cfg.files?.systemInstructions ?? 'SYSTEM_INSTRUCTIONS.txt'),
    basePersona: resolve(ROOT, cfg.files?.basePersona ?? 'personalities/808.txt'),
  };

  cfg.personaName = basename(cfg.paths.basePersona, extname(cfg.paths.basePersona)); // bot name follows file name

  return cfg;
}

export default loadConfig;
