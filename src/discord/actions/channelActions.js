import {
  ChannelType,
  OverwriteType,
  PermissionFlagsBits,
} from 'discord.js';
import { checkBotPermissions } from '../../security/permissions.js';
import { resolvePermissions } from '../permissionsMap.js';
import {
  ensureChannelsLoaded,
  resolveChannel,
  resolveMember,
  resolveRole,
} from '../resolvers.js';

const CHANNEL_TYPE_MAP = {
  text: ChannelType.GuildText,
  voice: ChannelType.GuildVoice,
  announcement: ChannelType.GuildAnnouncement,
  news: ChannelType.GuildAnnouncement,
  category: ChannelType.GuildCategory,
  stage: ChannelType.GuildStageVoice,
  forum: ChannelType.GuildForum,
};

async function buildPrivateOverwrites(guild, allowedRoles = [], allowedMembers = []) {
  const overwrites = [
    {
      id: guild.id,
      type: OverwriteType.Role,
      deny: [PermissionFlagsBits.ViewChannel],
    },
  ];

  const botId = guild.client?.user?.id;
  if (botId) {
    overwrites.push({
      id: botId,
      type: OverwriteType.Member,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.Connect,
      ],
    });
  }

  for (const roleQuery of allowedRoles) {
    const res = await resolveRole(guild, roleQuery);
    if (!res.ok) return res;
    overwrites.push({
      id: res.role.id,
      type: OverwriteType.Role,
      allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.SendMessages],
    });
  }

  for (const memberQuery of allowedMembers) {
    const res = await resolveMember(guild, memberQuery);
    if (!res.ok) return res;
    overwrites.push({
      id: res.member.id,
      type: OverwriteType.Member,
      allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.SendMessages],
    });
  }

  return { ok: true, overwrites };
}

export const channelActions = [
  {
    name: 'list_channels',
    description:
      'List all channels and categories in the server, optionally filtered by channel type or parent category.',
    parameters: {
      type: 'OBJECT',
      properties: {
        type: {
          type: 'STRING',
          description: 'Filter: all, text, voice, announcement, category, stage, forum (default: all).',
        },
        category: {
          type: 'STRING',
          description: 'Optional category name or ID to filter channels inside it.',
        },
      },
    },
    async execute(args, ctx) {
      let channels = await ensureChannelsLoaded(ctx.guild);

      if (args.type && args.type.toLowerCase() !== 'all') {
        const targetType = CHANNEL_TYPE_MAP[args.type.toLowerCase()];
        if (targetType !== undefined) {
          channels = channels.filter((c) => c.type === targetType);
        }
      }

      if (args.category) {
        const catRes = await resolveChannel(ctx.guild, args.category, { onlyCategories: true });
        if (!catRes.ok) return catRes;
        channels = channels.filter((c) => c.parentId === catRes.channel.id);
      }

      channels.sort((a, b) => (a.rawPosition ?? a.position ?? 0) - (b.rawPosition ?? b.position ?? 0));

      return {
        ok: true,
        count: channels.length,
        channels: channels.map((c) => ({
          id: c.id,
          name: c.name,
          type: ChannelType[c.type] || String(c.type),
          parentId: c.parentId || null,
          parentName: c.parent?.name || null,
          position: c.position,
          topic: c.topic || null,
          userLimit: c.userLimit ?? null,
          nsfw: Boolean(c.nsfw),
        })),
      };
    },
  },

  {
    name: 'get_channel_info',
    description:
      'Get detailed information and permission overwrites for a specific channel or category.',
    parameters: {
      type: 'OBJECT',
      properties: {
        channel: { type: 'STRING', description: 'Channel or category name, <#id> mention, or ID.' },
      },
      required: ['channel'],
    },
    async validate(args, ctx) {
      return resolveChannel(ctx.guild, args.channel);
    },
    async execute(_args, ctx, resolved) {
      const ch = resolved.channel;
      const overwrites = Array.from(ch.permissionOverwrites?.cache?.values() || []).map((ow) => {
        const targetName =
          ow.type === OverwriteType.Role
            ? ctx.guild.roles.cache.get(ow.id)?.name || ow.id
            : ctx.guild.members.cache.get(ow.id)?.displayName || ow.id;
        return {
          id: ow.id,
          targetType: ow.type === OverwriteType.Role ? 'role' : 'member',
          targetName,
          allow: ow.allow.toArray(),
          deny: ow.deny.toArray(),
        };
      });

      return {
        ok: true,
        channel: {
          id: ch.id,
          name: ch.name,
          type: ChannelType[ch.type] || String(ch.type),
          parentId: ch.parentId || null,
          parentName: ch.parent?.name || null,
          topic: ch.topic || null,
          position: ch.position,
          rateLimitPerUser: ch.rateLimitPerUser ?? null,
          userLimit: ch.userLimit ?? null,
          bitrate: ch.bitrate ?? null,
          nsfw: Boolean(ch.nsfw),
          permissionOverwrites: overwrites,
        },
      };
    },
  },

  {
    name: 'create_channel',
    description:
      'Create a new Discord text, voice, announcement, category, stage, or forum channel. Supports private channels, parent category, topic, userLimit, and temporary auto-delete duration.',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING', description: 'Name for the new channel or category.' },
        type: {
          type: 'STRING',
          description: 'One of: text, voice, announcement, category, stage, forum (default: text).',
        },
        parentCategory: {
          type: 'STRING',
          description: 'Optional category name or ID to place the channel inside.',
        },
        topic: { type: 'STRING', description: 'Channel topic (text/announcement/forum).' },
        slowmodeSeconds: { type: 'INTEGER', description: 'Slowmode in seconds (0-21600).' },
        nsfw: { type: 'BOOLEAN', description: 'Whether the channel is NSFW.' },
        userLimit: { type: 'INTEGER', description: 'Max users for voice/stage channels (0-99).' },
        bitrateKbps: { type: 'INTEGER', description: 'Bitrate in kbps for voice/stage (8-96+ depending on boost).' },
        isPrivate: {
          type: 'BOOLEAN',
          description: 'If true, hides channel from @everyone and only allows allowedRoles/allowedMembers + bot.',
        },
        allowedRoles: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Role names or IDs allowed in a private channel.',
        },
        allowedMembers: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Member names or IDs allowed in a private channel.',
        },
        temporaryMinutes: {
          type: 'INTEGER',
          description: 'Optional auto-delete lifetime in minutes (1-1440) to create a temporary channel.',
        },
        reason: { type: 'STRING', description: 'Audit log reason.' },
      },
      required: ['name'],
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.ManageChannels,
      ]);
      if (!permCheck.ok) return permCheck;

      const typeKey = String(args.type || 'text').toLowerCase();
      const channelType = CHANNEL_TYPE_MAP[typeKey];
      if (channelType === undefined) {
        return {
          ok: false,
          reason: `Unsupported channel type "${args.type}". Use: text, voice, announcement, category, stage, or forum.`,
        };
      }

      if (
        channelType === ChannelType.GuildAnnouncement &&
        !ctx.guild.features?.includes('COMMUNITY')
      ) {
        return {
          ok: false,
          reason:
            'Announcement channels require Community features to be enabled on this Discord server.',
        };
      }

      let parentId;
      if (args.parentCategory && channelType !== ChannelType.GuildCategory) {
        const catRes = await resolveChannel(ctx.guild, args.parentCategory, {
          onlyCategories: true,
        });
        if (!catRes.ok) return catRes;
        parentId = catRes.channel.id;
      }

      let permissionOverwrites;
      if (args.isPrivate || (args.allowedRoles && args.allowedRoles.length > 0) || (args.allowedMembers && args.allowedMembers.length > 0)) {
        const owRes = await buildPrivateOverwrites(
          ctx.guild,
          args.allowedRoles || [],
          args.allowedMembers || []
        );
        if (!owRes.ok) return owRes;
        permissionOverwrites = owRes.overwrites;
      }

      return {
        ok: true,
        resolved: {
          channelType,
          parentId,
          permissionOverwrites,
        },
      };
    },
    async execute(args, ctx, resolved) {
      const options = {
        name: String(args.name).trim(),
        type: resolved.channelType,
        reason: args.reason || `AI Admin request by ${ctx.userId}`,
      };

      if (resolved.parentId) options.parent = resolved.parentId;
      if (args.topic !== undefined) options.topic = String(args.topic);
      if (args.slowmodeSeconds !== undefined) options.rateLimitPerUser = Number(args.slowmodeSeconds);
      if (args.nsfw !== undefined) options.nsfw = Boolean(args.nsfw);
      if (args.userLimit !== undefined) options.userLimit = Number(args.userLimit);
      if (args.bitrateKbps !== undefined) options.bitrate = Number(args.bitrateKbps) * 1000;
      if (resolved.permissionOverwrites) {
        options.permissionOverwrites = resolved.permissionOverwrites;
      }

      const created = await ctx.guild.channels.create(options);

      let temporaryExpiresAt = null;
      if (args.temporaryMinutes && ctx.tempChannels) {
        const scheduled = ctx.tempChannels.schedule(
          created,
          Number(args.temporaryMinutes)
        );
        temporaryExpiresAt = new Date(scheduled.expiresAt).toISOString();
      }

      if (created.type === ChannelType.GuildCategory) {
        ctx.remember?.({
          lastCreatedCategory: { id: created.id, name: created.name },
          lastReferencedChannel: { id: created.id, name: created.name, type: 'category' },
        });
      } else {
        ctx.remember?.({
          lastCreatedChannel: { id: created.id, name: created.name, type: ChannelType[created.type] },
          lastReferencedChannel: { id: created.id, name: created.name, type: ChannelType[created.type] },
        });
      }

      return {
        ok: true,
        channel: {
          id: created.id,
          name: created.name,
          type: ChannelType[created.type] || String(created.type),
          parentId: created.parentId || null,
          parentName: created.parent?.name || null,
          isPrivate: Boolean(resolved.permissionOverwrites),
          temporaryExpiresAt,
        },
      };
    },
  },

  {
    name: 'create_multiple_channels',
    description:
      'Create multiple channels in one batch (for example: "Create 10 voice channels with sequential names" or a list of channel names), optionally inside a category.',
    parameters: {
      type: 'OBJECT',
      properties: {
        count: {
          type: 'INTEGER',
          description: 'Number of sequential channels to create (1-25) when names array is not supplied.',
        },
        namePrefix: {
          type: 'STRING',
          description: 'Prefix for sequential names, e.g. "Voice" -> "Voice 1", "Voice 2"...',
        },
        startNumber: {
          type: 'INTEGER',
          description: 'Starting index for sequential names (default: 1).',
        },
        names: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Explicit list of channel names to create (max 25).',
        },
        type: {
          type: 'STRING',
          description: 'One of: text, voice, announcement, category, stage, forum (default: text).',
        },
        parentCategory: {
          type: 'STRING',
          description: 'Optional parent category name or ID.',
        },
        userLimit: { type: 'INTEGER', description: 'Optional voice user limit.' },
        isPrivate: { type: 'BOOLEAN', description: 'Whether channels should be private.' },
        allowedRoles: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Allowed role names/IDs when isPrivate is true.',
        },
      },
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.ManageChannels,
      ]);
      if (!permCheck.ok) return permCheck;

      const typeKey = String(args.type || 'text').toLowerCase();
      const channelType = CHANNEL_TYPE_MAP[typeKey];
      if (channelType === undefined) {
        return { ok: false, reason: `Unsupported channel type "${args.type}".` };
      }

      let targetNames = [];
      if (Array.isArray(args.names) && args.names.length > 0) {
        targetNames = args.names.map((n) => String(n).trim()).filter(Boolean);
      } else {
        const count = Number(args.count);
        if (!Number.isInteger(count) || count < 1 || count > 25) {
          return {
            ok: false,
            reason: 'Provide either a "names" array or a "count" between 1 and 25.',
          };
        }
        const prefix = (args.namePrefix || (typeKey === 'voice' ? 'Voice' : 'channel')).trim();
        const start = Number.isInteger(args.startNumber) ? args.startNumber : 1;
        const separator = typeKey === 'voice' ? ' ' : '-';
        for (let i = 0; i < count; i++) {
          targetNames.push(`${prefix}${separator}${start + i}`);
        }
      }

      if (targetNames.length > 25) {
        return { ok: false, reason: 'Batch creation is limited to 25 channels per request.' };
      }

      let parentId;
      if (args.parentCategory && channelType !== ChannelType.GuildCategory) {
        const catRes = await resolveChannel(ctx.guild, args.parentCategory, {
          onlyCategories: true,
        });
        if (!catRes.ok) return catRes;
        parentId = catRes.channel.id;
      }

      let permissionOverwrites;
      if (args.isPrivate || (args.allowedRoles && args.allowedRoles.length > 0)) {
        const owRes = await buildPrivateOverwrites(ctx.guild, args.allowedRoles || [], []);
        if (!owRes.ok) return owRes;
        permissionOverwrites = owRes.overwrites;
      }

      return {
        ok: true,
        resolved: { channelType, targetNames, parentId, permissionOverwrites },
      };
    },
    async execute(args, ctx, resolved) {
      const created = [];
      const failed = [];

      for (const name of resolved.targetNames) {
        try {
          const options = {
            name,
            type: resolved.channelType,
            reason: `AI Admin batch channel create by ${ctx.userId}`,
          };
          if (resolved.parentId) options.parent = resolved.parentId;
          if (args.userLimit !== undefined) options.userLimit = Number(args.userLimit);
          if (resolved.permissionOverwrites) {
            options.permissionOverwrites = resolved.permissionOverwrites;
          }
          const ch = await ctx.guild.channels.create(options);
          created.push({ id: ch.id, name: ch.name, type: ChannelType[ch.type] });
        } catch (err) {
          failed.push({ name, error: err.message });
        }
      }

      if (created.length > 0) {
        const last = created[created.length - 1];
        ctx.remember?.({ lastCreatedChannel: last, lastReferencedChannel: last });
      }

      return {
        ok: created.length > 0,
        createdCount: created.length,
        created,
        failed,
      };
    },
  },

  {
    name: 'edit_channel',
    description:
      'Edit an existing channel or category: rename, change topic, move to a category, change position, slowmode, NSFW, voice userLimit, or bitrate.',
    parameters: {
      type: 'OBJECT',
      properties: {
        channel: { type: 'STRING', description: 'Target channel or category name, <#id>, or ID.' },
        name: { type: 'STRING', description: 'New name.' },
        topic: { type: 'STRING', description: 'New topic (empty string clears topic).' },
        parentCategory: {
          type: 'STRING',
          description: 'New parent category name/ID, or "none" to move out of any category.',
        },
        position: { type: 'INTEGER', description: 'New zero-based position.' },
        slowmodeSeconds: { type: 'INTEGER', description: 'Slowmode in seconds (0-21600).' },
        nsfw: { type: 'BOOLEAN', description: 'NSFW flag.' },
        userLimit: { type: 'INTEGER', description: 'Voice user limit (0 for unlimited).' },
        bitrateKbps: { type: 'INTEGER', description: 'Voice bitrate in kbps.' },
        reason: { type: 'STRING', description: 'Audit log reason.' },
      },
      required: ['channel'],
    },
    async validate(args, ctx) {
      const chRes = await resolveChannel(ctx.guild, args.channel);
      if (!chRes.ok) return chRes;

      const permCheck = await checkBotPermissions(
        ctx.guild,
        [PermissionFlagsBits.ManageChannels],
        chRes.channel
      );
      if (!permCheck.ok) return permCheck;

      const patch = {};
      if (args.name !== undefined) patch.name = String(args.name).trim();
      if (args.topic !== undefined) patch.topic = args.topic === '' ? null : String(args.topic);
      if (args.position !== undefined) patch.position = Number(args.position);
      if (args.slowmodeSeconds !== undefined) patch.rateLimitPerUser = Number(args.slowmodeSeconds);
      if (args.nsfw !== undefined) patch.nsfw = Boolean(args.nsfw);
      if (args.userLimit !== undefined) patch.userLimit = Number(args.userLimit);
      if (args.bitrateKbps !== undefined) patch.bitrate = Number(args.bitrateKbps) * 1000;

      if (args.parentCategory !== undefined) {
        if (String(args.parentCategory).toLowerCase() === 'none') {
          patch.parent = null;
        } else {
          const catRes = await resolveChannel(ctx.guild, args.parentCategory, {
            onlyCategories: true,
          });
          if (!catRes.ok) return catRes;
          patch.parent = catRes.channel.id;
        }
      }

      if (Object.keys(patch).length === 0) {
        return { ok: false, reason: 'No channel edits were specified.' };
      }

      return { ok: true, resolved: { channel: chRes.channel, patch } };
    },
    async execute(args, ctx, resolved) {
      const updated = await resolved.channel.edit({
        ...resolved.patch,
        reason: args.reason || `AI Admin request by ${ctx.userId}`,
      });

      ctx.remember?.({
        lastReferencedChannel: {
          id: updated.id,
          name: updated.name,
          type: ChannelType[updated.type],
        },
      });

      return {
        ok: true,
        channel: {
          id: updated.id,
          name: updated.name,
          type: ChannelType[updated.type],
          parentId: updated.parentId || null,
          parentName: updated.parent?.name || null,
          topic: updated.topic || null,
          position: updated.position,
          userLimit: updated.userLimit ?? null,
        },
      };
    },
  },

  {
    name: 'move_channels_to_category',
    description:
      'Move multiple channels into a target category (either an explicit list of channels or channels whose name matches a pattern, e.g., all gaming channels).',
    parameters: {
      type: 'OBJECT',
      properties: {
        category: { type: 'STRING', description: 'Target category name or ID.' },
        channels: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Optional list of channel names/IDs to move.',
        },
        nameContains: {
          type: 'STRING',
          description: 'Optional substring to match channel names (case-insensitive), e.g., "gaming".',
        },
        lockPermissionsToCategory: {
          type: 'BOOLEAN',
          description: 'Whether moved channels should sync permissions with the category (default: false).',
        },
      },
      required: ['category'],
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.ManageChannels,
      ]);
      if (!permCheck.ok) return permCheck;

      const catRes = await resolveChannel(ctx.guild, args.category, { onlyCategories: true });
      if (!catRes.ok) return catRes;

      const targets = [];
      if (Array.isArray(args.channels) && args.channels.length > 0) {
        for (const query of args.channels) {
          const chRes = await resolveChannel(ctx.guild, query, { excludeCategories: true });
          if (!chRes.ok) return chRes;
          targets.push(chRes.channel);
        }
      } else if (args.nameContains) {
        const needle = String(args.nameContains).trim().toLowerCase();
        const all = await ensureChannelsLoaded(ctx.guild);
        for (const ch of all) {
          if (
            ch.type !== ChannelType.GuildCategory &&
            ch.name.toLowerCase().includes(needle)
          ) {
            targets.push(ch);
          }
        }
      } else {
        return {
          ok: false,
          reason: 'Provide either "channels" array or "nameContains" pattern.',
        };
      }

      if (targets.length === 0) {
        return { ok: false, reason: 'No matching channels were found to move.' };
      }

      return { ok: true, resolved: { category: catRes.channel, targets } };
    },
    async execute(args, ctx, resolved) {
      const moved = [];
      const failed = [];
      const sync = Boolean(args.lockPermissionsToCategory);

      for (const ch of resolved.targets) {
        try {
          await ch.setParent(resolved.category.id, {
            lockPermissions: sync,
            reason: `AI Admin move to category by ${ctx.userId}`,
          });
          moved.push({ id: ch.id, name: ch.name });
        } catch (err) {
          failed.push({ id: ch.id, name: ch.name, error: err.message });
        }
      }

      return {
        ok: moved.length > 0,
        category: { id: resolved.category.id, name: resolved.category.name },
        movedCount: moved.length,
        moved,
        failed,
      };
    },
  },

  {
    name: 'reorder_channels',
    description: 'Reorder channels by supplying them in the desired top-to-bottom order.',
    parameters: {
      type: 'OBJECT',
      properties: {
        channelsInOrder: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Channel names or IDs ordered from top (position 0) to bottom.',
        },
        startPosition: {
          type: 'INTEGER',
          description: 'Starting position index (default: 0).',
        },
      },
      required: ['channelsInOrder'],
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.ManageChannels,
      ]);
      if (!permCheck.ok) return permCheck;

      if (!Array.isArray(args.channelsInOrder) || args.channelsInOrder.length === 0) {
        return { ok: false, reason: 'channelsInOrder must be a non-empty array.' };
      }

      const resolvedChannels = [];
      for (const query of args.channelsInOrder) {
        const chRes = await resolveChannel(ctx.guild, query);
        if (!chRes.ok) return chRes;
        resolvedChannels.push(chRes.channel);
      }

      return { ok: true, resolved: { resolvedChannels } };
    },
    async execute(args, ctx, resolved) {
      const start = Number.isInteger(args.startPosition) ? args.startPosition : 0;
      const positions = resolved.resolvedChannels.map((ch, idx) => ({
        channel: ch.id,
        position: start + idx,
      }));
      await ctx.guild.channels.setPositions(positions);
      return {
        ok: true,
        reordered: resolved.resolvedChannels.map((ch, idx) => ({
          id: ch.id,
          name: ch.name,
          position: start + idx,
        })),
      };
    },
  },

  {
    name: 'lock_unlock_channel',
    description:
      'Lock or unlock a channel so @everyone (or a specified role) cannot or can send messages / connect to voice.',
    parameters: {
      type: 'OBJECT',
      properties: {
        channel: { type: 'STRING', description: 'Channel name, <#id>, or ID.' },
        locked: { type: 'BOOLEAN', description: 'true to lock, false to unlock.' },
        role: { type: 'STRING', description: 'Optional role name/ID (defaults to @everyone).' },
        reason: { type: 'STRING', description: 'Optional reason.' },
      },
      required: ['channel', 'locked'],
    },
    async validate(args, ctx) {
      const chRes = await resolveChannel(ctx.guild, args.channel);
      if (!chRes.ok) return chRes;

      const permCheck = await checkBotPermissions(
        ctx.guild,
        [PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles],
        chRes.channel
      );
      if (!permCheck.ok) return permCheck;

      let targetRole = ctx.guild.roles.everyone;
      if (args.role) {
        const roleRes = await resolveRole(ctx.guild, args.role);
        if (!roleRes.ok) return roleRes;
        targetRole = roleRes.role;
      }

      return { ok: true, resolved: { channel: chRes.channel, targetRole } };
    },
    async execute(args, ctx, resolved) {
      const { channel, targetRole } = resolved;
      const locked = Boolean(args.locked);
      const isVoice =
        channel.type === ChannelType.GuildVoice ||
        channel.type === ChannelType.GuildStageVoice;

      const overwritePatch = isVoice
        ? { Connect: locked ? false : null }
        : {
            SendMessages: locked ? false : null,
            SendMessagesInThreads: locked ? false : null,
            CreatePublicThreads: locked ? false : null,
            CreatePrivateThreads: locked ? false : null,
          };

      await channel.permissionOverwrites.edit(targetRole.id, overwritePatch, {
        reason: args.reason || `AI Admin ${locked ? 'lock' : 'unlock'} by ${ctx.userId}`,
      });

      ctx.remember?.({
        lastReferencedChannel: {
          id: channel.id,
          name: channel.name,
          type: ChannelType[channel.type],
        },
      });

      return {
        ok: true,
        channel: { id: channel.id, name: channel.name },
        targetRole: { id: targetRole.id, name: targetRole.name },
        locked,
      };
    },
  },

  {
    name: 'set_channel_permissions',
    description:
      'Set, deny, or reset permission overwrites on a channel or category for a role or member (e.g., private staff-only channel, VIP voice access, read-only).',
    parameters: {
      type: 'OBJECT',
      properties: {
        channel: { type: 'STRING', description: 'Channel or category name, <#id>, or ID.' },
        targetType: { type: 'STRING', description: 'One of: role, member.' },
        target: { type: 'STRING', description: 'Role or member name, mention, or ID.' },
        allow: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Permissions to explicitly allow (e.g. ViewChannel, SendMessages, Connect).',
        },
        deny: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Permissions to explicitly deny.',
        },
        reset: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Permissions to reset to neutral/inherit.',
        },
        removeOverwrite: {
          type: 'BOOLEAN',
          description: 'If true, removes the entire permission overwrite for this role/member.',
        },
        reason: { type: 'STRING', description: 'Audit log reason.' },
      },
      required: ['channel', 'targetType', 'target'],
    },
    async validate(args, ctx) {
      const chRes = await resolveChannel(ctx.guild, args.channel);
      if (!chRes.ok) return chRes;

      const permCheck = await checkBotPermissions(
        ctx.guild,
        [PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles],
        chRes.channel
      );
      if (!permCheck.ok) return permCheck;

      const tType = String(args.targetType || '').toLowerCase();
      let targetObj;
      if (tType === 'role') {
        const res = await resolveRole(ctx.guild, args.target);
        if (!res.ok) return res;
        targetObj = { id: res.role.id, name: res.role.name, kind: 'role' };
      } else if (tType === 'member') {
        const res = await resolveMember(ctx.guild, args.target);
        if (!res.ok) return res;
        targetObj = { id: res.member.id, name: res.member.displayName, kind: 'member' };
      } else {
        return { ok: false, reason: 'targetType must be "role" or "member".' };
      }

      const allowParsed = resolvePermissions(args.allow || []);
      const denyParsed = resolvePermissions(args.deny || []);
      const resetParsed = resolvePermissions(args.reset || []);
      const allUnknown = [
        ...allowParsed.unknown,
        ...denyParsed.unknown,
        ...resetParsed.unknown,
      ];
      if (allUnknown.length > 0) {
        return {
          ok: false,
          reason: `Unknown permission name(s): ${allUnknown.join(', ')}.`,
        };
      }

      return {
        ok: true,
        resolved: {
          channel: chRes.channel,
          targetObj,
          allowKeys: allowParsed.keys,
          denyKeys: denyParsed.keys,
          resetKeys: resetParsed.keys,
        },
      };
    },
    async execute(args, ctx, resolved) {
      const { channel, targetObj, allowKeys, denyKeys, resetKeys } = resolved;
      const reason = args.reason || `AI Admin permission update by ${ctx.userId}`;

      if (args.removeOverwrite) {
        await channel.permissionOverwrites.delete(targetObj.id, reason);
        return {
          ok: true,
          channel: { id: channel.id, name: channel.name },
          target: targetObj,
          overwriteRemoved: true,
        };
      }

      const patch = {};
      for (const k of allowKeys) patch[k] = true;
      for (const k of denyKeys) patch[k] = false;
      for (const k of resetKeys) patch[k] = null;

      await channel.permissionOverwrites.edit(targetObj.id, patch, {
        reason,
        type: targetObj.kind === 'role' ? OverwriteType.Role : OverwriteType.Member,
      });

      return {
        ok: true,
        channel: { id: channel.id, name: channel.name },
        target: targetObj,
        allowed: allowKeys,
        denied: denyKeys,
        reset: resetKeys,
      };
    },
  },

  {
    name: 'sync_channel_permissions',
    description: 'Sync a channel’s permission overwrites with its parent category.',
    parameters: {
      type: 'OBJECT',
      properties: {
        channel: { type: 'STRING', description: 'Channel name, <#id>, or ID.' },
      },
      required: ['channel'],
    },
    async validate(args, ctx) {
      const chRes = await resolveChannel(ctx.guild, args.channel, { excludeCategories: true });
      if (!chRes.ok) return chRes;
      if (!chRes.channel.parentId) {
        return { ok: false, reason: `#${chRes.channel.name} is not inside any category.` };
      }
      const permCheck = await checkBotPermissions(
        ctx.guild,
        [PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles],
        chRes.channel
      );
      if (!permCheck.ok) return permCheck;
      return { ok: true, resolved: { channel: chRes.channel } };
    },
    async execute(_args, _ctx, resolved) {
      await resolved.channel.lockPermissions();
      return {
        ok: true,
        channel: { id: resolved.channel.id, name: resolved.channel.name },
        syncedToCategory: resolved.channel.parent?.name || resolved.channel.parentId,
      };
    },
  },

  {
    name: 'delete_channel',
    description:
      'Permanently delete a Discord channel or category. This is a destructive operation and always requires owner confirmation.',
    parameters: {
      type: 'OBJECT',
      properties: {
        channel: { type: 'STRING', description: 'Channel or category name, <#id>, or ID.' },
        reason: { type: 'STRING', description: 'Audit log reason.' },
      },
      required: ['channel'],
    },
    async validate(args, ctx) {
      const chRes = await resolveChannel(ctx.guild, args.channel);
      if (!chRes.ok) return chRes;
      const permCheck = await checkBotPermissions(
        ctx.guild,
        [PermissionFlagsBits.ManageChannels],
        chRes.channel
      );
      if (!permCheck.ok) return permCheck;
      return { ok: true, resolved: { channel: chRes.channel } };
    },
    isDangerous(_args, resolved) {
      const ch = resolved.channel;
      return {
        dangerous: true,
        summary: `Delete ${ch.type === ChannelType.GuildCategory ? 'category' : 'channel'} **#${ch.name}** (\`${ch.id}\`)`,
        details: [
          'This permanently removes the channel and its message history. This cannot easily be undone.',
        ],
      };
    },
    async execute(args, ctx, resolved) {
      const ch = resolved.channel;
      const snapshot = { id: ch.id, name: ch.name, type: ChannelType[ch.type] };
      ctx.tempChannels?.cancel(ch.id);
      await ch.delete(args.reason || `AI Admin confirmed delete by ${ctx.userId}`);
      return { ok: true, deletedChannel: snapshot };
    },
  },

  {
    name: 'delete_channels_bulk',
    description:
      'Permanently delete multiple channels matching explicit names/IDs or a name substring (e.g. "Delete the old test channels"). Always requires owner confirmation.',
    parameters: {
      type: 'OBJECT',
      properties: {
        channels: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Explicit list of channel names or IDs to delete.',
        },
        nameContains: {
          type: 'STRING',
          description: 'Delete all channels whose name contains this substring (case-insensitive).',
        },
        reason: { type: 'STRING', description: 'Audit log reason.' },
      },
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.ManageChannels,
      ]);
      if (!permCheck.ok) return permCheck;

      const targets = [];
      if (Array.isArray(args.channels) && args.channels.length > 0) {
        for (const query of args.channels) {
          const chRes = await resolveChannel(ctx.guild, query);
          if (!chRes.ok) return chRes;
          if (!targets.some((t) => t.id === chRes.channel.id)) {
            targets.push(chRes.channel);
          }
        }
      } else if (args.nameContains) {
        const needle = String(args.nameContains).trim().toLowerCase();
        if (needle.length < 2) {
          return {
            ok: false,
            reason: 'nameContains must be at least 2 characters long for safety.',
          };
        }
        const all = await ensureChannelsLoaded(ctx.guild);
        for (const ch of all) {
          if (ch.name.toLowerCase().includes(needle)) {
            targets.push(ch);
          }
        }
      } else {
        return {
          ok: false,
          reason: 'Provide either "channels" list or "nameContains" filter.',
        };
      }

      if (targets.length === 0) {
        return { ok: false, reason: 'No matching channels were found to delete.' };
      }

      return { ok: true, resolved: { targets } };
    },
    isDangerous(_args, resolved) {
      const list = resolved.targets.map((c) => `• #${c.name} (\`${c.id}\`)`);
      return {
        dangerous: true,
        summary: `Permanently delete **${resolved.targets.length}** channel(s)`,
        details: list.slice(0, 15),
      };
    },
    async execute(args, ctx, resolved) {
      const deleted = [];
      const failed = [];
      const reason = args.reason || `AI Admin confirmed bulk delete by ${ctx.userId}`;

      for (const ch of resolved.targets) {
        try {
          ctx.tempChannels?.cancel(ch.id);
          await ch.delete(reason);
          deleted.push({ id: ch.id, name: ch.name });
        } catch (err) {
          failed.push({ id: ch.id, name: ch.name, error: err.message });
        }
      }

      return {
        ok: deleted.length > 0,
        deletedCount: deleted.length,
        deleted,
        failed,
      };
    },
  },
];
