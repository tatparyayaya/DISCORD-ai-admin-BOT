import path from 'node:path';
import dotenv from 'dotenv';
import { loadOwnerIdsFromFile } from '../security/ownerFile.js';

dotenv.config();

/**
 * Parses a comma-separated environment variable into a trimmed string array.
 * @param {string | undefined} raw
 * @returns {string[]}
 */
function parseCsv(raw) {
  if (!raw || typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Parses a positive integer environment variable with a safe fallback.
 * @param {string | undefined} raw
 * @param {number} fallback
 * @returns {number}
 */
function parsePositiveInt(raw, fallback) {
  const parsed = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Loads and validates runtime configuration from environment variables and authorized-owners.txt.
 * @param {NodeJS.ProcessEnv} [env=process.env]
 * @param {{ ownerFilePath?: string | null }} [options={}]
 * @returns {object}
 */
export function loadConfig(env = process.env, options = {}) {
  const discordToken = (env.DISCORD_BOT_TOKEN || '').trim();
  const geminiApiKey = (env.GEMINI_API_KEY || '').trim();
  const ownerId = (env.OWNER_ID || '').trim();

  const missing = [];
  if (!discordToken) missing.push('DISCORD_BOT_TOKEN');
  if (!geminiApiKey) missing.push('GEMINI_API_KEY');
  if (!ownerId) missing.push('OWNER_ID');

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(', ')}. ` +
        'Please copy .env.example to .env and configure all required values.'
    );
  }

  if (!/^\d{17,20}$/.test(ownerId)) {
    throw new Error(
      'OWNER_ID must be a valid Discord User ID (17-20 digit snowflake). ' +
        'Enable Developer Mode in Discord, right-click your profile, and click "Copy User ID".'
    );
  }

  const ownerFilePath =
    options.ownerFilePath !== undefined
      ? options.ownerFilePath
      : env === process.env
        ? path.resolve(process.cwd(), 'authorized-owners.txt')
        : null;

  const extraFromEnv = parseCsv(env.AUTHORIZED_USER_IDS).filter((id) =>
    /^\d{17,20}$/.test(id)
  );
  const fileOwners = loadOwnerIdsFromFile(ownerFilePath).ids;
  const envAuthorizedIds = Array.from(new Set([ownerId, ...extraFromEnv]));
  const authorizedUserIds = Array.from(new Set([...envAuthorizedIds, ...fileOwners]));

  const primaryModel = (env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  const fallbackModels = parseCsv(
    env.GEMINI_FALLBACK_MODELS ||
      'gemini-3.1-flash-lite-preview,gemini-flash-lite-latest,gemini-3.8-flash,gemini-3-flash-preview'
  ).filter((model) => model !== primaryModel);

  const logLevel = (env.LOG_LEVEL || 'info').trim().toLowerCase();
  const validLevels = new Set(['debug', 'info', 'warn', 'error']);

  return Object.freeze({
    discordToken,
    geminiApiKey,
    ownerId,
    envAuthorizedIds,
    authorizedUserIds,
    ownerFilePath,
    geminiModel: primaryModel,
    geminiFallbackModels: fallbackModels,
    confirmationTimeoutMs:
      parsePositiveInt(env.CONFIRMATION_TIMEOUT_SECONDS, 120) * 1000,
    maxMemoryTurns: parsePositiveInt(env.MAX_MEMORY_TURNS, 20),
    notifyUnauthorized:
      (env.NOTIFY_UNAUTHORIZED ?? 'true').trim().toLowerCase() !== 'false',
    logLevel: validLevels.has(logLevel) ? logLevel : 'info',
  });
}
