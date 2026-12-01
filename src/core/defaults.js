// Central defaults for the newer optional subsystems
// You lazy fuck. Edit ur config.
// Only the newer subsystems are here on purpose; the mature blocks (affection/voice/…) keep their own inline defaults to avoid churn.

export const DEFAULTS = {
  deepseek: {
    enabled: false,
    baseUrl: 'https://api.deepseek.com',
    thinking: false,
    retries: 2,
    models: { chat: 'deepseek-v4-flash' },
  },
  moderation: {
    enabled: false,
    allowDiscordAdmins: false,
    protectGuildAdmins: true,
    thinking: true,
    maxIterations: 25,
    bulkThreshold: 5,
    confirmTimeoutSeconds: 60,
    logFile: 'data/moderation.log',
  },
  scheduler: { enabled: true, pollIntervalSeconds: 30 },
  webSearch: { enabled: false, maxResults: 5, cooldownSeconds: 8, maxPerMinute: 15 },
  documents: {
    enabled: true,
    maxPerMessage: 4,
    maxBytes: 10_485_760, // 10 MB per file
    maxTextChars: 20_000, // text/code file content cap (chars)
    extractMaxTokens: 3000, // Gemini extraction budget for pdf/audio in DeepSeek mode
    historySearchLimit: 50, // how many recent messages read_attachment searches
  },
  moods: { enabled: true, file: 'moods.json' },
  // Self-authored plugins the bot writes on an admin's request (create_skill tool). The folder is
  // the store; skills reload on boot. Creation/removal is always hard-gated to bot admins.
  skills: { enabled: true, dir: 'skills' },
  marriage: {
    enabled: true,
    minInteractions: 100,
    divorce: { moodOnDivorce: 'angry', forcedMoodDurationMinutes: 60 },
  },
  leaderboard: { topN: 3, standingTopN: 10, refreshIntervalMinutes: 10 },
  // !r34 — off by default.... yeahhhhhhhhhh
  rule34: {
    enabled: false,
    baseUrl: 'https://api.rule34.xxx/index.php',
    apiKey: '',                 // rule34.xxx api_key (optional; must be set together with userId)
    userId: '',                 // rule34.xxx user_id
    userAgent: 'Foid-Chan-Discord-Bot/1.0',
    requireNsfwChannel: true,   // only run in age-restricted channels
    allowInDms: false,
    allowedChannels: [],        // [] = anywhere the NSFW gate allows
    adminOnly: false,
    resultsPerSearch: 1,
    maxResultsPerSearch: 5,
    searchLimit: 100,           // posts pulled from the API per search, to filter down from
    sort: 'random',             // random | score | id | "" (newest first)
    random: true,               // shuffle the filtered pool before picking
    minScore: 0,
    ratings: ['explicit', 'questionable', 'safe'],
    allowVideo: true,
    allowEmptyTags: false,
    extraTags: [],              // always appended to every query, e.g. ["-ai_generated"]
    maxQueryBlacklist: 8,       // how many blacklist entries go into the query (the rest post-filter)
    blacklistTags: [
      'loli', 'lolicon', 'shota', 'shotacon', 'toddlercon', 'cub',
      'child', 'infant', 'toddler', 'baby', 'young_*', 'underage',
      'gore', 'guro', 'necrophilia', 'scat', 'bestiality',
    ],
    embed: true,
    embedColor: 0xaa0000,
    showTags: true,
    maxTagsShown: 12,
    spoiler: false,
    deleteCommandMessage: false,
    cooldownSeconds: 5,
    maxPerMinute: 20,
    timeoutMs: 10_000,
  },
  logging: { level: 'info' },
};

// Deep-merge defaults UNDER a config object (config values win; only absent keys are filled).
export function withDefaults(config, defaults = DEFAULTS) {
  const out = { ...config };
  for (const [key, dv] of Object.entries(defaults)) {
    if (dv && typeof dv === 'object' && !Array.isArray(dv)) {
      out[key] = withDefaults(config?.[key] ?? {}, dv);
    } else if (out[key] === undefined) {
      out[key] = dv;
    }
  }
  return out;
}

export default { DEFAULTS, withDefaults };
