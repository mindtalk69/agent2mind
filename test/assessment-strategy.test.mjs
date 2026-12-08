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

const providers = [{ id: 'anthropic' }, { id: 'openrouter' }, { id: 'azure-openai' }];
const OLD_ENV = process.env.AGENT2MIND_STRATEGIES;
let dir;
test.before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-assess-strat-'));
  process.env.AGENT2MIND_STRATEGIES = dir;
});
test.after(() => {
  if (OLD_ENV === undefined) delete process.env.AGENT2MIND_STRATEGIES;
  else process.env.AGENT2MIND_STRATEGIES = OLD_ENV;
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
  const assessor = createAssessor({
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
  const assessor = createAssessor({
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
    // An unbound project still resolves the implicit global default.
    const freeProfile = resolveDecisionProfile({}, assessor.deps.readRoles({ project: 'no-such-decision-binding' }));
    assert.equal(freeProfile.ok, true);
    assert.equal(freeProfile.implicit, true);
  } finally {
    ST.assignStrategy('wired-decision-proj', { strategy: null });
    fs.rmSync(storeDir, { recursive: true, force: true });
  }
});
