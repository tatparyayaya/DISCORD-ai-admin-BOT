import test from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType, PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { ActionRegistry } from '../src/discord/actions/index.js';
import { ActionExecutor } from '../src/engine/executor.js';
import { AuthorizationService } from '../src/security/auth.js';
import { AuditLogger } from '../src/security/auditLog.js';
import { ConfirmationManager } from '../src/security/confirmation.js';
import { ConversationStore } from '../src/memory/conversationStore.js';
import {
  createMessageHandler,
  extractPromptFromMessage,
  splitDiscordMessage,
} from '../src/handlers/messageHandler.js';

function makeHarness(scriptedResponses) {
  let callIndex = 0;
  const geminiClient = {
    async generateWithTools(payload) {
      const next = scriptedResponses[callIndex++];
      return {
        response: typeof next === 'function' ? next(payload) : next,
        modelUsed: 'mock-gemini',
      };
    },
  };

  const rolesMap = new Map();
  const channelsMap = new Map();
  let seq = 100;

  const botRole = {
    id: '901',
    name: 'Bot',
    position: 10,
    comparePositionTo: (o) => 10 - o.position,
  };
  const everyone = {
    id: 'g1',
    name: '@everyone',
    position: 0,
    members: new Map(),
    permissions: new PermissionsBitField(),
    comparePositionTo: (o) => 0 - o.position,
  };
  rolesMap.set(everyone.id, everyone);

  const general = {
    id: 'c1',
    name: 'general',
    type: ChannelType.GuildText,
    deleted: false,
    async delete() {
      this.deleted = true;
      channelsMap.delete('c1');
    },
  };
  channelsMap.set('c1', general);

  const guild = {
    id: 'g1',
    name: 'TestGuild',
    ownerId: 'owner1',
    client: { user: { id: 'bot1', username: 'AdminAI' } },
    channels: {
      cache: channelsMap,
      async fetch() { return channelsMap; },
      async create(opts) {
        const ch = { id: `c_${++seq}`, name: opts.name, type: opts.type, parentId: opts.parent || null };
        channelsMap.set(ch.id, ch);
        return ch;
      },
    },
    roles: {
      cache: rolesMap,
      everyone,
      async fetch() { return rolesMap; },
      async create(opts) {
        const r = {
          id: `r_${++seq}`,
          name: opts.name,
          color: opts.color || 0,
          position: 2,
          managed: false,
          permissions: new PermissionsBitField(),
          comparePositionTo: (o) => 2 - o.position,
          async edit(p) { Object.assign(this, p); return this; },
        };
        rolesMap.set(r.id, r);
        return r;
      },
    },
    members: {
      cache: new Map(),
      me: {
        id: 'bot1',
        permissions: new PermissionsBitField([PermissionFlagsBits.Administrator]),
        permissionsIn: () => new PermissionsBitField([PermissionFlagsBits.Administrator]),
        roles: { highest: botRole },
      },
    },
  };

  const memory = new ConversationStore({ persistPath: null });
  const confirmations = new ConfirmationManager({ timeoutMs: 30_000 });
  const auditLog = new AuditLogger({ filePath: null });
  const executor = new ActionExecutor({
    geminiClient,
    registry: new ActionRegistry(),
    auth: new AuthorizationService({ ownerId: 'owner1' }),
    memory,
    confirmations,
    auditLog,
  });

  return { executor, confirmations, guild, general, channelsMap, rolesMap };
}

test('ActionExecutor handles multi-step tool loop and remembers context', async () => {
  const { executor, guild, general, rolesMap, confirmations } = makeHarness([
    // Turn 1: create VIP role
    {
      functionCalls: [{ id: '1', name: 'create_role', args: { name: 'VIP' } }],
    },
    // Turn 1 final answer
    { text: 'Done! VIP role created.' },
    // Turn 2: follow-up "Give it a blue color" receives entity memory & edits VIP
    (payload) => {
      assert.match(payload.systemInstruction, /lastCreatedRole.*"VIP"/);
      return {
        functionCalls: [{ id: '2', name: 'edit_role', args: { role: 'VIP', color: 'blue' } }],
      };
    },
    { text: 'Updated VIP role color to blue.' },
  ]);

  const res1 = await executor.handleRequest({
    guild,
    channel: general,
    user: { id: 'owner1', displayName: 'Owner' },
    userText: 'Create a role called VIP',
    botUser: { id: 'bot1', username: 'AdminAI' },
    sendConfirmationPrompt: async () => {},
  });
  assert.equal(res1.replyText, 'Done! VIP role created.');
  const vip = Array.from(rolesMap.values()).find((r) => r.name === 'VIP');
  assert.ok(vip);

  const res2 = await executor.handleRequest({
    guild,
    channel: general,
    user: { id: 'owner1', displayName: 'Owner' },
    userText: 'Give it a blue color',
    botUser: { id: 'bot1', username: 'AdminAI' },
    sendConfirmationPrompt: async () => {},
  });
  assert.equal(res2.replyText, 'Updated VIP role color to blue.');
  assert.equal(vip.color, 0x3498db);

  confirmations.dispose();
});

test('ActionExecutor pauses destructive delete_channel for owner confirmation and executes on Confirm', async () => {
  const prompts = [];
  const { executor, confirmations, guild, general, channelsMap } = makeHarness([
    { functionCalls: [{ id: '1', name: 'delete_channel', args: { channel: 'general' } }] },
    { text: 'Please confirm deleting #general using the buttons above.' },
  ]);

  const res = await executor.handleRequest({
    guild,
    channel: general,
    user: { id: 'owner1', displayName: 'Owner' },
    userText: 'Delete #general',
    botUser: { id: 'bot1', username: 'AdminAI' },
    sendConfirmationPrompt: async (entry) => {
      prompts.push(entry);
    },
  });

  assert.equal(res.confirmationsPosted, 1);
  assert.equal(prompts.length, 1);
  assert.equal(channelsMap.has('c1'), true); // NOT deleted before confirmation!

  const claim = confirmations.claim(prompts[0].id, 'owner1', 'confirm');
  assert.equal(claim.ok, true);

  const execRes = await executor.executeConfirmedAction(claim.entry, guild, general);
  assert.equal(execRes.ok, true);
  assert.equal(channelsMap.has('c1'), false); // Deleted only after confirmation

  confirmations.dispose();
});

test('ActionExecutor rejects unauthorized users immediately', async () => {
  const { executor, confirmations, guild, general } = makeHarness([]);
  const res = await executor.handleRequest({
    guild,
    channel: general,
    user: { id: 'randomUser', displayName: 'Random' },
    userText: 'Delete everything',
    botUser: { id: 'bot1', username: 'AdminAI' },
    sendConfirmationPrompt: async () => {
      throw new Error('Should never prompt');
    },
  });
  assert.match(res.replyText, /authorized owner/i);
  confirmations.dispose();
});

test('Message helpers strip bot mentions and split long replies safely', () => {
  assert.equal(extractPromptFromMessage('<@!12345> create #news', '12345'), 'create #news');
  const longText = `${'line\n'.repeat(600)}`;
  const chunks = splitDiscordMessage(longText, 1950);
  assert.equal(chunks.length >= 2, true);
  assert.equal(chunks.every((c) => c.length <= 1950), true);
});

test('createMessageHandler blocks non-owners and routes owner pings to executor', async () => {
  let executorCalled = false;
  const replies = [];
  const handler = createMessageHandler({
    client: { user: { id: 'bot1', username: 'CLOUDMANAGER' } },
    executor: {
      async handleRequest() {
        executorCalled = true;
        return { replyText: 'ok' };
      },
    },
    auth: new AuthorizationService({ ownerId: 'owner1' }),
    confirmations: { buildPromptPayload: () => ({}) },
    config: { notifyUnauthorized: true },
    logger: { error() {} },
  });

  const makeMsg = (id, authorId, content) => ({
    id,
    content,
    author: { id: authorId, bot: false, username: 'user' },
    guild: { id: 'g1' },
    channel: { sendTyping: async () => {}, send: async () => {} },
    mentions: { users: new Map([['bot1', {}]]) },
    attachments: new Map(),
    async reply(payload) {
      replies.push(payload);
    },
  });

  await handler(makeMsg('m1', 'normalUser', '<@bot1> start'));
  assert.equal(replies.length, 1);
  assert.match(replies[0].content, /authorized bot owner/i);
  assert.equal(executorCalled, false);

  await handler(makeMsg('m2', 'owner1', '<@bot1> create channel test'));
  assert.equal(executorCalled, true);
});
