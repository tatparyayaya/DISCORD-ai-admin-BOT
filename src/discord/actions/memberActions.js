import { PermissionFlagsBits } from 'discord.js';
import {
  checkBotPermissions,
  checkMemberHierarchy,
} from '../../security/permissions.js';
import {
  ensureMembersLoaded,
  extractSnowflake,
  resolveMember,
  resolveRole,
} from '../resolvers.js';

export const memberActions = [
  {
    name: 'find_members',
    description:
      'Find and list server members by name query, by having no roles ("noRolesOnly: true"), by having a specific role, bots only, humans only, or currently timed-out members.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'Optional name/username/nickname substring.' },
        noRolesOnly: {
          type: 'BOOLEAN',
          description: 'If true, returns members who have no roles besides @everyone.',
        },
        role: { type: 'STRING', description: 'Filter to members who have this role name or ID.' },
        botsOnly: { type: 'BOOLEAN', description: 'Only return bot accounts.' },
        humansOnly: { type: 'BOOLEAN', description: 'Exclude bot accounts.' },
        timedOutOnly: { type: 'BOOLEAN', description: 'Only return currently timed-out members.' },
        limit: { type: 'INTEGER', description: 'Max members to return (1-100, default: 50).' },
      },
    },
    async execute(args, ctx) {
      let members = await ensureMembersLoaded(ctx.guild);

      if (args.noRolesOnly) {
        members = members.filter(
          (m) =>
            Array.from(m.roles?.cache?.values() || []).filter(
              (r) => r.id !== ctx.guild.id
            ).length === 0
        );
      }

      if (args.role) {
        const roleRes = await resolveRole(ctx.guild, args.role);
        if (!roleRes.ok) return roleRes;
        members = members.filter((m) => Boolean(m.roles?.cache?.has(roleRes.role.id)));
      }

      if (args.botsOnly) {
        members = members.filter((m) => Boolean(m.user?.bot));
      } else if (args.humansOnly) {
        members = members.filter((m) => !m.user?.bot);
      }

      if (args.timedOutOnly) {
        const now = Date.now();
        members = members.filter(
          (m) => m.communicationDisabledUntilTimestamp && m.communicationDisabledUntilTimestamp > now
        );
      }

      if (args.query) {
        const q = String(args.query).trim().replace(/^@/, '').toLowerCase();
        members = members.filter((m) =>
          [m.user?.username, m.user?.globalName, m.displayName, m.nickname]
            .filter(Boolean)
            .some((field) => field.toLowerCase().includes(q))
        );
      }

      const limit = Math.max(1, Math.min(Number(args.limit) || 50, 100));
      const totalMatched = members.length;
      const sliced = members.slice(0, limit);

      if (sliced.length === 1) {
        ctx.remember?.({
          lastReferencedMember: {
            id: sliced[0].id,
            displayName: sliced[0].displayName,
            username: sliced[0].user?.username,
          },
        });
      }

      return {
        ok: true,
        totalMatched,
        returnedCount: sliced.length,
        members: sliced.map((m) => ({
          id: m.id,
          username: m.user?.username || null,
          displayName: m.displayName,
          bot: Boolean(m.user?.bot),
          roles: Array.from(m.roles?.cache?.values() || [])
            .filter((r) => r.id !== ctx.guild.id)
            .map((r) => r.name),
          joinedAt: m.joinedAt?.toISOString() || null,
        })),
      };
    },
  },

  {
    name: 'get_member_info',
    description:
      'View detailed profile, roles, join date, timeout status, voice channel, and server permissions for a specific member.',
    parameters: {
      type: 'OBJECT',
      properties: {
        member: { type: 'STRING', description: 'Member name, @mention, or ID.' },
      },
      required: ['member'],
    },
    async validate(args, ctx) {
      return resolveMember(ctx.guild, args.member);
    },
    async execute(_args, ctx, resolved) {
      const m = resolved.member;
      const roles = Array.from(m.roles?.cache?.values() || [])
        .filter((r) => r.id !== ctx.guild.id)
        .sort((a, b) => b.position - a.position)
        .map((r) => ({ id: r.id, name: r.name }));

      ctx.remember?.({
        lastReferencedMember: {
          id: m.id,
          displayName: m.displayName,
          username: m.user?.username,
        },
      });

      return {
        ok: true,
        member: {
          id: m.id,
          mention: `<@${m.id}>`,
          username: m.user?.username,
          globalName: m.user?.globalName || null,
          displayName: m.displayName,
          nickname: m.nickname || null,
          bot: Boolean(m.user?.bot),
          isServerOwner: m.id === ctx.guild.ownerId,
          joinedAt: m.joinedAt?.toISOString() || null,
          accountCreatedAt: m.user?.createdAt?.toISOString() || null,
          timedOutUntil: m.communicationDisabledUntil?.toISOString() || null,
          voiceChannel: m.voice?.channel ? { id: m.voice.channel.id, name: m.voice.channel.name } : null,
          roles,
          permissions: m.permissions?.toArray() || [],
        },
      };
    },
  },

  {
    name: 'set_member_nickname',
    description: 'Change or clear a member’s nickname on this server.',
    parameters: {
      type: 'OBJECT',
      properties: {
        member: { type: 'STRING', description: 'Member name, @mention, or ID.' },
        nickname: { type: 'STRING', description: 'New nickname (empty string clears nickname).' },
        reason: { type: 'STRING', description: 'Audit log reason.' },
      },
      required: ['member', 'nickname'],
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.ManageNicknames,
      ]);
      if (!permCheck.ok) return permCheck;

      const mRes = await resolveMember(ctx.guild, args.member);
      if (!mRes.ok) return mRes;

      const hier = await checkMemberHierarchy(ctx.guild, mRes.member, 'change nickname for');
      if (!hier.ok) return hier;

      return { ok: true, resolved: { member: mRes.member } };
    },
    async execute(args, ctx, resolved) {
      const nextNick = args.nickname === '' ? null : String(args.nickname).slice(0, 32);
      const updated = await resolved.member.setNickname(
        nextNick,
        args.reason || `AI Admin nickname change by ${ctx.userId}`
      );
      return {
        ok: true,
        member: {
          id: updated.id,
          username: updated.user?.username,
          nickname: updated.nickname || null,
          displayName: updated.displayName,
        },
      };
    },
  },

  {
    name: 'timeout_member',
    description:
      'Timeout (mute communication for) a server member for a duration between 1 minute and 28 days (40320 minutes).',
    parameters: {
      type: 'OBJECT',
      properties: {
        member: { type: 'STRING', description: 'Member name, @mention, or ID.' },
        durationMinutes: {
          type: 'INTEGER',
          description: 'Timeout duration in minutes (1 to 40320, max 28 days per Discord API).',
        },
        reason: { type: 'STRING', description: 'Reason for timeout.' },
      },
      required: ['member', 'durationMinutes'],
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.ModerateMembers,
      ]);
      if (!permCheck.ok) return permCheck;

      const mins = Number(args.durationMinutes);
      if (!Number.isFinite(mins) || mins < 1 || mins > 40320) {
        return {
          ok: false,
          reason: 'Timeout duration must be between 1 minute and 40320 minutes (28 days).',
        };
      }

      const mRes = await resolveMember(ctx.guild, args.member);
      if (!mRes.ok) return mRes;

      const hier = await checkMemberHierarchy(ctx.guild, mRes.member, 'timeout');
      if (!hier.ok) return hier;

      return { ok: true, resolved: { member: mRes.member, durationMs: Math.round(mins * 60_000) } };
    },
    async execute(args, ctx, resolved) {
      const updated = await resolved.member.timeout(
        resolved.durationMs,
        args.reason || `AI Admin timeout by ${ctx.userId}`
      );
      return {
        ok: true,
        member: {
          id: updated.id,
          displayName: updated.displayName,
          timedOutUntil: updated.communicationDisabledUntil?.toISOString() || null,
        },
      };
    },
  },

  {
    name: 'remove_timeout',
    description: 'Remove an active timeout from a server member.',
    parameters: {
      type: 'OBJECT',
      properties: {
        member: { type: 'STRING', description: 'Member name, @mention, or ID.' },
        reason: { type: 'STRING', description: 'Audit log reason.' },
      },
      required: ['member'],
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.ModerateMembers,
      ]);
      if (!permCheck.ok) return permCheck;

      const mRes = await resolveMember(ctx.guild, args.member);
      if (!mRes.ok) return mRes;

      const hier = await checkMemberHierarchy(ctx.guild, mRes.member, 'remove timeout for');
      if (!hier.ok) return hier;

      return { ok: true, resolved: { member: mRes.member } };
    },
    async execute(args, ctx, resolved) {
      const updated = await resolved.member.timeout(
        null,
        args.reason || `AI Admin timeout removal by ${ctx.userId}`
      );
      return {
        ok: true,
        member: {
          id: updated.id,
          displayName: updated.displayName,
          timedOutUntil: null,
        },
      };
    },
  },

  {
    name: 'kick_member',
    description:
      'Kick a member from the Discord server. Destructive moderation action — always requires owner confirmation.',
    parameters: {
      type: 'OBJECT',
      properties: {
        member: { type: 'STRING', description: 'Member name, @mention, or ID.' },
        reason: { type: 'STRING', description: 'Reason for kick.' },
      },
      required: ['member'],
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.KickMembers,
      ]);
      if (!permCheck.ok) return permCheck;

      const mRes = await resolveMember(ctx.guild, args.member);
      if (!mRes.ok) return mRes;

      const hier = await checkMemberHierarchy(ctx.guild, mRes.member, 'kick');
      if (!hier.ok) return hier;

      return { ok: true, resolved: { member: mRes.member } };
    },
    isDangerous(args, resolved) {
      const m = resolved.member;
      return {
        dangerous: true,
        summary: `Kick **${m.displayName}** (${m.user?.tag || m.id}) from the server`,
        details: args.reason ? [`Reason: ${args.reason}`] : ['No reason specified.'],
      };
    },
    async execute(args, ctx, resolved) {
      const m = resolved.member;
      const snapshot = { id: m.id, displayName: m.displayName, username: m.user?.username };
      await m.kick(args.reason || `AI Admin confirmed kick by ${ctx.userId}`);
      return { ok: true, kicked: snapshot };
    },
  },

  {
    name: 'ban_member',
    description:
      'Ban a member (or Discord user ID) from the server. Destructive moderation action — always requires owner confirmation.',
    parameters: {
      type: 'OBJECT',
      properties: {
        member: { type: 'STRING', description: 'Member name, @mention, or Discord User ID.' },
        deleteMessageSeconds: {
          type: 'INTEGER',
          description: 'Delete recent messages from user (0 to 604800 seconds / 7 days).',
        },
        reason: { type: 'STRING', description: 'Reason for ban.' },
      },
      required: ['member'],
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.BanMembers,
      ]);
      if (!permCheck.ok) return permCheck;

      const mRes = await resolveMember(ctx.guild, args.member);
      if (mRes.ok) {
        const hier = await checkMemberHierarchy(ctx.guild, mRes.member, 'ban');
        if (!hier.ok) return hier;
        return { ok: true, resolved: { targetId: mRes.member.id, member: mRes.member } };
      }

      // Allow banning an arbitrary Discord user ID even if not currently in guild
      const rawId = extractSnowflake(args.member);
      if (rawId && mRes.status === 'NOT_FOUND') {
        if (rawId === ctx.guild.ownerId) {
          return { ok: false, reason: 'Cannot ban the Server Owner.' };
        }
        return { ok: true, resolved: { targetId: rawId, member: null } };
      }

      return mRes;
    },
    isDangerous(args, resolved) {
      const label = resolved.member
        ? `**${resolved.member.displayName}** (${resolved.member.user?.tag || resolved.targetId})`
        : `User ID \`${resolved.targetId}\``;
      return {
        dangerous: true,
        summary: `Ban ${label} from the server`,
        details: [
          args.reason ? `Reason: ${args.reason}` : 'No reason specified.',
          args.deleteMessageSeconds
            ? `Delete message history: ${args.deleteMessageSeconds}s`
            : 'Message history: preserved',
        ],
      };
    },
    async execute(args, ctx, resolved) {
      const deleteMessageSeconds = Math.max(
        0,
        Math.min(Number(args.deleteMessageSeconds) || 0, 604800)
      );
      await ctx.guild.members.ban(resolved.targetId, {
        deleteMessageSeconds,
        reason: args.reason || `AI Admin confirmed ban by ${ctx.userId}`,
      });
      return {
        ok: true,
        bannedUserId: resolved.targetId,
        displayName: resolved.member?.displayName || null,
      };
    },
  },

  {
    name: 'unban_member',
    description: 'Unban a previously banned user by Discord User ID or username.',
    parameters: {
      type: 'OBJECT',
      properties: {
        user: { type: 'STRING', description: 'User ID or username from the ban list.' },
        reason: { type: 'STRING', description: 'Audit log reason.' },
      },
      required: ['user'],
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.BanMembers,
      ]);
      if (!permCheck.ok) return permCheck;

      const rawId = extractSnowflake(args.user);
      const bans = await ctx.guild.bans.fetch();

      if (rawId) {
        const found = bans.get(rawId);
        if (!found) {
          return { ok: false, reason: `User ID ${rawId} is not currently banned.` };
        }
        return { ok: true, resolved: { user: found.user } };
      }

      const needle = String(args.user || '').trim().toLowerCase();
      const matches = Array.from(bans.values()).filter(
        (b) =>
          b.user.username.toLowerCase() === needle ||
          b.user.tag?.toLowerCase() === needle ||
          b.user.username.toLowerCase().includes(needle)
      );

      if (matches.length === 0) {
        return { ok: false, reason: `No banned user found matching "${args.user}".` };
      }
      if (matches.length > 1) {
        return {
          ok: false,
          status: 'AMBIGUOUS',
          candidates: matches.map((b) => ({ id: b.user.id, username: b.user.username })),
          reason: `Multiple banned users match "${args.user}". Specify the exact user ID.`,
        };
      }

      return { ok: true, resolved: { user: matches[0].user } };
    },
    async execute(args, ctx, resolved) {
      await ctx.guild.members.unban(
        resolved.user.id,
        args.reason || `AI Admin unban by ${ctx.userId}`
      );
      return {
        ok: true,
        unbanned: { id: resolved.user.id, username: resolved.user.username },
      };
    },
  },
];
