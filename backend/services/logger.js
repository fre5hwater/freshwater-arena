// Structured JSON logger — inspired by OpenClaw's observability patterns
// Every event is queryable, timestamped, and categorized

const LOG_LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };
const MIN_LEVEL = LOG_LEVELS[process.env.LOG_LEVEL || 'info'];

function emit(level, category, message, data = {}) {
  if (LOG_LEVELS[level] < MIN_LEVEL) return;

  const entry = {
    timestamp: new Date().toISOString(),
    level,
    category,
    message,
    ...data,
  };

  const line = JSON.stringify(entry);

  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }

  return entry;
}

const logger = {
  debug: (cat, msg, data) => emit('debug', cat, msg, data),
  info:  (cat, msg, data) => emit('info',  cat, msg, data),
  warn:  (cat, msg, data) => emit('warn',  cat, msg, data),
  error: (cat, msg, data) => emit('error', cat, msg, data),

  // Convenience methods matching OpenClaw patterns
  llm:     (msg, data) => emit('info',  'llm',        msg, data),
  agent:   (msg, data) => emit('info',  'agent',      msg, data),
  round:   (msg, data) => emit('info',  'round',      msg, data),
  system:  (msg, data) => emit('info',  'system',     msg, data),
  webhook: (msg, data) => emit('info',  'webhook',    msg, data),
  tokens:  (msg, data) => emit('info',  'tokens',     msg, data),
};

module.exports = logger;
