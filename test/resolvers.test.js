import test from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType } from 'discord.js';
import { parseColor, formatHexColor } from '../src/utils/colors.js';
import { resolvePermissions } from '../src/discord/permissionsMap.js';
import {
  extractSnowflake,
  resolveChannel,
  resolveMember,
  resolveRole,
} from '../src/discord/resolvers.js';

function createMapCache(items) {
  const m = new Map(items.map((item) => [item.id, item]));
  return m;
}

test('parseColor supports English, Hindi/Hinglish names, and hex codes', () => {
  assert.equal(parseColor('blue'), 0x3498db);
  assert.equal(parseColor('neela'), 0x3498db);
  assert.equal(parseColor('laal'), 0xed4245);
  assert.equal(parseColor('#5865f2'), 0x5865f2);
  assert.equal(formatHexColor(0x5865f2), '#5865F2');
  assert.equal(parseColor('not-a-color'), null);
});

test('resolvePermissions resolves presets and aliases', () => {
  const mod = resolvePermissions(['moderator']);
  assert.equal(mod.unknown.length, 0);
  assert.equal(mod.keys.includes('KickMembers'), true);
  assert.equal(mod.keys.includes('ManageMessages'), true);

  const custom = resolvePermissions(['manage messages', 'timeout', 'UnknownPerm']);
  assert.deepEqual(custom.keys, ['ManageMessages', 'ModerateMembers']);
  assert.deepEqual(custom.unknown, ['UnknownPerm']);
});

test('extractSnowflake parses user, role, and channel mentions', () => {
  assert.equal(extractSnowflake('<@123456789012345678>'), '123456789012345678');
  assert.equal(extractSnowflake('<@!123456789012345678>'), '123456789012345678');
  assert.equal(extractSnowflake('<@&123456789012345678>'), '123456789012345678');
  assert.equal(extractSnowflake('<#123456789012345678>'), '123456789012345678');
  assert.equal(extractSnowflake('123456789012345678'), '123456789012345678');
  assert.equal(extractSnowflake('general'), null);
});

test('resolvers detect exact matches, ambiguity, and missing entities', async () => {
  const members = [
    { id: '100000000000000001', displayName: 'Alex Rivera', user: { username: 'alexr', bot: false } },
    { id: '100000000000000002', displayName: 'Alex Chen', user: { username: 'alexc', bot: false } },
    { id: '100000000000000003', displayName: 'John', user: { username: 'john', bot: false } },
  ];
  const roles = [
    { id: 'guild1', name: '@everyone', position: 0 },
    { id: '200000000000000001', name: 'VIP', position: 2 },
    { id: '200000000000000002', name: 'Muted', position: 1 },
  ];
  const channels = [
    { id: '300000000000000001', name: 'Gaming', type: ChannelType.GuildCategory, parent: null },
    { id: '300000000000000002', name: 'general', type: ChannelType.GuildText, parent: null },
  ];

  const guild = {
    id: 'guild1',
    memberCount: members.length,
    members: { cache: createMapCache(members) },
    roles: { cache: createMapCache(roles), everyone: roles[0] },
    channels: { cache: createMapCache(channels) },
  };

  const john = await resolveMember(guild, 'John');
  assert.equal(john.ok, true);
  assert.equal(john.member.id, '100000000000000003');

  const ambiguousAlex = await resolveMember(guild, 'Alex');
  assert.equal(ambiguousAlex.ok, false);
  assert.equal(ambiguousAlex.status, 'AMBIGUOUS');
  assert.equal(ambiguousAlex.candidates.length, 2);

  const vip = await resolveRole(guild, 'vip');
  assert.equal(vip.ok, true);
  assert.equal(vip.role.name, 'VIP');

  const gamingCat = await resolveChannel(guild, 'Gaming', { onlyCategories: true });
  assert.equal(gamingCat.ok, true);
  assert.equal(gamingCat.channel.id, '300000000000000001');

  const missing = await resolveChannel(guild, 'does-not-exist');
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 'NOT_FOUND');
});
