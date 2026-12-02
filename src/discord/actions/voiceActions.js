import { ChannelType, PermissionFlagsBits } from 'discord.js';
import {
  checkBotPermissions,
  checkMemberHierarchy,
} from '../../security/permissions.js';
import { resolveChannel, resolveMember } from '../resolvers.js';

export const voiceActions = [
  {
    name: 'move_member_voice',
    description:
      'Move a member currently connected to a voice channel into another voice channel, or disconnect them from voice (set disconnect: true).',
    parameters: {
      type: 'OBJECT',
      properties: {
        member: { type: 'STRING', description: 'Member name, @mention, or ID.' },
        targetChannel: {
          type: 'STRING',
          description: 'Destination voice channel name or ID (omit when disconnect is true).',
        },
        disconnect: {
          type: 'BOOLEAN',
          description: 'If true, disconnects the member from their current voice channel.',
        },
        reason: { type: 'STRING', description: 'Audit log reason.' },
      },
      required: ['member'],
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.MoveMembers,
      ]);
      if (!permCheck.ok) return permCheck;

      const mRes = await resolveMember(ctx.guild, args.member);
      if (!mRes.ok) return mRes;

      if (!mRes.member.voice?.channelId) {
        return {
          ok: false,
          reason: `${mRes.member.displayName} is not currently connected to any voice channel.`,
        };
      }

      const disconnect = Boolean(args.disconnect) || !args.targetChannel;
      let targetVoice = null;
      if (!disconnect) {
        const chRes = await resolveChannel(ctx.guild, args.targetChannel);
        if (!chRes.ok) return chRes;
        if (
          chRes.channel.type !== ChannelType.GuildVoice &&
          chRes.channel.type !== ChannelType.GuildStageVoice
        ) {
          return {
            ok: false,
            reason: `#${chRes.channel.name} is not a voice or stage channel.`,
          };
        }
        targetVoice = chRes.channel;
      }

      return { ok: true, resolved: { member: mRes.member, targetVoice, disconnect } };
    },
    async execute(args, ctx, resolved) {
      const { member, targetVoice, disconnect } = resolved;
      await member.voice.setChannel(
        disconnect ? null : targetVoice.id,
        args.reason || `AI Admin voice ${disconnect ? 'disconnect' : 'move'} by ${ctx.userId}`
      );

      return {
        ok: true,
        member: { id: member.id, displayName: member.displayName },
        action: disconnect ? 'disconnected' : 'moved',
        targetChannel: targetVoice ? { id: targetVoice.id, name: targetVoice.name } : null,
      };
    },
  },

  {
    name: 'set_voice_state',
    description:
      'Server-mute/unmute or server-deafen/undeafen a member currently in a voice channel.',
    parameters: {
      type: 'OBJECT',
      properties: {
        member: { type: 'STRING', description: 'Member name, @mention, or ID.' },
        mute: { type: 'BOOLEAN', description: 'true to server mute, false to unmute.' },
        deafen: { type: 'BOOLEAN', description: 'true to server deafen, false to undeafen.' },
        reason: { type: 'STRING', description: 'Audit log reason.' },
      },
      required: ['member'],
    },
    async validate(args, ctx) {
      if (args.mute === undefined && args.deafen === undefined) {
        return { ok: false, reason: 'Provide mute and/or deafen boolean values.' };
      }

      const needed = [];
      if (args.mute !== undefined) needed.push(PermissionFlagsBits.MuteMembers);
      if (args.deafen !== undefined) needed.push(PermissionFlagsBits.DeafenMembers);

      const permCheck = await checkBotPermissions(ctx.guild, needed);
      if (!permCheck.ok) return permCheck;

      const mRes = await resolveMember(ctx.guild, args.member);
      if (!mRes.ok) return mRes;

      if (!mRes.member.voice?.channelId) {
        return {
          ok: false,
          reason: `${mRes.member.displayName} is not currently connected to a voice channel.`,
        };
      }

      const hier = await checkMemberHierarchy(ctx.guild, mRes.member, 'update voice state for');
      if (!hier.ok) return hier;

      return { ok: true, resolved: { member: mRes.member } };
    },
    async execute(args, ctx, resolved) {
      const { member } = resolved;
      const reason = args.reason || `AI Admin voice state update by ${ctx.userId}`;
      if (args.mute !== undefined) await member.voice.setMute(Boolean(args.mute), reason);
      if (args.deafen !== undefined) await member.voice.setDeaf(Boolean(args.deafen), reason);

      return {
        ok: true,
        member: { id: member.id, displayName: member.displayName },
        serverMute: Boolean(member.voice.serverMute),
        serverDeaf: Boolean(member.voice.serverDeaf),
      };
    },
  },
];
