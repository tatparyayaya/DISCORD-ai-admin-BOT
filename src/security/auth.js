import fs from 'node:fs';
import { loadOwnerIdsFromFile } from './ownerFile.js';

/**
 * Handles owner-level authorization and untrusted input sanitization to mitigate prompt injection.
 * Automatically syncs additional owners from `authorized-owners.txt` on startup and whenever the file changes.
 */
export class AuthorizationService {
  /**
   * @param {{ ownerId: string, authorizedUserIds?: string[], ownerFilePath?: string | null }} config
   * @param {{ info?: Function, warn?: Function }} [logger]
   */
  constructor(config, logger) {
    this.ownerId = config.ownerId;
    this.baseAuthorizedIds = Array.from(
      new Set([config.ownerId, ...(config.authorizedUserIds || [])].filter(Boolean))
    );
    this.ownerFilePath = config.ownerFilePath || null;
    this.logger = logger;
    this.lastMtimeMs = null;
    this.authorizedSet = new Set(this.baseAuthorizedIds);
    this.syncFromFile(true);
  }

  /**
   * Reloads `authorized-owners.txt` if it was created, edited, or deleted since last check.
   * @param {boolean} [initial=false]
   */
  syncFromFile(initial = false) {
    if (!this.ownerFilePath) return;

    let currentMtime = null;
    try {
      currentMtime = fs.statSync(this.ownerFilePath).mtimeMs;
    } catch {
      currentMtime = null;
    }

    if (!initial && currentMtime === this.lastMtimeMs) {
      return;
    }

    this.lastMtimeMs = currentMtime;
    const { ids } = loadOwnerIdsFromFile(this.ownerFilePath);
    this.authorizedSet = new Set([
      this.ownerId,
      ...this.baseAuthorizedIds,
      ...ids,
    ]);

    if (!initial) {
      this.logger?.info?.(
        `Synced authorized owners from ${this.ownerFilePath}: ${Array.from(this.authorizedSet).join(', ')}`
      );
    }
  }

  /**
   * Returns all currently authorized Discord User IDs.
   * @returns {string[]}
   */
  getAuthorizedUserIds() {
    this.syncFromFile();
    return Array.from(this.authorizedSet);
  }

  /**
   * Checks whether the Discord user ID is the primary owner.
   * @param {string} userId
   * @returns {boolean}
   */
  isOwner(userId) {
    return typeof userId === 'string' && userId === this.ownerId;
  }

  /**
   * Checks whether the Discord user ID is authorized to issue administrative requests.
   * @param {string} userId
   * @returns {boolean}
   */
  isAuthorized(userId) {
    if (typeof userId !== 'string') return false;
    this.syncFromFile();
    return this.authorizedSet.has(userId);
  }
}

/**
 * Sanitizes and isolates untrusted Discord content (other users' messages,
 * nicknames, channel topics, attachment filenames) before presenting it to the AI model.
 * Prevents embedded fake system/tool directives from spoofing instructions.
 *
 * @param {string} rawText
 * @param {number} [maxLength=1500]
 * @returns {string}
 */
export function sanitizeUntrustedData(rawText, maxLength = 1500) {
  if (rawText === null || rawText === undefined) return '';
  let text = String(rawText);

  // Strip null bytes and neutralize triple backticks or XML-like delimiter tags
  text = text
    .replace(/\0/g, '')
    .replace(/```/g, "'''")
    .replace(/<\/?untrusted_data[^>]*>/gi, '[filtered-tag]');

  if (text.length > maxLength) {
    text = `${text.slice(0, maxLength)}... [truncated]`;
  }

  return text;
}

/**
 * Wraps untrusted external text inside explicit data-only delimiters.
 * @param {string} label
 * @param {string} content
 * @returns {string}
 */
export function wrapUntrustedBlock(label, content) {
  const safeLabel = String(label || 'external_content').replace(/[^\w.-]/g, '_');
  const safeContent = sanitizeUntrustedData(content);
  return `<untrusted_data source="${safeLabel}">\n${safeContent}\n</untrusted_data>`;
}
