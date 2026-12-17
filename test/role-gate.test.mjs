import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyRole, readRole } from '../src/role-apply.mjs';
import { createRoleTestStore, gateRoleApply, roleApplyResponse } from '../src/role-gate.mjs';

const now = Date.parse('2026-12-15T00:00:00.000Z');
const at = new Date(now).toISOString();
const opus = { roleId: 'orchestrator', provider: 'anthropic', model: 'claude-opus-5-5' };
const providers = [{ id: 'anthropic', models: ['claude-opus-5-5', 'claude-sonnet-5-5'] }];
const liveTest = { ...opus, ok: true, modelFound: true, at };
const checks = { assignment: true, minClass: true, liveTest: true, jev: true };
const accepted = { ok: true, verdict: 'accept', probability: 0.9, coordination: { event: { id: 'accepted-1' } } };

const gate = (body = opus, options = {}) => gateRoleApply(body, {
  providers, now, tests: { recall: () => liveTest }, check: async () => accepted, ...options
});

function countCheck() {
  let calls = 0;
  return { check: async () => { calls++; return accepted; }, calls: () => calls };
}

function assertBlocked(result, check, error) {
  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
  assert.equal(result.body.ok, false);
  assert.equal(result.body.blocked, true);
  assert.equal(result.body.checks[check], false);
  assert.match(result.body.error, error);
  assert.equal(result.body.error, result.body.errors.join('; '));
}

test('apply ignores client-supplied live evidence and blocks before calling JEV', async () => {
  const jev = countCheck();
  const result = await gate({ ...opus, test: liveTest, liveTest }, { tests: createRoleTestStore(), check: jev.check });
  assertBlocked(result, 'liveTest', /current matching successful live test/);
  assert.equal(jev.calls(), 0);
});

test('stale, mismatched and failed tests block before calling JEV', async () => {
  const jev = countCheck();
  for (const evidence of [
    { ...liveTest, at: new Date(now - 10 * 60 * 1000 - 1).toISOString() },
    { ...liveTest, model: 'claude-sonnet-5-5' },
    { ...liveTest, ok: false }
  ]) {
    const result = await gate(opus, { tests: { recall: () => evidence }, check: jev.check });
    assertBlocked(result, 'liveTest', /current matching successful live test/);
  }
  assert.equal(jev.calls(), 0);
});

test('the test store keeps only the most recent result per role and expires entries', () => {
  let clock = now;
  const tests = createRoleTestStore({ now: () => clock, maxAgeMs: 10 });
  const failed = { ...liveTest, ok: false };
  const reviewer = { ...liveTest, roleId: 'reviewer' };
  assert.equal(tests.recall(opus.roleId), null);
  tests.remember(opus.roleId, liveTest);
  tests.remember(reviewer.roleId, reviewer);
  tests.remember(opus.roleId, failed);
  assert.deepEqual(tests.recall(opus.roleId), failed);
  assert.deepEqual(tests.recall(reviewer.roleId), reviewer);
  clock += 11;
  assert.equal(tests.recall(opus.roleId), null);
});

test('all checks pass for a listed Opus model and Apply reports the previous Claude model', async (t) => {
  const requests = [];
  const result = await gate({ ...opus, provider: ' anthropic ', model: ' claude-opus-5-5 ' }, {
    check: async (request) => { requests.push(request); return accepted; }
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 200);
  assert.deepEqual(result.v.checks, checks);
  assert.equal(result.override, null);
  assert.deepEqual(result.jev, { decision: 'accept', p: 0.9, ref: 'accepted-1' });
  assert.deepEqual(requests, [{
    task: 'Apply role orchestrator -> anthropic/claude-opus-5-5',
    decision: 'Apply role orchestrator to anthropic/claude-opus-5-5',
    candidates: ['anthropic/claude-opus-5-5'], coordination: { project: null, actor: 'dashboard' }
  }]);

  const home = scratch(t);
  const settings = path.join(home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(settings));
  fs.writeFileSync(settings, JSON.stringify({ model: 'old-model' }));
  const before = readRole(result.v.roleId, { home });
  const applied = applyRole(result.v.roleId, result.v, { home });
  assert.equal(applied.ok, true);
  assert.deepEqual(roleApplyResponse(result, applied.before ?? before.model, home), {
    ok: true, ...opus, before: 'old-model', checks
  });
  assert.equal(JSON.parse(fs.readFileSync(settings, 'utf8')).model, 'claude-opus-5-5');
});

test('explicit valid effort and fallback supersede a saved unsupported effort', async () => {
  const stored = { orchestrator: { ...opus, reasoningEffort: 'turbo', fallback: ['claude-sonnet-5-5'] } };
  const jev = countCheck();
  const blocked = await gate(opus, { stored, check: jev.check });
  assertBlocked(blocked, 'assignment', /effort "turbo" is not supported/);
  assert.equal(jev.calls(), 0);

  const result = await gate({ ...opus, reasoningEffort: 'high', fallback: ['claude-sonnet-5-5'] }, { stored });
  assert.equal(result.status, 200);
  assert.equal(result.v.reasoningEffort, 'high');
  assert.deepEqual(result.v.fallback, [{ provider: 'anthropic', model: 'claude-sonnet-5-5' }]);
});

test('an unchanged stale fallback warns on Apply and still requires live-test and JEV evidence', async (t) => {
  const role = { roleId: 'hermes', provider: 'openrouter', model: 'google/gemini-3.1-flash-lite' };
  const fallback = { provider: role.provider, model: 'google/gemini-2.5-flash' };
  const options = {
    providers: [{ id: role.provider, models: [role.model] }],
    stored: { hermes: { ...role, fallback: [fallback] } },
    tests: { recall: () => ({ ...role, ok: true, modelFound: true, at }) }
  };
  const result = await gate(role, options);
  assert.equal(result.ok, true);
  assert.deepEqual(result.v.checks, checks);
  assert.deepEqual(result.stale, [{ kind: 'fallback', index: 0, ...fallback, reason: 'model-not-registered' }]);
  assert.match(result.warnings[0], /gemini-2.5-flash.*model is not registered/);
  const response = roleApplyResponse(result, role.model, scratch(t));
  assert.deepEqual(response.warnings, result.warnings);
  assert.deepEqual(response.stale, result.stale);

  const jev = countCheck();
  const missingTest = await gate(role, { ...options, tests: createRoleTestStore(), check: jev.check });
  assertBlocked(missingTest, 'liveTest', /current matching successful live test/);
  assert.equal(missingTest.body.checks.assignment, true);
  assert.equal(jev.calls(), 0);

  const check = async () => ({ ok: false, error: 'no_api_key' });
  const missingDecision = await gate(role, { ...options, check });
  assertBlocked(missingDecision, 'jev', /JEV must accept/);
  assert.equal(missingDecision.body.checks.assignment, true);
  assert.equal(missingDecision.body.checks.liveTest, true);

  const overridden = await gate({ ...role, override: { reason: 'reviewed' } }, { ...options, check });
  assert.equal(overridden.ok, true);
  const stateDir = scratch(t);
  fs.mkdirSync(path.join(stateDir, 'role-apply-overrides.jsonl'));
  assert.deepEqual(roleApplyResponse(overridden, role.model, stateDir).warnings, [...result.warnings, 'override not recorded']);
});

for (const [decision, check] of [
  ['escalate', async () => ({ ok: true, verdict: 'escalate' })],
  ['unavailable', async () => ({ ok: false, error: 'no_api_key' })],
  ['error', async () => { throw new Error('probe failed'); }]
]) {
  test(`JEV ${decision} blocks Apply unless the operator supplies a reason`, async () => {
    for (const reason of [undefined, '', '  ']) {
      assertBlocked(await gate({ ...opus, override: { reason } }, { check }), 'jev', /JEV must accept/);
    }
    const result = await gate({ ...opus, override: { by: 'client', reason: 'reviewed' } }, { check });
    assert.equal(result.ok, true);
    assert.deepEqual(result.override, { by: 'operator', reason: 'reviewed', at });
    assert.equal(result.jev.decision, decision);
  });
}

test('an override does not bypass live-test or minimum-class failures', async () => {
  const jev = countCheck();
  const override = { reason: 'reviewed' };
  const failed = await gate({ ...opus, override }, {
    tests: { recall: () => ({ ...liveTest, ok: false }) }, check: jev.check
  });
  assertBlocked(failed, 'liveTest', /current matching successful live test/);
  const model = 'claude-sonnet-5-5';
  const belowClass = await gate({ ...opus, model, override }, {
    tests: { recall: () => ({ ...liveTest, model }) }, check: jev.check
  });
  assertBlocked(belowClass, 'minClass', /below the orchestrator minimum class/);
  assert.equal(jev.calls(), 0);
});

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-role-gate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the override record appends only the audit fields with mode 0600', async (t) => {
  const stateDir = path.join(scratch(t), 'state');
  const file = path.join(stateDir, 'role-apply-overrides.jsonl');
  const key = 'test-only-jev-key';
  const check = async () => ({
    ok: true, verdict: 'escalate', probability: 0.7, key,
    coordination: { event: { id: 'jev-2', key } }
  });
  for (const reason of ['first review', 'second review']) {
    const result = await gate({ ...opus, override: { reason } }, { check });
    assert.deepEqual(roleApplyResponse(result, 'old-model', stateDir), {
      ok: true, ...opus, before: 'old-model', checks, override: { at, by: 'operator', reason }
    });
  }
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const raw = fs.readFileSync(file, 'utf8');
  assert.equal(raw.includes(key), false);
  const [first, second, end] = raw.split('\n');
  assert.equal(end, '');
  assert.equal(raw.split('\n').length, 3);
  const record = { at, ...opus, before: 'old-model', by: 'operator', jev: { decision: 'escalate', ref: 'jev-2', p: 0.7 } };
  assert.deepEqual(JSON.parse(first), { ...record, reason: 'first review' });
  assert.deepEqual(JSON.parse(second), { ...record, reason: 'second review' });
});

test('an audit write failure leaves the successful Apply response with a warning', async (t) => {
  const stateDir = scratch(t);
  fs.mkdirSync(path.join(stateDir, 'role-apply-overrides.jsonl'));
  const result = await gate({ ...opus, override: { reason: 'reviewed' } }, {
    check: async () => ({ ok: false, error: 'no_api_key' })
  });
  assert.equal(result.ok, true);
  assert.deepEqual(roleApplyResponse(result, 'old-model', stateDir), {
    ok: true, ...opus, before: 'old-model', checks, override: { at, by: 'operator', reason: 'reviewed' },
    warnings: ['override not recorded']
  });
});
