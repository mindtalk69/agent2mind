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

test('default readRoles: bound project resolves the revision, unbound falls back', { todo: 'scheduler wiring reverted 2026-12-08 (pi review B1); restored by the strategies fix task' }, () => {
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
    const bound = assessor.deps.readRoles({ project: 'wired-proj' });
    assert.deepEqual(bound.source, { strategy: 'wired', revision: 1 });
    assert.equal(bound.roles.roles.hermes.model, 'strat-hermes-model');
    const free = assessor.deps.readRoles({ project: 'no-such-binding' });
    assert.deepEqual(free.source, 'global');
    const bare = assessor.deps.readRoles();
    assert.deepEqual(bare.source, 'global');
  } finally {
    fs.rmSync(storeDir, { recursive: true, force: true });
  }
});
