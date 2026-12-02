import test from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType, PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { ActionRegistry } from '../src/discord/actions/index.js';

function createMockGuild() {
  let idSeq = 500000000000000000n;
  const nextId = () => String(++idSeq);

  const botRole = {
    id: '400000000000000001',
    name: 'AI Bot',
    position: 10,
    managed: true,
    permissions: new PermissionsBitField([PermissionFlagsBits.Administrator]),
    comparePositionTo(other) {
      return this.position - other.position;
    },
  };

  const everyoneRole = {
    id: '111111111111111111',
    name: '@everyone',
    position: 0,
    color: 0,
    hoist: false,
    mentionable: false,
    managed: false,
    permissions: new PermissionsBitField([PermissionFlagsBits.ViewChannel]),
    members: new Map(),
    comparePositionTo(other) {
      return this.position - other.position;
    },
  };

  const rolesMap = new Map([[everyoneRole.id, everyoneRole], [botRole.id, botRole]]);
  const channelsMap = new Map();
  const membersMap = new Map();

  const makeMember = (id, username, displayName, roleList = [], extra = {}) => {
    const mRoles = new Map(roleList.map((r) => [r.id, r]));
    const member = {
      id,
      displayName,
      nickname: null,
      user: { id, username, tag: `${username}#0`, bot: Boolean(extra.bot) },
      communicationDisabledUntil: null,
      communicationDisabledUntilTimestamp: null,
      voice: {
        channelId: extra.voiceChannelId || null,
        channel: extra.voiceChannelId ? { id: extra.voiceChannelId, name: 'Lobby' } : null,
        serverMute: false,
        serverDeaf: false,
        async setChannel(targetId) {
          this.channelId = targetId;
          this.channel = targetId ? { id: targetId, name: 'Moved' } : null;
        },
        async setMute(v) {
          this.serverMute = v;
        },
        async setDeaf(v) {
          this.serverDeaf = v;
        },
      },
      roles: {
        cache: mRoles,
        get highest() {
          const all = Array.from(mRoles.values());
          return all.sort((a, b) => b.position - a.position)[0] || everyoneRole;
        },
        async add(role) {
          mRoles.set(role.id, role);
        },
        async remove(role) {
          mRoles.delete(role.id);
        },
      },
      async setNickname(nick) {
        this.nickname = nick;
        this.displayName = nick || this.user.username;
        return this;
      },
      async timeout(ms) {
        this.communicationDisabledUntil = ms ? new Date(Date.now() + ms) : null;
        this.communicationDisabledUntilTimestamp = ms ? Date.now() + ms : null;
        return this;
      },
      async kick() {
        membersMap.delete(this.id);
      },
    };
    return member;
  };

  const makeChannel = (opts) => {
    const chId = nextId();
    const overwrites = new Map();
    const ch = {
      id: chId,
      name: opts.name,
      type: opts.type ?? ChannelType.GuildText,
      parentId: opts.parent ?? null,
      get parent() {
        return this.parentId ? channelsMap.get(this.parentId) || null : null;
      },
      topic: opts.topic ?? null,
      position: channelsMap.size,
      userLimit: opts.userLimit ?? 0,
      nsfw: Boolean(opts.nsfw),
      deleted: false,
      permissionOverwrites: {
        cache: overwrites,
        async edit(targetId, patch) {
          overwrites.set(targetId, { id: targetId, patch });
        },
        async delete(targetId) {
          overwrites.delete(targetId);
        },
      },
      async edit(patch) {
        Object.assign(this, patch);
        return this;
      },
      async setParent(catId) {
        this.parentId = catId;
        return this;
      },
      async lockPermissions() {
        return this;
      },
      async delete() {
        this.deleted = true;
        channelsMap.delete(this.id);
      },
      async send(payload) {
        return {
          id: nextId(),
          channelId: chId,
          url: `https://discord.com/channels/111/${chId}/999`,
          payload,
        };
      },
    };
    channelsMap.set(chId, ch);
    return ch;
  };

  const botMember = {
    id: '900000000000000001',
    displayName: 'AdminAI',
    user: { id: '900000000000000001', username: 'AdminAI', bot: true },
    permissions: new PermissionsBitField([PermissionFlagsBits.Administrator]),
    permissionsIn: () => new PermissionsBitField([PermissionFlagsBits.Administrator]),
    roles: { cache: new Map([[botRole.id, botRole]]), highest: botRole },
  };
  membersMap.set(botMember.id, botMember);

  const john = makeMember('100000000000000001', 'john', 'John', [], {
    voiceChannelId: '300000000000000099',
  });
  const noRoleUser = makeMember('100000000000000002', 'newbie', 'Newbie', []);
  membersMap.set(john.id, john);
  membersMap.set(noRoleUser.id, noRoleUser);

  const general = makeChannel({ name: 'general', type: ChannelType.GuildText });
  const gamingText = makeChannel({ name: 'gaming-chat', type: ChannelType.GuildText });

  const guild = {
    id: '111111111111111111',
    name: 'Test Server',
    ownerId: '999999999999999999',
    memberCount: membersMap.size,
    features: ['COMMUNITY'],
    verificationLevel: 1,
    defaultMessageNotifications: 0,
    explicitContentFilter: 1,
    client: { user: { id: botMember.id } },
    iconURL: () => null,
    fetchOwner: async () => ({ user: { tag: 'owner#0' } }),
    async edit(patch) {
      Object.assign(this, patch);
      return this;
    },
    channels: {
      cache: channelsMap,
      async fetch() {
        return channelsMap;
      },
      async create(opts) {
        return makeChannel(opts);
      },
      async setPositions(list) {
        for (const item of list) {
          const c = channelsMap.get(item.channel);
          if (c) c.position = item.position;
        }
      },
    },
    roles: {
      cache: rolesMap,
      everyone: everyoneRole,
      async fetch() {
        return rolesMap;
      },
      async create(opts) {
        const role = {
          id: nextId(),
          name: opts.name,
          color: opts.color ?? 0,
          position: rolesMap.size,
          hoist: Boolean(opts.hoist),
          mentionable: Boolean(opts.mentionable),
          managed: false,
          permissions: new PermissionsBitField(opts.permissions || []),
          members: new Map(),
          comparePositionTo(other) {
            return this.position - other.position;
          },
          async edit(patch) {
            Object.assign(this, patch);
            return this;
          },
          async delete() {
            rolesMap.delete(this.id);
          },
        };
        rolesMap.set(role.id, role);
        return role;
      },
      async setPositions() {},
    },
    members: {
      cache: membersMap,
      me: botMember,
      async fetch(id) {
        return id ? membersMap.get(id) : membersMap;
      },
      async ban() {},
      async unban() {},
    },
    bans: { async fetch() { return new Map(); } },
  };

  return { guild, general, gamingText, john };
}

test('ActionRegistry executes channel, role, member, voice, and server operations cleanly', async () => {
  const registry = new ActionRegistry();
  const { guild, general, john } = createMockGuild();
  const remembered = {};
  const ctx = {
    guild,
    channel: general,
    userId: '999999999999999999',
    remember: (patch) => Object.assign(remembered, patch),
  };

  // 1. Server rename
  const renameRes = await runAction(registry, 'update_server_settings', { name: 'Gaming Community' }, ctx);
  assert.equal(renameRes.ok, true);
  assert.equal(guild.name, 'Gaming Community');

  // 2. Create category & move gaming channels into it
  const catRes = await runAction(registry, 'create_channel', { name: 'Gaming', type: 'category' }, ctx);
  assert.equal(catRes.ok, true);
  assert.equal(remembered.lastCreatedCategory.name, 'Gaming');

  const moveCatRes = await runAction(
    registry,
    'move_channels_to_category',
    { category: 'Gaming', nameContains: 'gaming' },
    ctx
  );
  assert.equal(moveCatRes.ok, true);
  assert.equal(moveCatRes.movedCount, 1);

  // 3. Create 10 sequential voice channels
  const batchVoice = await runAction(
    registry,
    'create_multiple_channels',
    { count: 10, type: 'voice', namePrefix: 'Voice', parentCategory: 'Gaming' },
    ctx
  );
  assert.equal(batchVoice.ok, true);
  assert.equal(batchVoice.createdCount, 10);

  // 4. Lock & unlock channel
  const lockRes = await runAction(registry, 'lock_unlock_channel', { channel: 'general', locked: true }, ctx);
  assert.equal(lockRes.ok, true);
  assert.equal(lockRes.locked, true);

  // 5. Create VIP role -> edit color -> assign to John
  const vipRes = await runAction(registry, 'create_role', { name: 'VIP', permissions: ['vip'] }, ctx);
  assert.equal(vipRes.ok, true);
  const editRoleRes = await runAction(registry, 'edit_role', { role: 'VIP', color: 'blue' }, ctx);
  assert.equal(editRoleRes.role.color, '#3498DB');

  const assignRes = await runAction(
    registry,
    'manage_member_roles',
    { operation: 'add', role: 'VIP', member: 'John' },
    ctx
  );
  assert.equal(assignRes.ok, true);
  assert.equal(assignRes.updatedCount, 1);

  // 6. Find members with no roles
  const noRoles = await runAction(registry, 'find_members', { noRolesOnly: true }, ctx);
  assert.equal(noRoles.ok, true);
  assert.equal(noRoles.members.some((m) => m.username === 'newbie'), true);
  assert.equal(noRoles.members.some((m) => m.username === 'john'), false);

  // 7. Move John in voice
  const targetVoiceName = batchVoice.created[0].name;
  const moveVoice = await runAction(
    registry,
    'move_member_voice',
    { member: 'John', targetChannel: targetVoiceName },
    ctx
  );
  assert.equal(moveVoice.ok, true);
  assert.equal(john.voice.channelId, batchVoice.created[0].id);

  // 8. Send announcement embed with link button
  const msgRes = await runAction(
    registry,
    'send_message',
    {
      channel: 'general',
      content: 'Tournament starts in 10 minutes!',
      pingEveryone: true,
      embed: { title: 'Tournament', description: 'Join now!', color: 'gold' },
      linkButtons: [{ label: 'Bracket', url: 'https://example.com/bracket' }],
    },
    ctx
  );
  assert.equal(msgRes.ok, true);

  // 9. Destructive actions flag isDangerous properly
  const delAction = registry.get('delete_channel');
  const delVal = await delAction.validate({ channel: 'general' }, ctx);
  assert.equal(delVal.ok, true);
  assert.equal(delAction.isDangerous({ channel: 'general' }, delVal.resolved).dangerous, true);
});

async function runAction(registry, name, args, ctx) {
  const action = registry.get(name);
  assert.ok(action, `Missing action ${name}`);
  let resolved;
  if (action.validate) {
    const val = await action.validate(args, ctx);
    assert.equal(val.ok, true, `${name} validation failed: ${val.reason}`);
    resolved = val.resolved;
  }
  return action.execute(args, ctx, resolved);
}
