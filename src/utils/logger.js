const LEVEL_WEIGHT = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

/**
 * Redacts sensitive tokens, API keys, and registered secret strings from text.
 */
export class SecretRedactor {
  /**
   * @param {string[]} [secrets=[]]
   */
  constructor(secrets = []) {
    this.secrets = new Set(secrets.filter((s) => typeof s === 'string' && s.length >= 6));
  }

  /**
   * Registers an additional secret string to redact from all logs/messages.
   * @param {string} secret
   */
  addSecret(secret) {
    if (typeof secret === 'string' && secret.length >= 6) {
      this.secrets.add(secret);
    }
  }

  /**
   * Redacts registered secrets and common credential patterns.
   * @param {string} input
   * @returns {string}
   */
  redact(input) {
    if (typeof input !== 'string') return String(input);
    let output = input;

    for (const secret of this.secrets) {
      output = output.split(secret).join('[REDACTED]');
    }

    // Redact Discord Bot Tokens (3 base64url segments) & Google/Gemini API keys
    output = output.replace(
      /\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{20,}\b/g,
      '[REDACTED_TOKEN]'
    );
    output = output.replace(/\bAIza[0-9A-Za-z_-]{25,}\b/g, '[REDACTED_KEY]');
    output = output.replace(/\bAQ\.[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_KEY]');

    return output;
  }
}

export class Logger {
  /**
   * @param {{ level?: string, redactor?: SecretRedactor }} [options]
   */
  constructor(options = {}) {
    this.level = options.level || 'info';
    this.redactor = options.redactor || new SecretRedactor();
  }

  /**
   * @param {'debug'|'info'|'warn'|'error'} level
   * @param {string} message
   * @param {unknown} [meta]
   */
  log(level, message, meta) {
    if ((LEVEL_WEIGHT[level] ?? 20) < (LEVEL_WEIGHT[this.level] ?? 20)) {
      return;
    }

    const timestamp = new Date().toISOString();
    const safeMsg = this.redactor.redact(message);
    let line = `[${timestamp}] [${level.toUpperCase()}] ${safeMsg}`;

    if (meta !== undefined) {
      const serialized =
        meta instanceof Error
          ? meta.stack || meta.message
          : typeof meta === 'string'
            ? meta
            : safeJsonStringify(meta);
      line += ` | ${this.redactor.redact(serialized)}`;
    }

    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  }

  debug(msg, meta) {
    this.log('debug', msg, meta);
  }
  info(msg, meta) {
    this.log('info', msg, meta);
  }
  warn(msg, meta) {
    this.log('warn', msg, meta);
  }
  error(msg, meta) {
    this.log('error', msg, meta);
  }
}

function safeJsonStringify(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
