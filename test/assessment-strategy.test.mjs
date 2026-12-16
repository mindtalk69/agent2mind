// Scheduler resolution: the assessment layer's default readRoles is
// project-aware — a bound strategy revision supplies the roles, anything
// unbound falls back to the global roles.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { loadRoles, roleConfig } from '../src/role-config.mjs';
import * as ST from '../src/strategy-store.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const providers = [{ id: 'anthropic' }, { id: 'openrouter' }, { id: 'azure-openai' }];
const OLD_ENV = process.env.AGENT2MIND_STRATEGIES;
const OLD_ROLES_ENV = process.env.AGENT2MIND_ROLES;
let dir;
test.before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-assess-strat-'));
  process.env.AGENT2MIND_STRATEGIES = dir;
  process.env.AGENT2MIND_ROLES = path.join(dir, 'roles.json');
});
test.after(() => {
  if (OLD_ENV === undefined) delete process.env.AGENT2MIND_STRATEGIES;
  else process.env.AGENT2MIND_STRATEGIES = OLD_ENV;
  if (OLD_ROLES_ENV === undefined) delete process.env.AGENT2MIND_ROLES;
  else process.env.AGENT2MIND_ROLES = OLD_ROLES_ENV;
  fs.rmSync(dir, { recursive: true, force: true });
});

const goodRoles = () => ({
  orchestrator: { provider: 'anthropic', model: 'claude-opus-4-5' },
  hermes: { provider: 'openrouter', model: 'strat-hermes-model' },
  'jev-decision': { provider: 'azure-openai', model: 'jev-latest' },
  reviewer: { provider: 'openrouter', model: 'some/model' }
});
const goodPolicy = () => ({
  decision: { primary: 'jev-decision', highImpactHoldOnEscalate: true },
  execution: { maxDirectExecutionMinutes: 30, maxDirectExecutionCostUsd: 5 },
  validation: { reviewerPolicy: 'mandatory', reverifyDays: 14 }
});

test('default readRoles: bound project resolves the revision, unbound falls back', () => {
  const saved = ST.saveStrategyRevision('wired', { roles: goodRoles(), policy: goodPolicy() }, { providers, agents: [] });
  assert.equal(saved.ok, true, (saved.errors || []).join('; '));
  const assigned = ST.assignStrategy('wired-proj', { strategy: 'wired', revision: 1 });
  assert.equal(assigned.ok, true, (assigned.errors || []).join('; '));

  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-assess-store-'));
  const assessor = createTestAssessor({
    store: createAssessmentStore({ file: path.join(storeDir, 'a.jsonl') }),
    cache: createEvidenceCache({ file: null }),
    readCaps: () => null, readRegistryVersion: () => null, readEvents: () => [],
    readFleet: () => ({ ok: true })
    // no readRoles override: the project-aware default is under test
  });
  try {
    // B1: the bound revision resolves as the roles document itself — the same
    // shape as loadRoles() — with provenance in the separate export.
    const bound = assessor.deps.readRoles({ project: 'wired-proj' });
    assert.ok(!('source' in bound));
    assert.equal(bound.roles.hermes.model, 'strat-hermes-model');
    assert.deepEqual(ST.strategySourceForProject('wired-proj'), { strategy: 'wired', revision: 1 });
    // Unbound projects fall back to the global roles document exactly.
    const global = loadRoles();
    for (const free of [assessor.deps.readRoles({ project: 'no-such-binding' }), assessor.deps.readRoles()]) {
      assert.deepEqual(roleConfig(free.roles || free, 'reviewer'), roleConfig(global.roles || global, 'reviewer'));
    }
    assert.equal(ST.strategySourceForProject('no-such-binding'), 'global');
  } finally {
    ST.assignStrategy('wired-proj', { strategy: null });
    fs.rmSync(storeDir, { recursive: true, force: true });
  }
});

test('bound project resolves its strategy decision profile through the assessor roles (opencode F1)', async () => {
  const { resolveDecisionProfile } = await import('../src/decision-profile.mjs');
  const doc = {
    roles: goodRoles(),
    decisionProfiles: { 'bound-main': { provider: 'jev', fallback: [] } },
    defaultDecisionProfile: 'bound-main'
  };
  const saved = ST.saveStrategyRevision('wired-decision', { roles: doc, policy: goodPolicy() }, { providers, agents: [] });
  assert.equal(saved.ok, true, (saved.errors || []).join('; '));
  const assigned = ST.assignStrategy('wired-decision-proj', { strategy: 'wired-decision', revision: 1 });
  assert.equal(assigned.ok, true, (assigned.errors || []).join('; '));

  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-assess-dec-'));
  const assessor = createTestAssessor({
    store: createAssessmentStore({ file: path.join(storeDir, 'a.jsonl') }),
    cache: createEvidenceCache({ file: null }),
    readCaps: () => null, readRegistryVersion: () => null, readEvents: () => [],
    readFleet: () => ({ ok: true })
    // no readRoles override: the project-aware default is under test
  });
  try {
    // The exact inputs the assessment decision gates (dispatch and recovery)
    // feed resolveDecisionProfile: the bound project's roles carry its profile.
    const boundProfile = resolveDecisionProfile({}, assessor.deps.readRoles({ project: 'wired-decision-proj' }));
    assert.equal(boundProfile.ok, true);
    assert.ok(!boundProfile.implicit, 'bound profile is explicit, not implicit');
    assert.equal(boundProfile.name, 'bound-main');
    assert.equal(boundProfile.provider, 'jev');
    // An unbound project with no configured decision profile uses the implicit default.
    const freeProfile = resolveDecisionProfile({}, assessor.deps.readRoles({ project: 'no-such-decision-binding' }));
    assert.equal(freeProfile.ok, true);
    assert.equal(freeProfile.implicit, true);
  } finally {
    ST.assignStrategy('wired-decision-proj', { strategy: null });
    fs.rmSync(storeDir, { recursive: true, force: true });
  }
});

// pi B1: the MS Decision execution path runs under the job's project roles, not
// the global ms-decision role. The injected assess recorder sees the merged
// config the adapter builds, so it observes the role the real assess would run.
function msRoleSetup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-ms-role-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const agent = { id: 'codex', enabled: true, ready: true, dispatchable: true,
    currentModel: 'test-model', models: [{ id: 'test-model', available: true }] };
  const seenRoles = [];
  const assessor = createTestAssessor({
    store, cache: createEvidenceCache({ file: null }),
    config: { assessor: { provider: 'jev' } },
    readCaps: () => ({ generatedAt: new Date().toISOString(), agents: [agent] }),
    // no readRoles override: the project-aware default is under test
    readFleet: () => ({ ok: true, assignmentSource: 'local', policy: { exclude: [] },
      lanes: [{ agent: agent.id, lane: 'core', model: agent.currentModel }] }),
    readRegistrySnapshot: () => ({ version: 'registry-test', models: {}, workers: [{
      project: 'ms-proj', worker: agent.id, key: 'ms-proj/codex', lane: 'core',
      configured: { model: agent.currentModel }, observed: { model: agent.currentModel },
      readiness: { modelAvailable: true, ready: true, dispatchable: true, caveats: [] }, outcomes: {}
    }] }),
    readEvents: () => [], record: () => ({}),
    aa: async () => ({ ok: false, error: 'offline fixture' }),
    modelgrep: async () => ({ ok: false, error: 'offline fixture' }),
    ranking: async () => ({ ok: false, error: 'offline fixture' }),
    assess: async (input, config) => {
      seenRoles.push(config?.role);
      return { ok: true, outcome: 'accept', provider: 'jev', model: 'jev-latest',
        probability: 0.9, confidence: 0.9, fetchedAt: new Date().toISOString() };
    },
    dispatch: async () => ({ ok: true }),
    readRunStatus: () => ({ state: 'failed', exit: 1, commits: 0, logTail: 'network timeout' })
  });
  const submit = (id, project) => assessor.submit({
    id, project, projectRoot: dir, objective: 'test assessment', deliverable: 'module',
    acceptance: ['tests pass'], files: ['src/test.mjs'], verify: 'npm test', taskType: 'core',
    brief: path.join(dir, 'brief.md'), authorization: { by: 'claude', dispatch: true },
    impact: 'low', routine: true
  }).job;
  return { assessor, store, submit, seenRoles };
}

test('bound project assignment runs MS Decision under the project ms-decision role', async (t) => {
  const roles = { ...goodRoles(), 'ms-decision': { provider: 'azure-openai', model: 'project-ms-model' } };
  assert.equal(ST.saveStrategyRevision('wired-ms-assign', { roles, policy: goodPolicy() }, { providers, agents: [] }).ok, true);
  assert.equal(ST.assignStrategy('ms-proj', { strategy: 'wired-ms-assign', revision: 1 }).ok, true);
  try {
    const s = msRoleSetup(t);
    const { job } = await s.assessor.run(s.submit('ms-assign', 'ms-proj').id);
    assert.equal(job.state, 'dispatched');
    assert.equal(s.seenRoles.length, 1);
    assert.equal(s.seenRoles[0]?.model, 'project-ms-model');
  } finally {
    ST.assignStrategy('ms-proj', { strategy: null });
  }
});

test('bound project recovery runs MS Decision under the project ms-decision role', async (t) => {
  const roles = { ...goodRoles(), 'ms-decision': { provider: 'azure-openai', model: 'project-ms-model' } };
  assert.equal(ST.saveStrategyRevision('wired-ms-recovery', { roles, policy: goodPolicy() }, { providers, agents: [] }).ok, true);
  assert.equal(ST.assignStrategy('ms-proj', { strategy: 'wired-ms-recovery', revision: 1 }).ok, true);
  try {
    const s = msRoleSetup(t);
    const { job: assigned } = await s.assessor.run(s.submit('ms-assigned', 'ms-proj').id);
    assert.equal(assigned.state, 'dispatched');
    const failed = s.submit('ms-recovery', 'ms-proj');
    const current = s.store.get(failed.id);
    s.store.put({ ...current, state: 'dispatched', steps: { ...current.steps,
      local: assigned.steps.local,
      dispatch: { agent: 'codex', branch: 'ms-branch' }, completion: { branch: 'ms-branch' } } });
    assert.ok(s.store.claimCompletion(failed.id, {
      state: 'failed', exit: 1, commits: 0, logTail: 'network timeout', branch: 'ms-branch'
    }, { run: current.run, now: Date.now() }));
    await s.assessor.failure({ assessmentId: failed.id, stopped: true, summary: 'worker failed', log: 'network timeout' });
    assert.equal(s.seenRoles.length, 2);
    assert.equal(s.seenRoles[1]?.model, 'project-ms-model');
  } finally {
    ST.assignStrategy('ms-proj', { strategy: null });
  }
});

test('unbound project MS Decision runs under the global ms-decision role', async (t) => {
  const s = msRoleSetup(t);
  const { job } = await s.assessor.run(s.submit('ms-free', 'no-such-ms-binding').id);
  assert.equal(job.state, 'dispatched');
  assert.equal(s.seenRoles.length, 1);
  const global = loadRoles();
  assert.equal(s.seenRoles[0]?.model, roleConfig(global.roles || global, 'ms-decision').model);
});
