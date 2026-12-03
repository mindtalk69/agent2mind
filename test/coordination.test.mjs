import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  recordCoordination, readCoordination, deriveCoordination, superviseCoordination,
  readCoordinationInbox, normalizeCoordinationEvent, EVENT_TYPES
} from '../src/coordination.mjs';
import { planRecovery } from '../src/delegation.mjs';
import '../public/live-store.js';
import '../public/arch-model.js';

const LS = globalThis.LIVE_STATE;
const AM = globalThis.ARCH_MODEL;

function tempLogs() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-coord-'));
  return {
    dir,
    file: path.join(dir, 'coordination.jsonl'),
    shared: path.join(dir, 'shared.jsonl'),
    inbox: path.join(dir, 'inbox.jsonl')
  };
}

const record = (logs, input) => recordCoordination(input, { file: logs.file, shared: logs.shared });

test('a coordination record has stable project/objective/correlation/handoff identity', () => {
  const logs = tempLogs();
  const first = record(logs, { type: 'objective.submitted', project: 'demo', objective: 'Rate-limit the API', actor: 'claude' });
  assert.equal(first.ok, true);
  assert.equal(first.event.project, 'demo');
  assert.equal(first.event.objectiveId, 'rate-limit-the-api');
  assert.ok(first.event.correlationId);
  assert.equal(first.event.handoffId, `demo/rate-limit-the-api/${first.event.correlationId}`);
  const ack = record(logs, { type: 'hermes.acknowledged', project: 'demo', correlationId: first.event.correlationId, actor: 'hermes' });
  assert.equal(ack.event.handoffId, first.event.handoffId);
  const again = readCoordination({ file: logs.file, shared: logs.shared });
  assert.equal(again.events.length, 2);
  assert.equal(again.events[0].id, first.event.id);
  assert.equal(again.events[1].correlationId, first.event.correlationId);
});

test('Hermes and JEV states are derived from observed records, never from silence', () => {
  const logs = tempLogs();
  const empty = deriveCoordination(readCoordination({ file: logs.file, shared: logs.shared }).events);
  assert.equal(empty.observed, false);
  assert.equal(empty.hermes.stateLabel, 'Not observed');
  assert.equal(empty.jev.stateLabel, 'Not observed');
  assert.match(empty.hermes.detail, /dashboard planning does not prove Hermes/);

  const sent = record(logs, { type: 'objective.submitted', project: 'demo', objective: 'Fix the queue', actor: 'claude' });
  let state = deriveCoordination(readCoordination({ file: logs.file, shared: logs.shared }).events, { now: Date.parse(sent.event.at) + 1000 });
  assert.equal(state.observed, true);
  assert.equal(state.hermes.stateLabel, 'Awaiting Hermes acknowledgment');
  assert.equal(state.hermes.active, false);
  assert.deepEqual(state.hermes.requires, ['hermes-ack']);

  record(logs, { type: 'hermes.acknowledged', project: 'demo', correlationId: sent.event.correlationId, actor: 'hermes' });
  state = deriveCoordination(readCoordination({ file: logs.file, shared: logs.shared }).events, { now: Date.parse(sent.event.at) + 2000 });
  assert.equal(state.hermes.state, 'running');
  assert.equal(state.hermes.active, true);

  record(logs, { type: 'jev.check.requested', project: 'demo', correlationId: sent.event.correlationId, detail: 'routing check', actor: 'hermes' });
  state = deriveCoordination(readCoordination({ file: logs.file, shared: logs.shared }).events, { now: Date.parse(sent.event.at) + 3000 });
  assert.equal(state.jev.state, 'running');
  assert.equal(state.jev.stateLabel, 'Checking');
  assert.equal(state.jev.active, true);

  record(logs, {
    type: 'jev.check.completed', project: 'demo', correlationId: sent.event.correlationId, actor: 'jev',
    detail: 'JEV accepted', data: { verdict: 'accept', probability: 0.82, confidence: 0.74, inScope: 0.9 }
  });
  state = deriveCoordination(readCoordination({ file: logs.file, shared: logs.shared }).events, { now: Date.parse(sent.event.at) + 4000 });
  assert.equal(state.jev.state, 'completed');
  assert.equal(state.jev.check.verdict, 'accept');
  assert.equal(state.jev.active, false);
  assert.equal(state.jev.check.probability, 0.82);
});

test('sent, acknowledged, dispatched and reported are distinct handoff stages', () => {
  const logs = tempLogs();
  const sent = record(logs, { type: 'objective.submitted', project: 'demo', objective: 'Ship the fix', actor: 'claude' });
  const c = sent.event.correlationId;
  record(logs, { type: 'hermes.acknowledged', project: 'demo', correlationId: c, actor: 'hermes' });
  record(logs, { type: 'assignment.authorized', project: 'demo', correlationId: c, agent: 'codex', actor: 'hermes' });
  record(logs, { type: 'dispatch.requested', project: 'demo', correlationId: c, taskId: 'T1', agent: 'codex', actor: 'hermes' });
  let state = deriveCoordination(readCoordination({ file: logs.file, shared: logs.shared }).events, { now: Date.parse(sent.event.at) + 1000 });
  assert.equal(state.handoffs[0].status, 'dispatch-requested');
  assert.equal(state.hermes.stateLabel, 'Awaiting dispatch acknowledgment');
  assert.deepEqual(state.hermes.requires, ['dispatch-ack']);

  record(logs, { type: 'dispatch.acknowledged', project: 'demo', correlationId: c, taskId: 'T1', agent: 'codex', actor: 'dispatcher' });
  state = deriveCoordination(readCoordination({ file: logs.file, shared: logs.shared }).events, { now: Date.parse(sent.event.at) + 2000 });
  assert.equal(state.handoffs[0].status, 'dispatch-acknowledged');
  assert.equal(state.hermes.stateLabel, 'Dispatched');

  record(logs, { type: 'result.reported', project: 'demo', correlationId: c, taskId: 'T1', agent: 'codex', detail: 'tests pass', actor: 'hermes' });
  state = deriveCoordination(readCoordination({ file: logs.file, shared: logs.shared }).events, { now: Date.parse(sent.event.at) + 3000 });
  assert.equal(state.handoffs[0].status, 'result-reported');
  assert.equal(state.hermes.stateLabel, 'Result reported');
  assert.equal(state.hermes.active, false);
});

test('a JEV failure and a dispatch failure stay open for an Orchestrator decision', () => {
  const logs = tempLogs();
  const sent = record(logs, { type: 'objective.submitted', project: 'demo', objective: 'Risky change' });
  record(logs, { type: 'jev.check.requested', project: 'demo', correlationId: sent.event.correlationId });
  record(logs, { type: 'jev.check.failed', project: 'demo', correlationId: sent.event.correlationId, detail: 'no api key', data: { error: 'no_api_key' } });
  const state = deriveCoordination(readCoordination({ file: logs.file, shared: logs.shared }).events, { now: Date.parse(sent.event.at) + 1000 });
  assert.equal(state.jev.state, 'failed');
  assert.equal(state.jev.stateLabel, 'JEV check failed');
  assert.deepEqual(state.jev.requires, ['hermes-decision']);
});

test('project scoping never blends another project handoff', () => {
  const logs = tempLogs();
  record(logs, { type: 'objective.submitted', project: 'alpha', objective: 'Alpha work' });
  record(logs, { type: 'objective.submitted', project: 'beta', objective: 'Beta work' });
  const events = readCoordination({ file: logs.file, shared: logs.shared }).events;
  const alpha = deriveCoordination(events, { project: 'alpha' });
  const beta = deriveCoordination(events, { project: 'beta' });
  assert.equal(alpha.handoffs.length, 1);
  assert.equal(alpha.handoffs[0].project, 'alpha');
  assert.equal(beta.handoffs[0].project, 'beta');
  assert.match(alpha.hermes.detail, /Alpha work/);
  assert.match(beta.hermes.detail, /Beta work/);
});

test('supervision records one durable notification per stale condition and delivers an inbox', () => {
  const logs = tempLogs();
  const now = Date.parse('2026-01-01T10:00:00.000Z');
  const sent = recordCoordination(
    { type: 'objective.submitted', project: 'demo', objective: 'Never acknowledged', at: '2026-01-01T09:55:00.000Z' },
    { file: logs.file, shared: logs.shared, now: new Date(now) }
  );
  const first = superviseCoordination({ now, file: logs.file, shared: logs.shared, inbox: logs.inbox });
  assert.equal(first.appended.length, 1);
  assert.equal(first.appended[0].type, 'notification');
  assert.deepEqual(first.appended[0].requires, ['hermes-ack']);
  assert.equal(first.appended[0].correlationId, sent.event.correlationId);
  const second = superviseCoordination({ now: now + 60000, file: logs.file, shared: logs.shared, inbox: logs.inbox });
  assert.equal(second.appended.length, 0, 'the same condition is not repeated');
  const inbox = readCoordinationInbox({ file: logs.inbox });
  assert.equal(inbox.events.length, 1);
  assert.match(inbox.events[0].detail, /not acknowledged/);
  const state = deriveCoordination(readCoordination({ file: logs.file, shared: logs.shared }).events, { now: now + 60000 });
  assert.equal(state.notifications.length, 1);
  assert.equal(state.counts.unresolved, 1);
});

test('a stale JEV request and a stale dispatch request each produce one report', () => {
  const logs = tempLogs();
  const now = Date.parse('2026-01-01T10:00:00.000Z');
  const a = recordCoordination({ type: 'objective.submitted', project: 'demo', objective: 'Check me', at: '2026-01-01T09:50:00.000Z' }, { file: logs.file, shared: logs.shared });
  recordCoordination({ type: 'jev.check.requested', project: 'demo', correlationId: a.event.correlationId, at: '2026-01-01T09:50:00.000Z' }, { file: logs.file, shared: logs.shared });
  const b = recordCoordination({ type: 'dispatch.requested', project: 'demo', objective: 'Dispatch me', at: '2026-01-01T09:50:00.000Z', agent: 'codex' }, { file: logs.file, shared: logs.shared });
  const result = superviseCoordination({ now, file: logs.file, shared: logs.shared, inbox: logs.inbox });
  assert.equal(result.appended.length, 2);
  assert.deepEqual(result.appended.map((event) => event.requires[0]).sort(), ['dispatch-ack', 'jev-result']);
  assert.equal(result.appended.filter((event) => event.correlationId === b.event.correlationId).length, 1);
});

test('invalid event types are refused instead of guessed', () => {
  const result = normalizeCoordinationEvent({ type: 'agent.teleported' });
  assert.equal(result.ok, false);
  assert.match(result.error, /unknown coordination event/);
  assert.ok(EVENT_TYPES.includes('objective.submitted'));
});

test('gateway proposal, decision and cancellation event types are accepted', () => {
  for (const type of ['objective.proposed', 'objective.proposal.decided', 'objective.cancel.requested']) {
    const result = normalizeCoordinationEvent({ type, project: 'demo' });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.event.type, type);
  }
});

test('the browser store applies coordination without a worker task and animates only confirmed events', () => {
  const logs = tempLogs();
  const sent = record(logs, { type: 'objective.submitted', project: 'demo', objective: 'Before tasks exist' });
  const events = readCoordination({ file: logs.file, shared: logs.shared }).events;
  const derived = deriveCoordination(events, { now: Date.parse(sent.event.at) + 1000 });
  const store = LS.createStore('live');
  LS.applySnapshot(store, {
    source: 'live', bootId: 'boot-1', revision: 1, seq: 1, generatedAt: sent.event.at, lastSyncAt: sent.event.at,
    connection: { state: 'connected' }, tasks: [], agents: [], scope: { scopeKind: 'project', project: 'demo' },
    coordination: { ...derived, projects: { demo: derived } }
  });
  assert.equal(store.order.length, 0);
  assert.equal(store.events.length, 0, 'a snapshot must not replay coordination history');
  assert.equal(LS.coordinationFor(store, { project: 'demo' }).hermes.stateLabel, 'Awaiting Hermes acknowledgment');

  // A local acknowledgement before any task exists is accepted.
  const ack = { id: 'local-ack', type: 'hermes.acknowledged', project: 'demo', correlationId: sent.event.correlationId, at: sent.event.at, coordination: true };
  const applied = LS.applyLocalEvent(store, ack);
  assert.equal(applied.applied, true);
  assert.ok(applied.effects.some((fx) => fx.kind === 'orchestrator-dispatch'));
  assert.ok(store.events.some((event) => event.type === 'orchestrator.dispatch'));

  // A JEV result becomes a real Hermes→JEV / JEV→Hermes timeline pair.
  const requested = { id: 'local-jev-req', type: 'jev.check.requested', project: 'demo', correlationId: sent.event.correlationId, at: sent.event.at, coordination: true };
  const completed = { id: 'local-jev-ok', type: 'jev.check.completed', project: 'demo', correlationId: sent.event.correlationId, at: sent.event.at, detail: 'JEV accepted', coordination: true };
  assert.ok(LS.applyLocalEvent(store, requested).effects.some((fx) => fx.kind === 'collab' && fx.from === 'hermes'));
  assert.ok(LS.applyLocalEvent(store, completed).effects.some((fx) => fx.kind === 'collab' && fx.from === 'jev'));
  assert.equal(store.order.length, 0, 'coordination never fabricates a worker task');
});

test('a live patch carries coordination effects and never replays them on reconnect', () => {
  const logs = tempLogs();
  const sent = record(logs, { type: 'objective.submitted', project: 'demo', objective: 'Patch path' });
  const ack = record(logs, { type: 'hermes.acknowledged', project: 'demo', correlationId: sent.event.correlationId });
  const events = readCoordination({ file: logs.file, shared: logs.shared }).events;
  const derived = deriveCoordination(events, { now: Date.parse(sent.event.at) + 1000 });
  const store = LS.createStore('live');
  LS.applySnapshot(store, {
    source: 'live', bootId: 'boot-1', revision: 1, seq: 1, generatedAt: sent.event.at, lastSyncAt: sent.event.at,
    connection: { state: 'connected' }, tasks: [], agents: [], scope: { scopeKind: 'project', project: 'demo' },
    coordination: { ...derived, recent: [] }
  });
  assert.equal(store.events.length, 0, 'snapshot history is not animated');
  const result = LS.applyPatch(store, {
    type: 'patch', source: 'live', bootId: 'boot-1', seq: 2, revision: 2, at: ack.event.at, lastSyncAt: ack.event.at,
    tasks: [], removed: [], connection: { state: 'connected' },
    coordination: { ...derived, recent: events }
  });
  assert.equal(result.applied, true);
  assert.ok(result.effects.some((fx) => fx.kind === 'orchestrator-dispatch'));
  assert.ok(store.events.some((event) => event.type === 'orchestrator.dispatch'));

  // A fresh snapshot (reconnect/restart) replaces state and emits no effects.
  const reconnect = LS.applySnapshot(store, {
    source: 'live', bootId: 'boot-1', revision: 3, seq: 3, generatedAt: ack.event.at, lastSyncAt: ack.event.at,
    connection: { state: 'connected' }, tasks: [], agents: [], scope: { scopeKind: 'project', project: 'demo' },
    coordination: { ...derived, recent: events }
  });
  assert.deepEqual(reconnect.effects, []);
  assert.equal(LS.coordinationFor(store, { project: 'demo' }).hermes.stateLabel, 'Coordinating');
});

test('Hermes and JEV panels derive observed, waiting, checking and returned states', () => {
  const logs = tempLogs();
  const sent = record(logs, { type: 'objective.submitted', project: 'demo', objective: 'Observed objective' });
  const empty = deriveCoordination([], { now: Date.now() });
  const pending = deriveCoordination(readCoordination({ file: logs.file, shared: logs.shared }).events, { now: Date.parse(sent.event.at) + 1000 });
  const base = { project: null, planState: null, cards: [], taskIndex: [], summary: {}, lanes: [], capabilities: { agents: [] } };

  const unobserved = AM.deriveOrchestrator({ ...base, coordination: empty });
  assert.equal(unobserved.coordination.hermes.stateLabel, 'Not observed');
  assert.equal(unobserved.coordination.jev.stateLabel, 'Not observed');
  assert.equal(unobserved.coordination.collaboration.live, false);

  const waiting = AM.deriveOrchestrator({ ...base, coordination: pending });
  assert.equal(waiting.coordination.hermes.stateLabel, 'Awaiting Hermes acknowledgment');
  assert.match(waiting.coordination.hermes.detail, /Observed objective/);
  assert.equal(waiting.coordination.hermes.active, false);

  record(logs, { type: 'hermes.acknowledged', project: 'demo', correlationId: sent.event.correlationId });
  record(logs, { type: 'jev.check.requested', project: 'demo', correlationId: sent.event.correlationId });
  const checking = deriveCoordination(readCoordination({ file: logs.file, shared: logs.shared }).events, { now: Date.parse(sent.event.at) + 2000 });
  const liveChecking = AM.deriveOrchestrator({ ...base, coordination: checking });
  assert.equal(liveChecking.coordination.hermes.state, 'running');
  assert.equal(liveChecking.coordination.jev.stateLabel, 'Checking');
  assert.equal(liveChecking.coordination.jev.active, true);

  record(logs, {
    type: 'jev.check.completed', project: 'demo', correlationId: sent.event.correlationId,
    data: { verdict: 'accept', probability: 0.8 }
  });
  const returned = deriveCoordination(readCoordination({ file: logs.file, shared: logs.shared }).events, { now: Date.parse(sent.event.at) + 3000 });
  const liveReturned = AM.deriveOrchestrator({ ...base, coordination: returned });
  assert.equal(liveReturned.coordination.jev.stateLabel, 'JEV returned: accept');
  assert.equal(liveReturned.coordination.jev.active, false);
});

test('recovery cannot recommend reassignment without an Orchestrator decision', () => {
  const worker = { id: 'pi', ready: true, dispatchable: true, capabilities: ['x'], permissions: [], capacity: { status: 'idle' } };
  const reassign = planRecovery({ task: { attempts: 1, capabilities: ['x'], failedAgents: ['codex'] }, workers: [worker] });
  assert.equal(reassign.action, 'reassign');
  assert.ok(reassign.requires.includes('orchestrator-decision'));
  assert.equal(reassign.decisionRequired, true);
  assert.equal(reassign.authority, 'orchestrator');
  const decompose = planRecovery({ task: { attempts: 1, capabilities: ['x'], failedAgents: ['pi'], decomposable: true }, workers: [worker] });
  assert.ok(decompose.requires.includes('orchestrator-decision'));
  const escalate = planRecovery({ task: { attempts: 1, capabilities: ['x'], failedAgents: ['pi'] }, workers: [worker] });
  assert.ok(escalate.requires.includes('orchestrator-decision'));
  const exhausted = planRecovery({ task: { attempts: 2 }, workers: [worker] });
  assert.ok(exhausted.requires.includes('orchestrator-decision'));
});
