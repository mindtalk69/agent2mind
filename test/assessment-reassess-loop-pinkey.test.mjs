import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore, readProjectFleet } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { readPinnedRoles } from './helpers/pinned-roles.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';

const availabilityReason = 'model availability or capabilities changed';
const coreModel = 'codex-model';
const reviewModel = 'codex-review-model';
const nextModel = 'another-codex-model';

async function setup(t, { reviewFirst = false, proposedLane = 'core' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-reassess-pinkey-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let now = Date.parse('2026-12-17T00:00:00Z');
  const rankedModels = proposedLane === 'core'
    ? [coreModel, nextModel, reviewModel]
    : [reviewModel, coreModel, nextModel];
  const primary = {
    id: 'codex', enabled: true, ready: true, dispatchable: true, currentModel: coreModel,
    models: rankedModels.map((id) => ({ id, available: true }))
  };
  const caps = () => ({ generatedAt: new Date(now).toISOString(), agents: [primary] });
  const core = { agent: primary.id, lane: 'core', capabilities: ['core'] };
  const review = { agent: primary.id, lane: 'review', capabilities: ['review'] };
  const fleetPath = path.join(dir, 'docs', 'agents', 'fleet.json');
  fs.mkdirSync(path.dirname(fleetPath), { recursive: true });
  const writeFleet = (model) => {
    const reviewLane = { ...review, model };
    const lanes = reviewFirst ? [reviewLane, core] : [core, reviewLane];
    fs.writeFileSync(fleetPath, JSON.stringify({ lanes }));
  };
  writeFleet(reviewModel);
  // Advertise the other lane's model after qualification to start the cooldown.
  const otherModel = primary.models.find(({ id }) => id === (proposedLane === 'core' ? reviewModel : coreModel));
  otherModel.available = false;
  const offline = async () => ({ ok: false, error: 'offline fixture' });
  const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const assessor = createAssessor({
    briefCommitted: okBriefCommitted, readRoles: readPinnedRoles,
    store, cache: createEvidenceCache({ file: null }), now: () => now,
    readCaps: caps, readRegistrySnapshot: () => null,
    readEvents: () => [], readProviderCredits: () => ({}),
    record: (event) => ({ ok: true, event }), inbox: () => {},
    aa: offline, modelgrep: offline, ranking: async () => ({
      ok: true, count: rankedModels.length, data: rankedModels.map((id) => ({ id }))
    }),
    assess: async () => ({
      ok: true, outcome: 'accept', via: 'jev', provider: 'jev', probability: 0.95, fetchedAt: caps().generatedAt
    }),
    dispatch: async () => assert.fail('dispatch requires authorization')
  });
  const { job } = assessor.submit({
    id: 'reassess-pinkey', project: 'test', projectRoot: dir, objective: 'test reassessment',
    deliverable: 'module', acceptance: ['tests pass'], files: ['src/test.mjs'], verify: 'npm test',
    taskType: 'core', brief: path.join(dir, 'brief.md'), authorization: { by: 'claude', dispatch: false }
  });
  assert.equal((await assessor.run(job.id)).job.state, 'qualified');
  otherModel.available = true;
  assert.deepEqual((await assessor.tick()).triggered, [{ id: job.id, reason: availabilityReason }]);
  const qualified = store.get(job.id);
  assert.deepEqual(qualified.requires, ['dispatch-authorization']);
  assert.equal(qualified.lastAvailabilityReassessedAt, caps().generatedAt);
  assert.equal(qualified.steps.local.proposed.lane, proposedLane);
  assert.equal(qualified.steps.local.proposed.model, rankedModels[0]);
  now += 1_000;
  return { store, assessor, qualified, primary, readFleet: () => readProjectFleet(dir), writeFleet };
}

for (const [reviewFirst, name] of [
  [false, 'unpinned core reassesses inside the cooldown when listed before pinned review'],
  [true, 'unpinned core reassesses inside the cooldown when listed after pinned review']
]) {
  test(name, async (t) => {
    const s = await setup(t, { reviewFirst });
    const { id, run, steps } = s.qualified;
    s.primary.currentModel = nextModel;
    assert.equal(s.readFleet().hash, steps.local.fleetHash);
    assert.deepEqual((await s.assessor.tick()).triggered, [{ id, reason: availabilityReason }]);
    const next = s.store.get(id);
    assert.equal(next.run, run + 1);
    assert.equal(next.steps.local.proposed.lane, 'core');
    assert.equal(next.steps.local.proposed.model, nextModel);
  });
}

test('pinned review skips the model-switch check when listed before unpinned core', async (t) => {
  const s = await setup(t, { reviewFirst: true, proposedLane: 'review' });
  const { id, run } = s.qualified;
  s.primary.currentModel = nextModel;
  const dryAgents = t.mock.method(s.store, 'dryAgents');
  assert.deepEqual((await s.assessor.tick()).triggered, []);
  assert.equal(s.store.get(id).run, run);
  assert.equal(dryAgents.mock.callCount(), 0);
});

test('a legacy proposal without a lane name uses the pin on a mixed agent', async (t) => {
  const s = await setup(t, { reviewFirst: true, proposedLane: 'review' });
  const { id, run, steps } = s.qualified;
  delete steps.local.proposed.lane;
  s.store.put(s.qualified);
  s.primary.currentModel = nextModel;
  const dryAgents = t.mock.method(s.store, 'dryAgents');
  assert.deepEqual((await s.assessor.tick()).triggered, []);
  assert.equal(s.store.get(id).run, run);
  assert.equal(dryAgents.mock.callCount(), 0);
});

test('removing the fleet pin enables model-switch reassessment on the new fleet hash', async (t) => {
  const s = await setup(t, { proposedLane: 'review' });
  const { id, run, steps } = s.qualified;
  s.primary.currentModel = nextModel;
  const dryAgents = t.mock.method(s.store, 'dryAgents');
  assert.deepEqual((await s.assessor.tick()).triggered, []);
  assert.equal(dryAgents.mock.callCount(), 0);

  s.writeFleet(null);
  const { hash } = s.readFleet();
  assert.notEqual(hash, steps.local.fleetHash);
  assert.deepEqual((await s.assessor.tick()).triggered, [{ id, reason: 'fleet assignment changed' }]);
  const updated = s.store.get(id);
  assert.equal(updated.run, run + 1);
  assert.equal(updated.steps.local.fleetHash, hash);
  assert.equal(updated.steps.local.proposed.model, nextModel);

  s.primary.currentModel = coreModel;
  assert.deepEqual((await s.assessor.tick()).triggered, [{ id, reason: availabilityReason }]);
  const next = s.store.get(id);
  assert.equal(next.run, run + 2);
  assert.equal(next.steps.local.proposed.model, coreModel);
});
