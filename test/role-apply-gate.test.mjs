import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRoleApply } from '../src/role-validate.mjs';

const now = Date.parse('2026-12-13T00:00:00.000Z');
const cfg = { provider: 'deepseek', model: 'deepseek-chat' };
const providers = [{ id: 'deepseek', models: ['deepseek-chat'] }];
const liveTest = { ok: true, modelFound: true, roleId: 'hermes', provider: 'deepseek', model: 'deepseek-chat', at: new Date(now).toISOString() };
const accepted = { decision: 'accept', ref: 'jev-1', p: 0.9 };
const gate = (options = {}) => validateRoleApply('hermes', cfg, providers, { now, test: liveTest, jev: accepted, ...options });

test('role apply gate accepts when assignment, live test, and JEV all pass', () => {
  const result = gate();
  assert.deepEqual(result, {
    ok: true,
    blocked: false,
    checks: { assignment: true, minClass: true, liveTest: true, jev: true },
    errors: [],
    override: null
  });
});

test('role apply gate collects independent assignment, live test, and JEV failures', () => {
  const assignment = validateRoleApply('hermes', { provider: 'missing', model: 'x' }, providers, { now, test: { ...liveTest, provider: 'missing', model: 'x' }, jev: accepted });
  assert.equal(assignment.blocked, true);
  assert.match(assignment.errors.join('\n'), /provider "missing" is not registered/);

  const testFailure = gate({ test: { ...liveTest, ok: false } });
  assert.equal(testFailure.blocked, true);
  assert.match(testFailure.errors.join('\n'), /current matching successful live test/);

  const jevFailure = gate({ jev: { decision: 'unavailable' } });
  assert.equal(jevFailure.blocked, true);
  assert.match(jevFailure.errors.join('\n'), /JEV must accept/);
});

test('role apply gate rejects stale, mismatched, and undated live tests', () => {
  for (const testResult of [
    { ...liveTest, at: new Date(now - 10 * 60 * 1000 - 1).toISOString() },
    { ...liveTest, model: 'other-model' },
    { ...liveTest, provider: 'other-provider' },
    { ...liveTest, at: undefined }
  ]) {
    const result = gate({ test: testResult });
    assert.equal(result.blocked, true);
    assert.equal(result.checks.liveTest, false);
    assert.match(result.errors.join('\n'), /current matching successful live test/);
  }
});

test('JEV escalation can be overridden, but the override cannot bypass live test', () => {
  const override = { by: 'operator', reason: 'reviewed manually' };
  const result = gate({ jev: { decision: 'escalate' }, override });
  assert.equal(result.ok, true);
  assert.deepEqual(result.override, { ...override, at: new Date(now).toISOString() });

  const failedTest = gate({ test: { ...liveTest, ok: false }, jev: { decision: 'escalate' }, override });
  assert.equal(failedTest.blocked, true);
  assert.equal(failedTest.checks.jev, true);
  assert.match(failedTest.errors.join('\n'), /current matching successful live test/);
});

test('an override requires non-empty by and reason', () => {
  for (const override of [{ by: '', reason: 'because' }, { by: 'operator', reason: '  ' }, { by: 'operator' }]) {
    const result = gate({ jev: { decision: 'error' }, override });
    assert.equal(result.blocked, true);
    assert.equal(result.checks.jev, false);
    assert.equal(result.override, null);
  }
});

test('only the global orchestrator role gets the top-tier minimum-class gate', () => {
  const anthropic = [{ id: 'anthropic', models: ['claude-flash-5-5'] }];
  const flash = { provider: 'anthropic', model: 'claude-flash-5-5' };
  const testResult = { ok: true, roleId: 'orchestrator', provider: flash.provider, model: flash.model, at: new Date(now).toISOString() };
  const orchestrator = validateRoleApply('orchestrator', flash, anthropic, { now, test: testResult, jev: accepted });
  assert.equal(orchestrator.blocked, true);
  assert.equal(orchestrator.checks.minClass, false);
  assert.match(orchestrator.errors.join('\n'), /model "claude-flash-5-5" is below the orchestrator minimum class/);

  const reviewerTest = { ...testResult, roleId: 'reviewer' };
  const reviewer = validateRoleApply('reviewer', flash, anthropic, { now, test: reviewerTest, jev: accepted });
  assert.equal(reviewer.ok, true, reviewer.errors.join('\n'));
  assert.equal(reviewer.checks.minClass, true);
});
