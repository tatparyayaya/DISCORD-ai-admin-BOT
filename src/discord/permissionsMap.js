import { PermissionFlagsBits } from 'discord.js';

/**
 * Normalizes permission names from natural language / Gemini arguments
 * to official Discord.js PermissionFlagsBits keys.
 */
const PERMISSION_ALIASES = new Map();

for (const key of Object.keys(PermissionFlagsBits)) {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  PERMISSION_ALIASES.set(normalized, key);
}

const EXTRA_ALIASES = {
  admin: 'Administrator',
  administrator: 'Administrator',
  manageserver: 'ManageGuild',
  manageguild: 'ManageGuild',
  managechannels: 'ManageChannels',
  manageroles: 'ManageRoles',
  managemessages: 'ManageMessages',
  managenicknames: 'ManageNicknames',
  managethreads: 'ManageThreads',
  managewebhooks: 'ManageWebhooks',
  manageemojis: 'ManageGuildExpressions',
  manageexpressions: 'ManageGuildExpressions',
  kick: 'KickMembers',
  kickmembers: 'KickMembers',
  ban: 'BanMembers',
  banmembers: 'BanMembers',
  timeout: 'ModerateMembers',
  timeoutmembers: 'ModerateMembers',
  moderatemembers: 'ModerateMembers',
  mute: 'MuteMembers',
  mutemembers: 'MuteMembers',
  deafen: 'DeafenMembers',
  deafenmembers: 'DeafenMembers',
  movemembers: 'MoveMembers',
  viewchannel: 'ViewChannel',
  readmessages: 'ViewChannel',
  sendmessages: 'SendMessages',
  send: 'SendMessages',
  sendmessagesinthreads: 'SendMessagesInThreads',
  readhistory: 'ReadMessageHistory',
  readmessagehistory: 'ReadMessageHistory',
  attachfiles: 'AttachFiles',
  embedlinks: 'EmbedLinks',
  addreactions: 'AddReactions',
  mentioneveryone: 'MentionEveryone',
  useexternalemojis: 'UseExternalEmojis',
  connect: 'Connect',
  speak: 'Speak',
  stream: 'Stream',
  video: 'Stream',
  viewauditlog: 'ViewAuditLog',
  createinvite: 'CreateInstantInvite',
  createinstantinvite: 'CreateInstantInvite',
  changenickname: 'ChangeNickname',
  priorityspeaker: 'PrioritySpeaker',
};

for (const [alias, canonical] of Object.entries(EXTRA_ALIASES)) {
  PERMISSION_ALIASES.set(alias, canonical);
}

/**
 * Preset permission bundles for common roles requested in natural language.
 */
export const ROLE_PRESETS = {
  moderator: [
    'ViewChannel',
    'SendMessages',
    'ReadMessageHistory',
    'ManageMessages',
    'KickMembers',
    'ModerateMembers',
    'MuteMembers',
    'DeafenMembers',
    'MoveMembers',
    'ManageNicknames',
    'ManageThreads',
    'ViewAuditLog',
  ],
  admin: ['Administrator'],
  vip: [
    'ViewChannel',
    'SendMessages',
    'ReadMessageHistory',
    'EmbedLinks',
    'AttachFiles',
    'UseExternalEmojis',
    'AddReactions',
    'Connect',
    'Speak',
    'Stream',
    'PrioritySpeaker',
  ],
  member: [
    'ViewChannel',
    'SendMessages',
    'ReadMessageHistory',
    'AddReactions',
    'Connect',
    'Speak',
  ],
  muted: [],
};

/**
 * Permissions considered high-risk / critical when modified globally or on @everyone.
 */
export const CRITICAL_PERMISSIONS = new Set([
  'Administrator',
  'ManageGuild',
  'ManageRoles',
  'ManageChannels',
  'BanMembers',
  'KickMembers',
  'ManageWebhooks',
]);

/**
 * Resolves an array of permission strings or a preset name to canonical PermissionFlagsBits keys.
 *
 * @param {string[] | string} input
 * @returns {{ keys: string[], bitflags: bigint[], unknown: string[] }}
 */
export function resolvePermissions(input) {
  const rawList = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(',').map((s) => s.trim()).filter(Boolean)
      : [];

  const keys = [];
  const unknown = [];

  for (const raw of rawList) {
    const norm = String(raw).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!norm) continue;

    if (Object.hasOwn(ROLE_PRESETS, norm)) {
      for (const presetKey of ROLE_PRESETS[norm]) {
        if (!keys.includes(presetKey)) keys.push(presetKey);
      }
      continue;
    }

    const mapped = PERMISSION_ALIASES.get(norm);
    if (mapped && PermissionFlagsBits[mapped] !== undefined) {
      if (!keys.includes(mapped)) keys.push(mapped);
    } else {
      unknown.push(raw);
    }
  }

  return {
    keys,
    bitflags: keys.map((k) => PermissionFlagsBits[k]),
    unknown,
  };
}
