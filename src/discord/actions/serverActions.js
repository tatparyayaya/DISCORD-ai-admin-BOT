import {
  GuildDefaultMessageNotifications,
  GuildExplicitContentFilter,
  GuildVerificationLevel,
  PermissionFlagsBits,
} from 'discord.js';
import { checkBotPermissions } from '../../security/permissions.js';
import { resolveChannel } from '../resolvers.js';

const VERIFICATION_MAP = {
  none: GuildVerificationLevel.None,
  low: GuildVerificationLevel.Low,
  medium: GuildVerificationLevel.Medium,
  high: GuildVerificationLevel.High,
  very_high: GuildVerificationLevel.VeryHigh,
  veryhigh: GuildVerificationLevel.VeryHigh,
};

const NOTIFICATIONS_MAP = {
  all_messages: GuildDefaultMessageNotifications.AllMessages,
  all: GuildDefaultMessageNotifications.AllMessages,
  only_mentions: GuildDefaultMessageNotifications.OnlyMentions,
  mentions: GuildDefaultMessageNotifications.OnlyMentions,
};

const EXPLICIT_FILTER_MAP = {
  disabled: GuildExplicitContentFilter.Disabled,
  members_without_roles: GuildExplicitContentFilter.MembersWithoutRoles,
  all_members: GuildExplicitContentFilter.AllMembers,
};

export const serverActions = [
  {
    name: 'get_server_info',
    description:
      'Retrieve detailed information and current settings of the Discord server (name, owner, member count, verification level, notifications, channels/roles counts, description, boosts).',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
    async execute(_args, ctx) {
      const { guild } = ctx;
      const owner = await guild.fetchOwner().catch(() => null);
      const channels = await guild.channels.fetch().catch(() => guild.channels.cache);
      const roles = await guild.roles.fetch().catch(() => guild.roles.cache);

      return {
        ok: true,
        server: {
          id: guild.id,
          name: guild.name,
          description: guild.description || null,
          ownerId: guild.ownerId,
          ownerTag: owner?.user?.tag || null,
          memberCount: guild.memberCount,
          boostTier: guild.premiumTier,
          boostCount: guild.premiumSubscriptionCount ?? 0,
          verificationLevel: GuildVerificationLevel[guild.verificationLevel],
          defaultMessageNotifications:
            GuildDefaultMessageNotifications[guild.defaultMessageNotifications],
          explicitContentFilter:
            GuildExplicitContentFilter[guild.explicitContentFilter],
          preferredLocale: guild.preferredLocale,
          channelCount: channels.size,
          roleCount: roles.size,
          iconUrl: guild.iconURL({ size: 512 }) || null,
          features: guild.features,
          createdAt: guild.createdAt?.toISOString() || null,
        },
      };
    },
  },

  {
    name: 'update_server_settings',
    description:
      'Update Discord server settings: name, description (Community servers only), icon URL, verification level, default message notifications, explicit content filter, AFK channel/timeout, or system channel.',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING', description: 'New server name (2-100 characters).' },
        description: {
          type: 'STRING',
          description: 'New server description (only supported by Discord for Community/Discoverable servers).',
        },
        iconUrl: {
          type: 'STRING',
          description: 'Direct HTTPS image URL (PNG/JPG/GIF/WEBP) to set as the new server icon.',
        },
        verificationLevel: {
          type: 'STRING',
          description: 'One of: none, low, medium, high, very_high.',
        },
        defaultMessageNotifications: {
          type: 'STRING',
          description: 'One of: all_messages, only_mentions.',
        },
        explicitContentFilter: {
          type: 'STRING',
          description: 'One of: disabled, members_without_roles, all_members.',
        },
        afkChannel: {
          type: 'STRING',
          description: 'Voice channel name or ID for AFK users, or "none" to clear.',
        },
        afkTimeoutSeconds: {
          type: 'INTEGER',
          description: 'AFK timeout in seconds: 60, 300, 900, 1800, or 3600.',
        },
        systemChannel: {
          type: 'STRING',
          description: 'Text channel name or ID for system welcome/boost messages, or "none" to clear.',
        },
        reason: { type: 'STRING', description: 'Audit log reason.' },
      },
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.ManageGuild,
      ]);
      if (!permCheck.ok) return permCheck;

      const patch = {};
      if (args.name !== undefined) {
        const trimmed = String(args.name).trim();
        if (trimmed.length < 2 || trimmed.length > 100) {
          return { ok: false, reason: 'Server name must be between 2 and 100 characters.' };
        }
        patch.name = trimmed;
      }

      if (args.description !== undefined) {
        patch.description = args.description === '' ? null : String(args.description);
      }

      if (args.iconUrl !== undefined) {
        if (args.iconUrl === '' || args.iconUrl.toLowerCase() === 'none') {
          patch.icon = null;
        } else if (!/^https?:\/\//i.test(args.iconUrl)) {
          return { ok: false, reason: 'iconUrl must be a valid HTTP/HTTPS image URL.' };
        } else {
          patch.icon = args.iconUrl;
        }
      }

      if (args.verificationLevel !== undefined) {
        const key = String(args.verificationLevel).toLowerCase().replace(/[\s-]+/g, '_');
        if (!Object.hasOwn(VERIFICATION_MAP, key)) {
          return {
            ok: false,
            reason: `Invalid verificationLevel "${args.verificationLevel}". Use: none, low, medium, high, very_high.`,
          };
        }
        patch.verificationLevel = VERIFICATION_MAP[key];
      }

      if (args.defaultMessageNotifications !== undefined) {
        const key = String(args.defaultMessageNotifications).toLowerCase().replace(/[\s-]+/g, '_');
        if (!Object.hasOwn(NOTIFICATIONS_MAP, key)) {
          return {
            ok: false,
            reason: `Invalid defaultMessageNotifications "${args.defaultMessageNotifications}". Use: all_messages or only_mentions.`,
          };
        }
        patch.defaultMessageNotifications = NOTIFICATIONS_MAP[key];
      }

      if (args.explicitContentFilter !== undefined) {
        const key = String(args.explicitContentFilter).toLowerCase().replace(/[\s-]+/g, '_');
        if (!Object.hasOwn(EXPLICIT_FILTER_MAP, key)) {
          return {
            ok: false,
            reason: `Invalid explicitContentFilter "${args.explicitContentFilter}". Use: disabled, members_without_roles, all_members.`,
          };
        }
        patch.explicitContentFilter = EXPLICIT_FILTER_MAP[key];
      }

      if (args.afkChannel !== undefined) {
        if (String(args.afkChannel).toLowerCase() === 'none') {
          patch.afkChannel = null;
        } else {
          const chRes = await resolveChannel(ctx.guild, args.afkChannel);
          if (!chRes.ok) return chRes;
          patch.afkChannel = chRes.channel.id;
        }
      }

      if (args.afkTimeoutSeconds !== undefined) {
        const allowed = [60, 300, 900, 1800, 3600];
        if (!allowed.includes(Number(args.afkTimeoutSeconds))) {
          return {
            ok: false,
            reason: `afkTimeoutSeconds must be one of: ${allowed.join(', ')}.`,
          };
        }
        patch.afkTimeout = Number(args.afkTimeoutSeconds);
      }

      if (args.systemChannel !== undefined) {
        if (String(args.systemChannel).toLowerCase() === 'none') {
          patch.systemChannel = null;
        } else {
          const chRes = await resolveChannel(ctx.guild, args.systemChannel);
          if (!chRes.ok) return chRes;
          patch.systemChannel = chRes.channel.id;
        }
      }

      if (Object.keys(patch).length === 0) {
        return { ok: false, reason: 'No server setting changes were provided.' };
      }

      return { ok: true, resolved: { patch } };
    },
    async execute(args, ctx, resolved) {
      const { guild } = ctx;
      const reason = args.reason || `AI Admin request by ${ctx.userId}`;
      const updated = await guild.edit({ ...resolved.patch, reason });

      return {
        ok: true,
        server: {
          id: updated.id,
          name: updated.name,
          description: updated.description || null,
          verificationLevel: GuildVerificationLevel[updated.verificationLevel],
          defaultMessageNotifications:
            GuildDefaultMessageNotifications[updated.defaultMessageNotifications],
          explicitContentFilter:
            GuildExplicitContentFilter[updated.explicitContentFilter],
          afkChannelId: updated.afkChannelId,
          afkTimeout: updated.afkTimeout,
          systemChannelId: updated.systemChannelId,
        },
      };
    },
  },

  {
    name: 'get_audit_logs',
    description:
      'View recent Discord server audit logs and/or the AI bot internal administrative audit log.',
    parameters: {
      type: 'OBJECT',
      properties: {
        source: {
          type: 'STRING',
          description: 'One of: discord, bot, both (default: both).',
        },
        limit: {
          type: 'INTEGER',
          description: 'Number of entries to retrieve (1-25, default: 10).',
        },
      },
    },
    async execute(args, ctx) {
      const source = (args.source || 'both').toLowerCase();
      const limit = Math.max(1, Math.min(Number(args.limit) || 10, 25));
      const result = { ok: true };

      if (source === 'discord' || source === 'both') {
        const permCheck = await checkBotPermissions(ctx.guild, [
          PermissionFlagsBits.ViewAuditLog,
        ]);
        if (!permCheck.ok) {
          result.discordAuditError = permCheck.reason;
        } else {
          const logs = await ctx.guild.fetchAuditLogs({ limit });
          result.discordAuditLogs = Array.from(logs.entries.values()).map((entry) => ({
            id: entry.id,
            action: entry.action,
            executor: entry.executor?.tag || entry.executorId || 'Unknown',
            targetId: entry.targetId || null,
            reason: entry.reason || null,
            createdAt: entry.createdAt?.toISOString() || null,
          }));
        }
      }

      if (source === 'bot' || source === 'both') {
        result.botAuditLogs = ctx.auditLog
          ? ctx.auditLog.getRecent({ guildId: ctx.guild.id, limit })
          : [];
      }

      return result;
    },
  },

  {
    name: 'list_bans',
    description: 'List banned users in the Discord server along with their ban reasons.',
    parameters: {
      type: 'OBJECT',
      properties: {
        limit: {
          type: 'INTEGER',
          description: 'Max number of bans to return (1-100, default: 25).',
        },
      },
    },
    async validate(_args, ctx) {
      return checkBotPermissions(ctx.guild, [PermissionFlagsBits.BanMembers]);
    },
    async execute(args, ctx) {
      const limit = Math.max(1, Math.min(Number(args.limit) || 25, 100));
      const bans = await ctx.guild.bans.fetch({ limit });
      return {
        ok: true,
        count: bans.size,
        bans: Array.from(bans.values()).map((ban) => ({
          userId: ban.user.id,
          username: ban.user.username,
          tag: ban.user.tag,
          reason: ban.reason || null,
        })),
      };
    },
  },

  {
    name: 'manage_invites',
    description: 'List server invites, create a new invite for a channel, or delete an invite code.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operation: {
          type: 'STRING',
          description: 'One of: list, create, delete.',
        },
        channel: {
          type: 'STRING',
          description: 'Channel name or ID (required for create; defaults to current channel if omitted).',
        },
        inviteCode: {
          type: 'STRING',
          description: 'Invite code (required for delete).',
        },
        maxAgeSeconds: {
          type: 'INTEGER',
          description: 'Invite lifetime in seconds (0 = never expires, default 86400).',
        },
        maxUses: {
          type: 'INTEGER',
          description: 'Max number of uses (0 = unlimited, default 0).',
        },
        temporary: {
          type: 'BOOLEAN',
          description: 'Grant temporary membership until disconnect.',
        },
      },
      required: ['operation'],
    },
    async validate(args, ctx) {
      const op = String(args.operation || '').toLowerCase();
      if (!['list', 'create', 'delete'].includes(op)) {
        return { ok: false, reason: 'operation must be list, create, or delete.' };
      }

      if (op === 'list' || op === 'delete') {
        const perm = await checkBotPermissions(ctx.guild, [PermissionFlagsBits.ManageGuild]);
        if (!perm.ok) return perm;
        if (op === 'delete' && !args.inviteCode) {
          return { ok: false, reason: 'inviteCode is required to delete an invite.' };
        }
        return { ok: true, resolved: { op } };
      }

      const targetQuery = args.channel || ctx.channel?.id;
      const chRes = await resolveChannel(ctx.guild, targetQuery, { excludeCategories: true });
      if (!chRes.ok) return chRes;

      const perm = await checkBotPermissions(
        ctx.guild,
        [PermissionFlagsBits.CreateInstantInvite],
        chRes.channel
      );
      if (!perm.ok) return perm;

      return { ok: true, resolved: { op, channel: chRes.channel } };
    },
    async execute(args, ctx, resolved) {
      if (resolved.op === 'list') {
        const invites = await ctx.guild.invites.fetch();
        return {
          ok: true,
          count: invites.size,
          invites: Array.from(invites.values()).map((inv) => ({
            code: inv.code,
            url: inv.url,
            channelName: inv.channel?.name || null,
            uses: inv.uses ?? 0,
            maxUses: inv.maxUses ?? 0,
            inviter: inv.inviter?.tag || null,
            expiresAt: inv.expiresAt?.toISOString() || null,
          })),
        };
      }

      if (resolved.op === 'create') {
        const invite = await resolved.channel.createInvite({
          maxAge: args.maxAgeSeconds ?? 86400,
          maxUses: args.maxUses ?? 0,
          temporary: Boolean(args.temporary),
          reason: `AI Admin request by ${ctx.userId}`,
        });
        return {
          ok: true,
          invite: {
            code: invite.code,
            url: invite.url,
            channelId: invite.channelId,
            channelName: resolved.channel.name,
            maxAge: invite.maxAge,
            maxUses: invite.maxUses,
          },
        };
      }

      const code = String(args.inviteCode).replace(/^https?:\/\/discord\.gg\//i, '').trim();
      const deleted = await ctx.guild.invites.delete(
        code,
        `AI Admin request by ${ctx.userId}`
      );
      return {
        ok: true,
        deletedCode: deleted?.code || code,
      };
    },
  },
];
