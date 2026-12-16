import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ASSESSMENT_DEFAULTS, createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { readPinnedRoles } from './helpers/pinned-roles.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';

const cooldown = 5 * 60_000;
const availabilityReason = 'model availability or capabilities changed';

async function setup(t, { fallbackReady = false, ranking, config, impact, hiddenPrimary = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-reassess-loop-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'jobs.jsonl');
  const agents = ['codex', 'goose', 'muse'].map((id) => ({
    id, enabled: true, ready: id !== 'goose' || fallbackReady, dispatchable: true,
    currentModel: `${id}-model`, models: [{ id: `${id}-model`, available: true }]
  }));
  const [primary, fallback, unrelated] = agents;
  if (hiddenPrimary) {
    primary.models = [];
    primary.runnable = [primary.currentModel];
  }
  const fleet = {
    ok: true, assignmentSource: 'local', hash: 'fleet', policy: { exclude: [] },
    lanes: [primary, fallback].map(({ id }) => ({ agent: id, lane: 'core', capabilities: ['core'], permissions: [] }))
  };
  const offline = async () => ({ ok: false, error: 'offline fixture' });
  const events = [];
  const inbox = [];
  let decision = { ok: true, outcome: 'accept', via: 'jev', provider: 'jev', probability: 0.95 };
  const assess = t.mock.fn(async (input) => {
    events.push({ type: 'jev.check.requested', agent: input.coordination.agent });
    return { ...decision, fetchedAt: new Date(now).toISOString() };
  });
  let now = Date.parse('2026-12-16T00:00:00Z');
  const open = () => {
    const store = createAssessmentStore({ file });
    const assessor = createAssessor({
      briefCommitted: okBriefCommitted, readRoles: readPinnedRoles,
      store, cache: createEvidenceCache({ file: null }), now: () => now, config,
      readCaps: () => ({ generatedAt: new Date(now).toISOString(), agents }),
      readFleet: () => fleet, readRegistrySnapshot: () => null,
      readEvents: () => [], readProviderCredits: () => ({}),
      record: (event) => { events.push(event); return { ok: true, event }; }, inbox: (event) => inbox.push(event),
      aa: offline, modelgrep: offline, ranking: ranking || offline, assess,
      dispatch: async () => assert.fail('dispatch requires authorization')
    });
    return { store, assessor };
  };
  const { store, assessor } = open();
  const submit = (id) => assessor.submit({
    id, project: 'test', projectRoot: dir, objective: 'test reassessment', impact,
    deliverable: 'module', acceptance: ['tests pass'], files: ['src/test.mjs'], verify: 'npm test',
    taskType: 'core', brief: path.join(dir, 'brief.md'), authorization: { by: 'claude', dispatch: false }
  });
  const { job } = submit('reassess-loop');
  const { job: qualified } = await assessor.run(job.id);
  assert.equal(qualified.state, 'qualified');
  assert.deepEqual(qualified.requires, ['dispatch-authorization']);
  return {
    store, assessor, open, submit, qualified, primary, fallback, unrelated, agents, events, inbox, assess,
    decideWith: (verdict) => { decision = { ...decision, ...verdict }; },
    advance: (ms) => { now += ms; },
    journal: () => fs.readFileSync(file, 'utf8')
  };
}

const reports = (s) => s.events.filter((event) => event.type === 'supervision.report');
const jevRequests = (s) => s.events.filter((event) => event.type === 'jev.check.requested');

test('50 ticks of unrelated availability changes leave a qualified job alone', async (t) => {
  const s = await setup(t);
  let triggered = 0;
  for (let i = 0; i < 50; i += 1) {
    s.advance(4_000);
    s.unrelated.ready = !s.unrelated.ready;
    triggered += (await s.assessor.tick()).triggered.length;
  }
  const after = s.store.get(s.qualified.id);
  t.diagnostic(`50 ticks: ${after.run - s.qualified.run} reassessments, ${jevRequests(s).length - 1} new JEV requests, ${reports(s).length} total reports`);
  assert.equal(after.run, s.qualified.run);
  assert.equal(triggered, 0);
  assert.equal(s.assess.mock.callCount(), 1);
});

test('loss of the proposed lane reassesses against the remaining eligible lane', async (t) => {
  const s = await setup(t, { fallbackReady: true });
  assert.equal(s.qualified.steps.local.proposed.agent, s.primary.id);
  s.primary.models[0].available = false;
  assert.deepEqual((await s.assessor.tick()).triggered, [{ id: s.qualified.id, reason: availabilityReason }]);
  const next = s.store.get(s.qualified.id);
  assert.equal(next.run, s.qualified.run + 1);
  assert.equal(next.steps.local.proposed.agent, s.fallback.id);
  assert.deepEqual(jevRequests(s).map(({ agent }) => agent), [s.primary.id, s.fallback.id]);
});

test('availability reassessments share a five-minute cooldown across assessor instances', async (t) => {
  const s = await setup(t, { fallbackReady: true });
  s.primary.ready = false;
  await s.assessor.tick();
  const first = s.store.get(s.qualified.id);
  assert.equal(first.run, s.qualified.run + 1);
  const restarted = s.open();
  s.primary.ready = true;
  s.advance(cooldown - 1);
  await restarted.assessor.tick();
  assert.equal(restarted.store.get(first.id).run, first.run);
  assert.equal(s.assess.mock.callCount(), 2);
  s.advance(1);
  await restarted.assessor.tick();
  assert.equal(restarted.store.get(first.id).run, first.run + 1);
  assert.equal(s.assess.mock.callCount(), 3);
  assert.equal(ASSESSMENT_DEFAULTS.reassessCooldownMs, cooldown);
});

test('50 ticks of a changing eligible set with a stable proposal trigger one reassessment', async (t) => {
  const s = await setup(t);
  for (let i = 0; i < 50; i += 1) {
    s.advance(4_000);
    s.fallback.ready = !s.fallback.ready;
    await s.assessor.tick();
  }
  const after = s.store.get(s.qualified.id);
  t.diagnostic(`50 ticks: ${after.run - s.qualified.run} reassessments, ${jevRequests(s).length - 1} new JEV requests, ${reports(s).length} total reports`);
  assert.equal(after.run, s.qualified.run + 1);
  assert.deepEqual(after.steps.local.shortlist.map(({ agent }) => agent), [s.primary.id, s.fallback.id]);
  assert.deepEqual(jevRequests(s).map(({ agent }) => agent), [s.primary.id, s.primary.id]);
  assert.equal(reports(s).length, 1);
});

test('identical proposal after replaying the evidence ranking writes no journal record or JEV request', async (t) => {
  const s = await setup(t, { fallbackReady: true, ranking: async () => ({
    ok: true, count: 2, data: [{ id: 'goose-model' }, { id: 'codex-model' }]
  }) });
  assert.equal(s.qualified.steps.local.proposed.agent, s.fallback.id);
  const before = s.journal();
  s.primary.models.push({ id: 'another-codex-model', available: true });
  await s.assessor.tick();
  assert.equal(s.store.get(s.qualified.id).run, s.qualified.run);
  assert.equal(s.journal(), before);
  assert.equal(jevRequests(s).length, 1);
});

test('50 ticks report only changes to the authorization wait state', async (t) => {
  const s = await setup(t, { fallbackReady: true, config: { reassessCooldownMs: 0 } });
  for (let i = 0; i < 49; i += 1) {
    s.advance(4_000);
    s.primary.ready = !s.primary.ready;
    await s.assessor.tick();
  }
  s.advance(4_000);
  s.fallback.ready = false;
  await s.assessor.tick();

  const after = s.store.get(s.qualified.id);
  t.diagnostic(`50 ticks: ${after.run - s.qualified.run} reassessments, ${reports(s).length} total reports`);
  assert.equal(after.state, 'blocked');
  assert.deepEqual(reports(s).map(({ status, requires }) => [status, requires]), [
    ['qualified', ['dispatch-authorization']], ['blocked', ['orchestrator-decision']]
  ]);
  await s.assessor.tick();
  assert.equal(reports(s).length, 2);
});

test('cooldown suppresses benign churn but immediately replaces or blocks a lost proposal', async (t) => {
  const s = await setup(t);
  const id = s.qualified.id;
  s.fallback.ready = true;
  await s.assessor.tick();
  const first = s.store.get(id);
  assert.equal(first.run, s.qualified.run + 1);
  assert.ok(first.lastAvailabilityReassessedAt);
  s.advance(1_000);
  s.fallback.ready = false;
  for (let i = 0; i < 4; i += 1) {
    s.unrelated.ready = !s.unrelated.ready;
    assert.deepEqual((await s.assessor.tick()).triggered, []);
  }
  s.fallback.ready = true;
  s.primary.models[0].available = false;
  assert.deepEqual((await s.assessor.tick()).triggered, [{ id, reason: availabilityReason }]);
  assert.equal(s.store.get(id).steps.local.proposed.agent, s.fallback.id);

  s.agents.splice(s.agents.indexOf(s.fallback), 1);
  assert.deepEqual((await s.assessor.tick()).triggered, [{ id, reason: availabilityReason }]);
  assert.equal(s.store.get(id).state, 'blocked');
});

test('a capacity wait becomes blocked inside the cooldown when all lanes exhaust credit', async (t) => {
  const s = await setup(t);
  const id = s.qualified.id;
  s.fallback.ready = true;
  for (const agent of [s.primary, s.fallback]) agent.capacity = { status: 'busy' };
  await s.assessor.tick();
  const waiting = s.store.get(id);
  assert.deepEqual(waiting.requires, ['capacity']);
  assert.ok(waiting.lastAvailabilityReassessedAt);
  s.advance(1_000);
  for (const agent of [s.primary, s.fallback]) agent.capacity.tokenHeadroom = 'exhausted';
  assert.deepEqual((await s.assessor.tick()).triggered, [{ id, reason: availabilityReason }]);
  assert.equal(s.store.get(id).state, 'blocked');
});

test('a hidden runnable model can disappear without changing the capability hash', async (t) => {
  const s = await setup(t, { hiddenPrimary: true, ranking: async () => ({
    ok: true, count: 2, data: [{ id: 'codex-model' }, { id: 'goose-model' }]
  }) });
  const id = s.qualified.id;
  s.fallback.ready = true;
  await s.assessor.tick();
  const first = s.store.get(id);
  assert.ok(first.lastAvailabilityReassessedAt);
  assert.equal(first.steps.local.proposed.agent, s.primary.id);

  s.primary.runnable = [];
  assert.deepEqual((await s.assessor.tick()).triggered, [{ id, reason: availabilityReason }]);
  const after = s.store.get(id);
  assert.equal(after.steps.local.capsHash, first.steps.local.capsHash);
  assert.equal(after.steps.local.proposed.agent, s.fallback.id);
});

test('changed escalation verdicts and proposals report and reach the inbox once', async (t) => {
  const s = await setup(t, { fallbackReady: true, impact: 'high' });
  const id = s.qualified.id;
  const reassess = async () => {
    s.advance(1_000);
    assert.equal(s.assessor.decide({ assessmentId: id, decision: 'reassess', by: 'claude' }).ok, true);
    const { job } = await s.assessor.run(id);
    assert.equal(job.state, 'awaiting-orchestrator');
    return job;
  };
  s.decideWith({ outcome: 'escalate', confidence: 0.2, level: 'plausible' });
  const unsure = await reassess();
  assert.equal(unsure.steps.jev.jevClass, 'unsure');
  s.decideWith({ confidence: 0.8, level: 'wrong' });
  const objects = await reassess();
  assert.equal(objects.steps.jev.jevClass, 'objects');
  assert.equal(objects.summary, unsure.summary);
  assert.equal(reports(s).length, 3);

  s.primary.ready = false;
  const fallback = await reassess();
  assert.equal(fallback.steps.local.proposed.agent, s.fallback.id);
  await reassess();
  assert.deepEqual(reports(s).slice(1).map((event) => [event.detail, event.data.jevClass]), [
    [unsure.summary, 'unsure'], [objects.summary, 'objects'], [fallback.summary, 'objects']
  ]);
  assert.deepEqual(s.inbox, reports(s));
});

test('a change in the blocking reason emits a new hold even with no proposal', async (t) => {
  const s = await setup(t);
  const id = s.qualified.id;
  s.primary.ready = false;
  await s.assessor.tick();
  const first = s.store.get(id);
  assert.equal(first.state, 'blocked');
  s.primary.ready = true;
  s.primary.enabled = false;
  for (let i = 0; i < 2; i += 1) {
    assert.equal(s.assessor.decide({ assessmentId: id, decision: 'reassess', by: 'claude' }).ok, true);
    const { job } = await s.assessor.run(id);
    assert.equal(job.state, 'blocked');
    assert.match(job.summary, /codex: disabled/);
  }
  assert.deepEqual(reports(s).slice(1).map((event) => event.detail), [first.summary, s.store.get(id).summary]);
  assert.deepEqual(s.inbox, reports(s));
});

test('a local queue keeps the evidence-ranked authorization wait after unrelated hash churn', async (t) => {
  const s = await setup(t, { fallbackReady: true, ranking: async () => ({
    ok: true, count: 2, data: [{ id: 'goose-model' }, { id: 'codex-model' }]
  }) });
  assert.equal(s.qualified.steps.local.proposed.agent, s.fallback.id);
  for (const agent of [s.primary, s.fallback]) agent.capacity = { status: 'busy' };
  s.unrelated.ready = false;
  assert.deepEqual((await s.assessor.tick()).triggered, []);
  const after = s.store.get(s.qualified.id);
  assert.equal(after.run, s.qualified.run);
  assert.deepEqual(after.requires, ['dispatch-authorization']);
});

test('two ticks racing across a full journal reload queue exactly one reassessment', async (t) => {
  const s = await setup(t, { fallbackReady: true });
  const peer = s.open();
  const id = s.qualified.id;
  s.primary.ready = false;
  const peerSubmit = peer.store.submit.bind(peer.store);
  t.mock.method(peer.store, 'submit', (...args) => {
    const before = peer.store.view().find((job) => job.id === id);
    const { atime, mtimeMs } = fs.statSync(peer.store.file);
    fs.utimesSync(peer.store.file, atime, (mtimeMs + 2_000) / 1000);
    const reloaded = peer.store.view().find((job) => job.id === id);
    assert.notEqual(reloaded, before);
    assert.deepEqual(reloaded, before);
    return peerSubmit(...args);
  });
  const submit = s.store.submit.bind(s.store);
  let peerTick;
  t.mock.method(s.store, 'submit', (...args) => {
    peerTick = peer.assessor.tick({ maxRuns: 0 });
    return submit(...args);
  });
  const firstTick = await s.assessor.tick({ maxRuns: 0 });
  assert.deepEqual((await peerTick).triggered, [{ id, reason: availabilityReason }]);
  assert.deepEqual(firstTick.triggered, []);
  assert.equal(s.store.get(id).run, s.qualified.run + 1);
  const replacements = s.journal().trim().split('\n').map(JSON.parse)
    .filter((record) => record.id === id && record.state === 'queued' && record.run > s.qualified.run);
  assert.equal(replacements.length, 1);
});

test('each qualified run checks a divergent hash only once, even when hashes alternate', async (t) => {
  const s = await setup(t, { fallbackReady: true });
  const second = s.submit('second-job').job;
  assert.deepEqual((await s.assessor.run(second.id)).job.requires, ['dispatch-authorization']);
  const dryAgents = t.mock.method(s.store, 'dryAgents');
  s.unrelated.ready = false;
  for (let tick = 0; tick < 5; tick += 1) {
    assert.deepEqual((await s.assessor.tick()).triggered, []);
  }
  assert.equal(dryAgents.mock.callCount(), 2);

  s.unrelated.ready = true;
  s.unrelated.currentModel = 'other-model';
  await s.assessor.tick();
  assert.equal(dryAgents.mock.callCount(), 4);
  s.unrelated.ready = false;
  s.unrelated.currentModel = 'muse-model';
  await s.assessor.tick();
  assert.equal(dryAgents.mock.callCount(), 4);

  assert.equal(s.assessor.decide({ assessmentId: second.id, decision: 'reassess', by: 'claude' }).ok, true);
  s.unrelated.ready = true;
  assert.equal((await s.assessor.run(second.id)).job.state, 'qualified');
  s.unrelated.ready = false;
  dryAgents.mock.resetCalls();
  await s.assessor.tick();
  assert.equal(dryAgents.mock.callCount(), 1);
});
