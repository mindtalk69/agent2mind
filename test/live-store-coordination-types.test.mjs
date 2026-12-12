import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/live-store.js';
import { COORDINATION_EVENT_TYPES } from '../src/coordination.mjs';

const LS = globalThis.LIVE_STATE;

test('live store COORDINATION_TYPES includes every COORDINATION_EVENT_TYPES member', () => {
  const missing = COORDINATION_EVENT_TYPES.filter((type) => !LS.COORDINATION_TYPES.has(type));
  assert.deepEqual(missing, []);
});

test('worker.done yields a return effect when an agent is present and none without', () => {
  const store = LS.createStore('live');

  const withAgent = LS.applyLocalEvent(store, {
    source: 'live',
    id: 'wd-1',
    type: 'worker.done',
    agent: 'codex',
    taskId: 'p/agent-codex-task@1',
    project: 'p'
  });
  assert.equal(withAgent.applied, true);
  assert.deepEqual(withAgent.effects, [{
    kind: 'return',
    agent: 'codex',
    taskId: 'p/agent-codex-task@1',
    project: 'p',
    label: 'worker done'
  }]);

  const withoutAgent = LS.applyLocalEvent(store, {
    source: 'live',
    id: 'wd-2',
    type: 'worker.done',
    taskId: 'p/agent-codex-task@1',
    project: 'p'
  });
  assert.equal(withoutAgent.applied, true);
  assert.deepEqual(withoutAgent.effects, []);
});

test('duplicate worker.done event id is ignored', () => {
  const store = LS.createStore('live');
  const event = {
    source: 'live',
    id: 'wd-dup',
    type: 'worker.done',
    agent: 'codex',
    taskId: 'p/agent-codex-task@1',
    project: 'p'
  };

  const first = LS.applyLocalEvent(store, event);
  assert.equal(first.applied, true);
  assert.equal(first.effects.length, 1);

  const duplicateLocal = LS.applyLocalEvent(store, event);
  assert.equal(duplicateLocal.applied, false);
  assert.equal(duplicateLocal.reason, 'duplicate');
  assert.deepEqual(duplicateLocal.effects, []);

  const duplicateCoord = LS.applyCoordinationEvent(store, event);
  assert.equal(duplicateCoord.applied, false);
  assert.equal(duplicateCoord.reason, 'duplicate');
  assert.deepEqual(duplicateCoord.effects, []);
});
