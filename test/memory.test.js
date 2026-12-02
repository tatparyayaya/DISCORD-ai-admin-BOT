import test from 'node:test';
import assert from 'node:assert/strict';
import { ConversationStore } from '../src/memory/conversationStore.js';

test('ConversationStore tracks multi-turn history, entity memory, and isolation', () => {
  const store = new ConversationStore({ maxTurns: 2, persistPath: null });
  const keyA = store.makeKey('g1', 'c1', 'u1');
  const keyB = store.makeKey('g1', 'c2', 'u1');

  store.addTurn(keyA, 'user', 'Create a role called VIP');
  store.addTurn(keyA, 'model', 'VIP role created.');
  store.updateEntities(keyA, { lastCreatedRole: { id: 'r1', name: 'VIP' } });

  store.addTurn(keyA, 'user', 'Give it a blue color');
  store.addTurn(keyA, 'model', 'Updated VIP to blue.');
  store.addTurn(keyA, 'user', 'Now give it to John');
  store.addTurn(keyA, 'model', 'Assigned VIP to John.');

  const ctxA = store.getContext(keyA);
  // maxTurns: 2 -> max 4 messages
  assert.equal(ctxA.turns.length, 4);
  assert.equal(ctxA.entities.lastCreatedRole.name, 'VIP');

  // Different channel key is isolated
  const ctxB = store.getContext(keyB);
  assert.equal(ctxB.turns.length, 0);
  assert.deepEqual(ctxB.entities, {});

  store.clear(keyA);
  assert.equal(store.getContext(keyA).turns.length, 0);
});
