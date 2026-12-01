// Leveled console logger. Level comes from config.logging.level.
// Order: error < warn < info < debug < trace. 
// A message prints if its level is at or below the configured threshold.
// `trace` is the most verbose - full prompts, conversation history, and model "thinking" - meant for live, watch-everything sessions.

const LEVELS = { error: 0, warn: 1, info: 2, debug: 3, trace: 4 };

let threshold = LEVELS.info;

const COLORS = {
  error: '\x1b[31m', // red
  warn: '\x1b[33m',  // yellow
  info: '\x1b[36m',  // cyan
  debug: '\x1b[90m', // gray
  trace: '\x1b[35m', // magenta
};
const RESET = '\x1b[0m';

function stamp() {
  return new Date().toISOString().replace('T', ' ').replace('Z', '');
}

function emit(level, args) {
  if (LEVELS[level] > threshold) return;
  const tag = `${COLORS[level]}[${level.toUpperCase()}]${RESET}`;
  // eslint-disable-next-line no-console
  console.log(`${stamp()} ${tag}`, ...args);
}

export const logger = {
  /** Set the active level. Call once after config loads. */
  setLevel(level) {
    if (level in LEVELS) threshold = LEVELS[level];
  },
  error: (...args) => emit('error', args),
  warn: (...args) => emit('warn', args),
  info: (...args) => emit('info', args),
  debug: (...args) => emit('debug', args),
  trace: (...args) => emit('trace', args),
};

export default logger;
