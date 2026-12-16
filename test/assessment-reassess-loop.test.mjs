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

async function setup(t, { fallbackReady = false, ranking, config } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-reassess-loop-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'jobs.jsonl');
  const agents = ['codex', 'goose', 'muse'].map((id) => ({
    id, enabled: true, ready: id !== 'goose' || fallbackReady, dispatchable: true,
    currentModel: `${id}-model`, models: [{ id: `${id}-model`, available: true }]
  }));
  const [primary, fallback, unrelated] = agents;
  const fleet = {
    ok: true, assignmentSource: 'local', hash: 'fleet', policy: { exclude: [] },
    lanes: [primary, fallback].map(({ id }) => ({ agent: id, lane: 'core', capabilities: ['core'], permissions: [] }))
  };
  const offline = async () => ({ ok: false, error: 'offline fixture' });
  const events = [];
  const assess = t.mock.fn(async (input) => {
    events.push({ type: 'jev.check.requested', agent: input.coordination.agent });
    return { ok: true, outcome: 'accept', via: 'jev', provider: 'jev', probability: 0.95 };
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
      record: (event) => { events.push(event); return { ok: true, event }; }, inbox: () => {},
      aa: offline, modelgrep: offline, ranking: ranking || offline, assess,
      dispatch: async () => assert.fail('dispatch requires authorization')
    });
    return { store, assessor };
  };
  const { store, assessor } = open();
  const { job } = assessor.submit({
    id: 'reassess-loop', project: 'test', projectRoot: dir, objective: 'test reassessment',
    deliverable: 'module', acceptance: ['tests pass'], files: ['src/test.mjs'], verify: 'npm test',
    taskType: 'core', brief: path.join(dir, 'brief.md'), authorization: { by: 'claude', dispatch: false }
  });
  const { job: qualified } = await assessor.run(job.id);
  assert.equal(qualified.state, 'qualified');
  assert.deepEqual(qualified.requires, ['dispatch-authorization']);
  return {
    store, assessor, open, qualified, primary, fallback, unrelated, events, assess,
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
