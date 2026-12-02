import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Maintains per-(guild, channel, user) conversation history and active entity context
 * ("it", "that role", "that channel", "him") for natural multi-turn follow-ups.
 */
export class ConversationStore {
  /**
   * @param {{
   *   maxTurns?: number,
   *   ttlMs?: number,
   *   persistPath?: string | null
   * }} [options]
   */
  constructor(options = {}) {
    this.maxTurns = options.maxTurns ?? 20;
    this.ttlMs = options.ttlMs ?? 12 * 60 * 60 * 1000; // 12 hours
    this.persistPath =
      options.persistPath === undefined
        ? path.resolve(process.cwd(), 'data', 'memory.json')
        : options.persistPath;
    /** @type {Map<string, { turns: Array<{ role: 'user'|'model', text: string, timestamp: number }>, entities: Record<string, any>, updatedAt: number }>} */
    this.sessions = new Map();
    this.saveTimer = null;
  }

  /**
   * Builds a composite session key scoped by server, channel, and user.
   * @param {string} guildId
   * @param {string} channelId
   * @param {string} userId
   * @returns {string}
   */
  makeKey(guildId, channelId, userId) {
    return `${guildId || 'dm'}:${channelId}:${userId}`;
  }

  /**
   * Loads persisted memory from disk if available.
   */
  async load() {
    if (!this.persistPath) return;
    try {
      const raw = await fs.readFile(this.persistPath, 'utf8');
      const parsed = JSON.parse(raw);
      const now = Date.now();
      for (const [key, session] of Object.entries(parsed || {})) {
        if (session && now - (session.updatedAt || 0) <= this.ttlMs) {
          this.sessions.set(key, session);
        }
      }
    } catch {
      // Fresh memory on first boot or unreadable file
    }
  }

  /**
   * Returns or initializes a session, expiring stale ones.
   * @param {string} key
   */
  getSession(key) {
    const now = Date.now();
    const existing = this.sessions.get(key);
    if (existing) {
      if (now - existing.updatedAt <= this.ttlMs) {
        return existing;
      }
      this.sessions.delete(key);
    }

    const fresh = {
      turns: [],
      entities: {},
      updatedAt: now,
    };
    this.sessions.set(key, fresh);
    return fresh;
  }

  /**
   * Appends a user or assistant turn to conversation history.
   * @param {string} key
   * @param {'user'|'model'} role
   * @param {string} text
   */
  addTurn(key, role, text) {
    if (!text || typeof text !== 'string') return;
    const session = this.getSession(key);
    session.turns.push({
      role,
      text: text.slice(0, 4000),
      timestamp: Date.now(),
    });

    const maxEntries = this.maxTurns * 2;
    if (session.turns.length > maxEntries) {
      session.turns = session.turns.slice(-maxEntries);
    }
    session.updatedAt = Date.now();
    this.#scheduleSave();
  }

  /**
   * Updates remembered entity references (e.g. lastRole, lastChannel, lastMember, lastCategory)
   * so follow-ups like "Give it a blue color" or "Now give it to John" resolve cleanly.
   *
   * @param {string} key
   * @param {Record<string, any>} patch
   */
  updateEntities(key, patch) {
    if (!patch || typeof patch !== 'object') return;
    const session = this.getSession(key);
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) {
        session.entities[k] = v;
      }
    }
    session.updatedAt = Date.now();
    this.#scheduleSave();
  }

  /**
   * Clears a user's conversation history in the current channel.
   * @param {string} key
   */
  clear(key) {
    this.sessions.delete(key);
    this.#scheduleSave();
  }

  /**
   * Returns a Gemini-ready snapshot of history and active entity references.
   * @param {string} key
   * @returns {{ turns: Array<{ role: 'user'|'model', text: string }>, entities: Record<string, any> }}
   */
  getContext(key) {
    const session = this.getSession(key);
    return {
      turns: session.turns.map(({ role, text }) => ({ role, text })),
      entities: { ...session.entities },
    };
  }

  #scheduleSave() {
    if (!this.persistPath) return;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(async () => {
      this.saveTimer = null;
      await this.flush();
    }, 500);
    if (typeof this.saveTimer.unref === 'function') {
      this.saveTimer.unref();
    }
  }

  /**
   * Immediately persists sessions to disk.
   */
  async flush() {
    if (!this.persistPath) return;
    try {
      await fs.mkdir(path.dirname(this.persistPath), { recursive: true });
      const data = Object.fromEntries(this.sessions.entries());
      await fs.writeFile(this.persistPath, JSON.stringify(data, null, 2), 'utf8');
    } catch {
      // Non-fatal persistence failure
    }
  }
}
