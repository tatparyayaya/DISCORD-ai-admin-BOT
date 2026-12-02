import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Records structured JSONL audit events for all administrative actions and confirmations.
 */
export class AuditLogger {
  /**
   * @param {{ filePath?: string, maxInMemory?: number, redactor?: { redact: (s: string) => string } }} [options]
   */
  constructor(options = {}) {
    this.filePath =
      options.filePath === undefined
        ? path.resolve(process.cwd(), 'logs', 'audit.log')
        : options.filePath;
    this.maxInMemory = options.maxInMemory ?? 200;
    this.redactor = options.redactor || null;
    this.recent = [];
    this.dirReady = false;
  }

  /**
   * Logs an administrative or security event.
   * @param {{
   *   event: string,
   *   guildId?: string,
   *   channelId?: string,
   *   userId?: string,
   *   action?: string,
   *   args?: Record<string, unknown>,
   *   status: 'allowed'|'denied'|'pending_confirmation'|'confirmed'|'cancelled'|'expired'|'success'|'failed',
   *   summary?: string,
   *   error?: string
   * }} entry
   */
  async record(entry) {
    const sanitized = {
      timestamp: new Date().toISOString(),
      ...entry,
      summary: entry.summary ? this.#redact(entry.summary) : undefined,
      error: entry.error ? this.#redact(entry.error) : undefined,
      args: entry.args ? this.#sanitizeValue(entry.args) : undefined,
    };

    this.recent.push(sanitized);
    if (this.recent.length > this.maxInMemory) {
      this.recent.shift();
    }

    if (this.filePath) {
      try {
        if (!this.dirReady) {
          await fs.mkdir(path.dirname(this.filePath), { recursive: true });
          this.dirReady = true;
        }
        await fs.appendFile(this.filePath, `${JSON.stringify(sanitized)}\n`, 'utf8');
      } catch {
        // Never crash bot execution if disk audit log write fails
      }
    }

    return sanitized;
  }

  /**
   * Returns recent audit records filtered by guildId if supplied.
   * @param {{ guildId?: string, limit?: number }} [filter]
   * @returns {Array<object>}
   */
  getRecent(filter = {}) {
    const limit = Math.max(1, Math.min(filter.limit ?? 25, 100));
    const items = filter.guildId
      ? this.recent.filter((item) => item.guildId === filter.guildId)
      : this.recent;
    return items.slice(-limit).reverse();
  }

  #redact(str) {
    return this.redactor ? this.redactor.redact(String(str)) : String(str);
  }

  #sanitizeValue(value) {
    if (value === null || value === undefined) return value;
    if (typeof value === 'string') return this.#redact(value).slice(0, 500);
    if (Array.isArray(value)) return value.slice(0, 25).map((v) => this.#sanitizeValue(v));
    if (typeof value === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(value)) {
        if (/token|key|secret|password/i.test(k)) {
          out[k] = '[REDACTED]';
        } else {
          out[k] = this.#sanitizeValue(v);
        }
      }
      return out;
    }
    return value;
  }
}
