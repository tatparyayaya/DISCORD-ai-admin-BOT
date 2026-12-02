import fs from 'node:fs';

const SNOWFLAKE_RE = /^\d{17,20}$/;

/**
 * Parses Discord User IDs from a plain-text file (one per line or comma-separated),
 * stripping `#` comments and blank lines.
 *
 * @param {string} rawText
 * @returns {string[]}
 */
export function parseOwnerIdsFromText(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];

  const ids = [];
  const seen = new Set();

  for (const rawLine of rawText.split(/\r?\n/)) {
    const withoutComment = rawLine.replace(/#.*$/, '').trim();
    if (!withoutComment) continue;

    for (const token of withoutComment.split(/[\s,;]+/)) {
      const cleaned = token.trim();
      if (SNOWFLAKE_RE.test(cleaned) && !seen.has(cleaned)) {
        seen.add(cleaned);
        ids.push(cleaned);
      }
    }
  }

  return ids;
}

/**
 * Reads valid Discord User IDs from an authorized-owners text file if it exists.
 *
 * @param {string | null | undefined} filePath
 * @returns {{ ids: string[], mtimeMs: number | null }}
 */
export function loadOwnerIdsFromFile(filePath) {
  if (!filePath) return { ids: [], mtimeMs: null };
  try {
    const stat = fs.statSync(filePath);
    const content = fs.readFileSync(filePath, 'utf8');
    return {
      ids: parseOwnerIdsFromText(content),
      mtimeMs: stat.mtimeMs,
    };
  } catch {
    return { ids: [], mtimeMs: null };
  }
}
