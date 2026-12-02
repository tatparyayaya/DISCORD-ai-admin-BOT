import { PermissionsBitField } from 'discord.js';

/**
 * Formats an array of PermissionFlagsBits keys/bigints into readable permission names.
 * @param {Array<bigint|string>} perms
 * @returns {string[]}
 */
export function formatPermissionNames(perms) {
  const bitfield = new PermissionsBitField(perms);
  return bitfield.toArray();
}

/**
 * Verifies that the bot has all required Discord permissions in the guild (or specific channel).
 * Returns { ok: true } or { ok: false, missing: string[], reason: string }.
 *
 * @param {import('discord.js').Guild} guild
 * @param {Array<bigint|string>} requiredPermissions
 * @param {import('discord.js').GuildBasedChannel | null} [channel=null]
 * @returns {Promise<{ ok: boolean, missing: string[], reason?: string }>}
 */
export async function checkBotPermissions(guild, requiredPermissions, channel = null) {
  if (!guild) {
    return {
      ok: false,
      missing: [],
      reason: 'This operation can only be executed inside a Discord server.',
    };
  }

  const me =
    guild.members.me ??
    (guild.client?.user?.id
      ? await guild.members.fetch(guild.client.user.id).catch(() => null)
      : null);

  if (!me) {
    return {
      ok: false,
      missing: [],
      reason: 'Unable to resolve the bot member in this server.',
    };
  }

  const effectivePerms = channel ? me.permissionsIn(channel) : me.permissions;
  const missing = effectivePerms.missing(requiredPermissions);

  if (missing.length > 0) {
    const scope = channel ? `in #${channel.name}` : 'in this server';
    return {
      ok: false,
      missing,
      reason: `Missing required bot permission(s) ${scope}: ${missing.join(', ')}.`,
    };
  }

  return { ok: true, missing: [] };
}

/**
 * Checks whether the bot's highest role is strictly higher than the target role.
 * Even with Administrator permission, Discord rejects editing/deleting/assigning roles
 * at or above the bot's highest role (unless the bot is the server owner, which bots aren't).
 *
 * @param {import('discord.js').Guild} guild
 * @param {import('discord.js').Role} targetRole
 * @param {string} [action='manage']
 * @returns {Promise<{ ok: boolean, reason?: string }>}
 */
export async function checkRoleHierarchy(guild, targetRole, action = 'manage') {
  if (!guild || !targetRole) {
    return { ok: false, reason: 'Invalid server or role.' };
  }

  if (targetRole.id === guild.id) {
    return {
      ok: false,
      reason: `Cannot ${action} the @everyone role directly for hierarchy/assignment operations.`,
    };
  }

  if (targetRole.managed) {
    return {
      ok: false,
      reason: `The role "${targetRole.name}" is managed by an integration/bot and cannot be manually ${action}d.`,
    };
  }

  const me =
    guild.members.me ??
    (guild.client?.user?.id
      ? await guild.members.fetch(guild.client.user.id).catch(() => null)
      : null);

  if (!me) {
    return { ok: false, reason: 'Unable to resolve the bot member in this server.' };
  }

  if (me.roles.highest.comparePositionTo(targetRole) <= 0) {
    return {
      ok: false,
      reason:
        `Role hierarchy prevents me from trying to ${action} "${targetRole.name}". ` +
        `My highest role ("${me.roles.highest.name}") must be positioned above "${targetRole.name}" in Server Settings -> Roles.`,
    };
  }

  return { ok: true };
}

/**
 * Checks whether the bot can moderate or change nickname for a target member.
 * Respects server ownership and role hierarchy.
 *
 * @param {import('discord.js').Guild} guild
 * @param {import('discord.js').GuildMember} targetMember
 * @param {string} [action='moderate']
 * @returns {Promise<{ ok: boolean, reason?: string }>}
 */
export async function checkMemberHierarchy(guild, targetMember, action = 'moderate') {
  if (!guild || !targetMember) {
    return { ok: false, reason: 'Invalid server or member.' };
  }

  if (targetMember.id === guild.ownerId) {
    return {
      ok: false,
      reason: `Cannot ${action} ${targetMember.user?.tag || targetMember.id} because they are the Server Owner.`,
    };
  }

  const me =
    guild.members.me ??
    (guild.client?.user?.id
      ? await guild.members.fetch(guild.client.user.id).catch(() => null)
      : null);

  if (!me) {
    return { ok: false, reason: 'Unable to resolve the bot member in this server.' };
  }

  if (targetMember.id === me.id) {
    return { ok: false, reason: `I cannot ${action} myself.` };
  }

  if (me.roles.highest.comparePositionTo(targetMember.roles.highest) <= 0) {
    return {
      ok: false,
      reason:
        `Role hierarchy prevents me from trying to ${action} "${targetMember.displayName}". ` +
        `Their highest role ("${targetMember.roles.highest.name}") is equal to or higher than mine ("${me.roles.highest.name}").`,
    };
  }

  return { ok: true };
}
