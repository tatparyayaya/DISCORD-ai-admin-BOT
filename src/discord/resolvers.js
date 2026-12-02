import { ChannelType } from 'discord.js';

/**
 * Extracts a Discord snowflake ID from raw IDs or mentions (<@123>, <@!123>, <@&123>, <#123>).
 * @param {string} input
 * @returns {string | null}
 */
export function extractSnowflake(input) {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  const mentionMatch = trimmed.match(/^<(?:@!?|@&|#)(\d{17,20})>$/);
  if (mentionMatch) return mentionMatch[1];
  if (/^\d{17,20}$/.test(trimmed)) return trimmed;
  return null;
}

/**
 * Strips leading '#' or '@' from human-typed names for resilient matching.
 * @param {string} raw
 * @returns {string}
 */
function normalizeQuery(raw) {
  return String(raw || '')
    .trim()
    .replace(/^[#@]+/, '')
    .toLowerCase();
}

/**
 * Ensures guild members are loaded when resolving by name.
 * @param {import('discord.js').Guild} guild
 */
export async function ensureMembersLoaded(guild) {
  if (!guild?.members?.cache) return [];
  if (
    typeof guild.members.fetch === 'function' &&
    guild.memberCount &&
    guild.members.cache.size < guild.memberCount
  ) {
    try {
      await guild.members.fetch();
    } catch {
      // Fall back to cached members + query search if full fetch is rate-limited
    }
  }
  return Array.from(guild.members.cache.values());
}

/**
 * Ensures guild channels are loaded.
 * @param {import('discord.js').Guild} guild
 */
export async function ensureChannelsLoaded(guild) {
  if (!guild?.channels?.cache) return [];
  if (guild.channels.cache.size === 0 && typeof guild.channels.fetch === 'function') {
    await guild.channels.fetch().catch(() => null);
  }
  return Array.from(guild.channels.cache.values()).filter(Boolean);
}

/**
 * Ensures guild roles are loaded.
 * @param {import('discord.js').Guild} guild
 */
export async function ensureRolesLoaded(guild) {
  if (!guild?.roles?.cache) return [];
  if (guild.roles.cache.size <= 1 && typeof guild.roles.fetch === 'function') {
    await guild.roles.fetch().catch(() => null);
  }
  return Array.from(guild.roles.cache.values());
}

/**
 * Resolves a guild member by ID, mention, username, globalName, or displayName/nickname.
 * Returns structured NOT_FOUND or AMBIGUOUS results so the AI can clarify with the user.
 *
 * @param {import('discord.js').Guild} guild
 * @param {string} query
 * @returns {Promise<{ ok: boolean, member?: any, status?: 'NOT_FOUND'|'AMBIGUOUS', candidates?: any[], reason?: string }>}
 */
export async function resolveMember(guild, query) {
  if (!query || typeof query !== 'string') {
    return { ok: false, status: 'NOT_FOUND', reason: 'No member name or ID was provided.' };
  }

  const id = extractSnowflake(query);
  if (id) {
    const cached = guild.members.cache.get(id);
    if (cached) return { ok: true, member: cached };
    if (typeof guild.members.fetch === 'function') {
      const fetched = await guild.members.fetch(id).catch(() => null);
      if (fetched) return { ok: true, member: fetched };
    }
    return { ok: false, status: 'NOT_FOUND', reason: `No member found with ID ${id}.` };
  }

  const members = await ensureMembersLoaded(guild);
  const needle = normalizeQuery(query);
  if (!needle) {
    return { ok: false, status: 'NOT_FOUND', reason: 'Empty member search query.' };
  }

  const exact = members.filter((m) => {
    const fields = [
      m.user?.username,
      m.user?.tag,
      m.user?.globalName,
      m.displayName,
      m.nickname,
    ]
      .filter(Boolean)
      .map((s) => s.toLowerCase());
    return fields.includes(needle);
  });

  if (exact.length === 1) return { ok: true, member: exact[0] };
  if (exact.length > 1) {
    return {
      ok: false,
      status: 'AMBIGUOUS',
      candidates: exact.slice(0, 10).map(summarizeMember),
      reason: `Multiple members match "${query}". Please specify which one by username or ID.`,
    };
  }

  const partial = members.filter((m) => {
    const fields = [
      m.user?.username,
      m.user?.globalName,
      m.displayName,
      m.nickname,
    ]
      .filter(Boolean)
      .map((s) => s.toLowerCase());
    return fields.some((f) => f.includes(needle));
  });

  if (partial.length === 1) return { ok: true, member: partial[0] };
  if (partial.length > 1) {
    return {
      ok: false,
      status: 'AMBIGUOUS',
      candidates: partial.slice(0, 10).map(summarizeMember),
      reason: `Found ${partial.length} members matching "${query}". Please clarify which one you mean.`,
    };
  }

  return { ok: false, status: 'NOT_FOUND', reason: `No member found matching "${query}".` };
}

/**
 * Resolves a guild role by ID, mention, exact name, or partial name.
 *
 * @param {import('discord.js').Guild} guild
 * @param {string} query
 * @returns {Promise<{ ok: boolean, role?: any, status?: 'NOT_FOUND'|'AMBIGUOUS', candidates?: any[], reason?: string }>}
 */
export async function resolveRole(guild, query) {
  if (!query || typeof query !== 'string') {
    return { ok: false, status: 'NOT_FOUND', reason: 'No role name or ID was provided.' };
  }

  const id = extractSnowflake(query);
  const roles = await ensureRolesLoaded(guild);

  if (id) {
    const found = roles.find((r) => r.id === id) || guild.roles.cache.get(id);
    if (found) return { ok: true, role: found };
    return { ok: false, status: 'NOT_FOUND', reason: `No role found with ID ${id}.` };
  }

  const needle = normalizeQuery(query);
  if (needle === 'everyone' || needle === '@everyone') {
    const everyone = guild.roles.everyone || roles.find((r) => r.id === guild.id);
    if (everyone) return { ok: true, role: everyone };
  }

  const exact = roles.filter((r) => r.name.toLowerCase() === needle);
  if (exact.length === 1) return { ok: true, role: exact[0] };
  if (exact.length > 1) {
    return {
      ok: false,
      status: 'AMBIGUOUS',
      candidates: exact.map((r) => ({ id: r.id, name: r.name, position: r.position })),
      reason: `Multiple roles are named "${query}". Please specify the role ID.`,
    };
  }

  const partial = roles.filter((r) => r.name.toLowerCase().includes(needle));
  if (partial.length === 1) return { ok: true, role: partial[0] };
  if (partial.length > 1) {
    return {
      ok: false,
      status: 'AMBIGUOUS',
      candidates: partial.slice(0, 10).map((r) => ({ id: r.id, name: r.name, position: r.position })),
      reason: `Found ${partial.length} roles matching "${query}". Please clarify which role you mean.`,
    };
  }

  return { ok: false, status: 'NOT_FOUND', reason: `No role found matching "${query}".` };
}

/**
 * Resolves a guild channel or category by ID, <#id> mention, or name.
 *
 * @param {import('discord.js').Guild} guild
 * @param {string} query
 * @param {{ onlyCategories?: boolean, excludeCategories?: boolean, type?: number }} [options]
 * @returns {Promise<{ ok: boolean, channel?: any, status?: 'NOT_FOUND'|'AMBIGUOUS', candidates?: any[], reason?: string }>}
 */
export async function resolveChannel(guild, query, options = {}) {
  if (!query || typeof query !== 'string') {
    return { ok: false, status: 'NOT_FOUND', reason: 'No channel name or ID was provided.' };
  }

  const id = extractSnowflake(query);
  let channels = await ensureChannelsLoaded(guild);

  if (options.onlyCategories) {
    channels = channels.filter((c) => c.type === ChannelType.GuildCategory);
  } else if (options.excludeCategories) {
    channels = channels.filter((c) => c.type !== ChannelType.GuildCategory);
  }

  if (options.type !== undefined) {
    channels = channels.filter((c) => c.type === options.type);
  }

  if (id) {
    const found = channels.find((c) => c.id === id);
    if (found) return { ok: true, channel: found };
    return { ok: false, status: 'NOT_FOUND', reason: `No matching channel found with ID ${id}.` };
  }

  const needle = normalizeQuery(query);
  const slugNeedle = needle.replace(/\s+/g, '-');

  const exact = channels.filter((c) => {
    const name = c.name.toLowerCase();
    return name === needle || name === slugNeedle;
  });

  if (exact.length === 1) return { ok: true, channel: exact[0] };
  if (exact.length > 1) {
    return {
      ok: false,
      status: 'AMBIGUOUS',
      candidates: exact.map(summarizeChannel),
      reason: `Found ${exact.length} channels named "${query}". Please specify the channel ID or <#mention>.`,
    };
  }

  const partial = channels.filter((c) => {
    const name = c.name.toLowerCase();
    return name.includes(needle) || name.includes(slugNeedle);
  });

  if (partial.length === 1) return { ok: true, channel: partial[0] };
  if (partial.length > 1) {
    return {
      ok: false,
      status: 'AMBIGUOUS',
      candidates: partial.slice(0, 10).map(summarizeChannel),
      reason: `Found ${partial.length} channels matching "${query}". Please clarify which channel you mean.`,
    };
  }

  return { ok: false, status: 'NOT_FOUND', reason: `No channel found matching "${query}".` };
}

export function summarizeMember(member) {
  return {
    id: member.id,
    username: member.user?.username,
    globalName: member.user?.globalName || null,
    displayName: member.displayName,
    bot: Boolean(member.user?.bot),
  };
}

export function summarizeChannel(channel) {
  return {
    id: channel.id,
    name: channel.name,
    type: ChannelType[channel.type] || String(channel.type),
    parentName: channel.parent?.name || null,
  };
}
