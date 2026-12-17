import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { capabilitiesHash, createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { readPinnedRoles } from './helpers/pinned-roles.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';

const availabilityReason = 'model availability or capabilities changed';

async function setup(t, { pinned = false, unadvertised = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-reassess-headroom-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let now = Date.parse('2026-12-16T00:00:00Z');
  const agents = ['codex', 'goose', 'muse'].map((id) => ({
    id, enabled: true, ready: id !== 'goose', dispatchable: true,
    currentModel: `${id}-model`, models: [{ id: `${id}-model`, available: true }]
  }));
  const [primary, fallback, unrelated] = agents;
  primary.capacity = { tokenHeadroom: 'ok', tokenSource: 'fixture' };
  primary.models.push({ id: 'another-codex-model', available: true });
  if (unadvertised) primary.models = [];
  const caps = () => ({ generatedAt: new Date(now).toISOString(), agents });
  const fleet = {
    ok: true, assignmentSource: 'local', hash: 'fleet', policy: { exclude: [] },
    lanes: [primary, fallback].map((agent) => ({
      agent: agent.id, lane: 'core', capabilities: ['core'], permissions: [],
      ...(pinned && agent === primary ? { model: primary.currentModel, verifiedAt: caps().generatedAt } : {})
    }))
  };
  const offline = async () => ({ ok: false, error: 'offline fixture' });
  const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const assessor = createAssessor({
    briefCommitted: okBriefCommitted, readRoles: readPinnedRoles,
    store, cache: createEvidenceCache({ file: null }), now: () => now,
    readCaps: caps, readFleet: () => fleet, readRegistrySnapshot: () => null,
    readEvents: () => [], readProviderCredits: () => ({}),
    record: (event) => ({ ok: true, event }), inbox: () => {},
    aa: offline, modelgrep: offline, ranking: async () => ({
      ok: true, count: 2, data: [{ id: primary.currentModel }, { id: fallback.currentModel }]
    }),
    assess: async () => ({
      ok: true, outcome: 'accept', via: 'jev', provider: 'jev', probability: 0.95, fetchedAt: caps().generatedAt
    }),
    dispatch: async () => assert.fail('dispatch requires authorization')
  });
  const { job } = assessor.submit({
    id: 'reassess-headroom', project: 'test', projectRoot: dir, objective: 'test reassessment',
    deliverable: 'module', acceptance: ['tests pass'], files: ['src/test.mjs'], verify: 'npm test',
    taskType: 'core', brief: path.join(dir, 'brief.md'), authorization: { by: 'claude', dispatch: false }
  });
  assert.equal((await assessor.run(job.id)).job.state, 'qualified');
  fallback.ready = true;
  assert.deepEqual((await assessor.tick()).triggered, [{ id: job.id, reason: availabilityReason }]);
  const qualified = store.get(job.id);
  assert.deepEqual(qualified.requires, ['dispatch-authorization']);
  assert.equal(qualified.lastAvailabilityReassessedAt, caps().generatedAt);
  assert.equal(qualified.steps.local.proposed.agent, primary.id);
  assert.equal(qualified.steps.local.proposed.model, primary.currentModel);
  now += 1_000;
  return { store, assessor, qualified, primary, fallback, unrelated, caps, advance: (ms) => { now += ms; } };
}

test('exhausted headroom replaces the proposal inside the cooldown with the same capability hash', async (t) => {
  const s = await setup(t);
  const { id, run, steps } = s.qualified;
  s.primary.capacity.tokenHeadroom = 'exhausted';
  assert.equal(capabilitiesHash(s.caps()), steps.local.capsHash);
  assert.deepEqual((await s.assessor.tick()).triggered, [{ id, reason: availabilityReason }]);
  assert.equal(s.store.get(id).run, run + 1);
  assert.equal(s.store.get(id).steps.local.proposed.agent, s.fallback.id);
});

test('null headroom and busy status keep the proposal inside the cooldown', async (t) => {
  const s = await setup(t);
  const { id, run, steps } = s.qualified;
  s.primary.capacity = { tokenHeadroom: null, status: 'busy' };
  assert.equal(capabilitiesHash(s.caps()), steps.local.capsHash);
  const dryAgents = t.mock.method(s.store, 'dryAgents');
  assert.deepEqual((await s.assessor.tick()).triggered, []);
  assert.equal(s.store.get(id).run, run);
  assert.equal(dryAgents.mock.callCount(), 0);
});

test('an unpinned model switch replaces the proposal while the old model is advertised', async (t) => {
  const s = await setup(t);
  const { id, run } = s.qualified;
  s.primary.currentModel = 'another-codex-model';
  assert.deepEqual((await s.assessor.tick()).triggered, [{ id, reason: availabilityReason }]);
  const next = s.store.get(id);
  assert.equal(next.run, run + 1);
  assert.equal(next.steps.local.proposed.agent, s.primary.id);
  assert.equal(next.steps.local.proposed.model, s.primary.currentModel);
});

test('a pinned model stays proposed when currentModel switches', async (t) => {
  const s = await setup(t, { pinned: true });
  const { id, run, steps } = s.qualified;
  s.primary.currentModel = 'another-codex-model';
  const dryAgents = t.mock.method(s.store, 'dryAgents');
  assert.deepEqual((await s.assessor.tick()).triggered, []);
  assert.equal(s.store.get(id).run, run);
  assert.equal(s.store.get(id).steps.local.proposed.model, steps.local.proposed.model);
  assert.equal(dryAgents.mock.callCount(), 0);
});

test('headroom suspicion checks once across 20 ticks and recovery checks once', async (t) => {
  const s = await setup(t, { pinned: true, unadvertised: true });
  // Simulate recovery during confirmation so the record stays qualified and
  // subsequent ticks can exercise its memo. The next test covers a stable pin.
  const dryAgents = t.mock.method(s.store, 'dryAgents', () => {
    s.primary.capacity.tokenHeadroom = 'ok';
    return new Map();
  });
  for (let tick = 0; tick < 20; tick += 1) {
    s.primary.capacity.tokenHeadroom = 'exhausted';
    assert.deepEqual((await s.assessor.tick()).triggered, []);
    s.advance(4_000);
  }
  assert.equal(dryAgents.mock.callCount(), 1);

  s.primary.capacity.tokenHeadroom = 'ok';
  for (let tick = 0; tick < 20; tick += 1) {
    assert.deepEqual((await s.assessor.tick()).triggered, []);
    s.advance(4_000);
  }
  assert.equal(dryAgents.mock.callCount(), 2);
  assert.equal(s.store.get(s.qualified.id).run, s.qualified.run);
});

test('a verified unadvertised pin is checked once per hash as snapshots alternate', async (t) => {
  const s = await setup(t, { pinned: true, unadvertised: true });
  const dryAgents = t.mock.method(s.store, 'dryAgents');
  for (let tick = 0; tick < 20; tick += 1) {
    s.unrelated.ready = !s.unrelated.ready;
    assert.deepEqual((await s.assessor.tick()).triggered, []);
    s.advance(4_000);
  }
  assert.equal(dryAgents.mock.callCount(), 2);
  assert.equal(s.store.get(s.qualified.id).run, s.qualified.run);
});
