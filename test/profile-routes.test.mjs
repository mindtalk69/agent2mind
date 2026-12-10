import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-profile-routes-'));
const home = path.join(dir, 'agent-home');
const registry = path.join(dir, 'providers.json');
const rolesFile = path.join(dir, 'roles.json');
const strategyFile = path.join(dir, 'strategy.json');
const DECISION = '/api/roles/decision-profiles';
const REVIEWER = '/api/roles/reviewer-profiles';
const BUILTIN_DECISION = { default: { provider: 'jev', fallback: ['mai-decision'] } };
const BUILTIN_REVIEWER = { default: { mode: 'lanes' } };

function projectFleet(name, policy = {}) {
  const file = path.join(dir, name, 'docs', 'agents', 'fleet.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ project: name, policy, lanes: [] }));
}
projectFleet('proj-dec');
projectFleet('proj-rev');

// Pre-written state: loadStrategy() only writes a default when the file is
// missing, so both project policy selections survive the scan's migration.
// A pre-written roles.json gives every saveRoles call an existing file to back up.
fs.writeFileSync(strategyFile, JSON.stringify({
  version: 1, updated: new Date().toISOString(), source: 'agent2mind', agents: [],
  projects: {
    'proj-dec': { policy: { decision: 'fast' } },
    'proj-rev': { policy: { reviewer: 'strict' } }
  }
}, null, 2) + '\n');
fs.writeFileSync(rolesFile, JSON.stringify({ version: 1, updated: new Date().toISOString(), roles: {} }, null, 2) + '\n');

fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
fs.mkdirSync(path.join(home, '.hermes'), { recursive: true });
fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ model: 'old-model' }, null, 2) + '\n');
fs.writeFileSync(path.join(home, '.hermes', 'config.yaml'), [
  'model:', '  default: "deepseek-chat"', '  provider: "deepseek"', 'gateway:', '  port: 7317'
].join('\n') + '\n');
fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true });
for (const agent of ['claude', 'codex']) {
  fs.writeFileSync(path.join(home, '.local', 'bin', agent), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
}
fs.writeFileSync(path.join(dir, 'agents.json'), JSON.stringify({ agents: [
  { id: 'codex', bin: 'codex' }
] }));
fs.writeFileSync(registry, JSON.stringify({ version: 1, providers: [] }));

const listener = net.createServer();
await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise((resolve) => listener.close(resolve));
const base = `http://127.0.0.1:${port}`;
const headers = { authorization: 'Bearer pr-test-token', 'content-type': 'application/json' };

let child = null;
before(async () => {
  const { spawn } = await import('node:child_process');
  child = spawn(process.execPath, ['src/server.mjs'], { cwd: ROOT, env: { ...process.env,
    HOST: '127.0.0.1', PORT: String(port), A2M_TOKEN: 'pr-test-token', A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off',
    AGENT2MIND_DATA: dir, AGENT2MIND_STATE: dir, AGENT2MIND_AGENT_HOME: home,
    AGENT2MIND_PROJECT_ROOTS: dir, AGENT2MIND_PROVIDERS: registry,
    AGENT2MIND_DISPATCH: path.join(dir, 'no-agent-dispatch'),
    JEV_KEY_FILE: path.join(dir, 'missing-jev-key'), TYPESAFE_API_KEY: '' }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { await fetch(base, { signal: AbortSignal.timeout(1000) }); return; } catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  assert.fail('server did not start');
});
after(async () => {
  if (child) {
    child.kill();
    await new Promise((resolve) => child.exitCode !== null ? resolve() : child.once('exit', resolve));
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

const post = (route, payload) => fetch(base + route, { method: 'POST', headers, body: JSON.stringify(payload) });
const get = (route) => fetch(base + route, { headers });
const readRoles = () => (fs.existsSync(rolesFile) ? JSON.parse(fs.readFileSync(rolesFile, 'utf8')) : null);
// Same shape loadRoles() returns, without depending on this process's env.
const rolesFrom = (saved) => import('../src/role-config.mjs').then((RC) => RC.normalizeRoles(saved));

test('profile routes keep the 401 without a token', async () => {

  assert.equal((await fetch(base + DECISION)).status, 401);
  assert.equal((await fetch(base + DECISION, { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await fetch(base + REVIEWER)).status, 401);
  assert.equal((await fetch(base + REVIEWER, { method: 'POST', body: '{}' })).status, 401);
});

test('GET decision-profiles returns the built-in default when nothing is stored', async () => {

  const out = await (await get(DECISION)).json();
  assert.equal(out.ok, true);
  assert.deepEqual(out.profiles, BUILTIN_DECISION);
  assert.equal(out.default, 'default');
  assert.deepEqual(out.providers, ['jev', 'mai-decision', 'h2o-lightning', 'laya-local', 'laya-service']);
  assert.equal(out.maxFallback, 3);
});

test('GET reviewer-profiles returns the built-in default when nothing is stored', async () => {

  const out = await (await get(REVIEWER)).json();
  assert.equal(out.ok, true);
  assert.deepEqual(out.profiles, BUILTIN_REVIEWER);
  assert.equal(out.default, 'default');
  assert.deepEqual(out.modes, ['lanes', 'dedicated']);
  assert.deepEqual(out.invalid, {});
});

test('POST decision-profiles rejects a bad name without writing roles.json', async () => {

  for (const name of ['Bad_Name', '', 'x'.repeat(33)]) {
    const res = await post(DECISION, { name, profile: { provider: 'jev', fallback: [] } });
    assert.equal(res.status, 400, name);
    assert.equal((await res.json()).ok, false);
  }
  assert.equal(readRoles().decisionProfiles, undefined, 'roles.json must not gain decisionProfiles from a rejected save');
});

test('POST decision-profiles rejects invalid profiles with errors and no write', async () => {

  const before = fs.existsSync(rolesFile) ? fs.readFileSync(rolesFile, 'utf8') : null;
  const cases = [
    [{ provider: 'nope', fallback: [] }, /unknown decision provider "nope"/],
    [{ provider: 'jev', fallback: 'x' }, /fallback must be an array/],
    [{ provider: 'jev', fallback: ['jev'] }, /fallback must not repeat the primary provider/],
    [{ provider: 'jev', fallback: ['mai-decision', 'h2o-lightning', 'laya-local', 'laya-service'] }, /at most 3 providers/],
    [{ provider: 'jev', fallback: [], options: { endpoint: 'ftp://x.invalid' } }, /options.endpoint must be an HTTP/],
    [undefined, /profile must be an object/]
  ];
  for (const [profile, expected] of cases) {
    const res = await post(DECISION, { name: 'fast', profile });
    assert.equal(res.status, 400, JSON.stringify(profile));
    const out = await res.json();
    assert.equal(out.ok, false);
    assert.match(out.errors.join('; '), expected, JSON.stringify(profile));
  }
  const after = fs.existsSync(rolesFile) ? fs.readFileSync(rolesFile, 'utf8') : null;
  assert.equal(after, before, 'roles.json must be unchanged after 400s');
});

test('saving the first named decision profile seeds the built-in default', async () => {

  const res = await post(DECISION, { name: 'fast', profile: { provider: 'mai-decision', fallback: ['jev'] } });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.ok, true);
  assert.ok(out.backup, 'saveRoles backup is returned');
  const saved = readRoles();
  assert.deepEqual(saved.decisionProfiles, {
    default: { provider: 'jev', fallback: ['mai-decision'] },
    fast: { provider: 'mai-decision', fallback: ['jev'] }
  });
  // Every project without policy.decision must still resolve.
  const roles = await rolesFrom(saved);
  const resolved = (await import('../src/decision-profile.mjs')).resolveDecisionProfile({}, roles);
  assert.equal(resolved.ok, true);
  assert.equal(resolved.provider, 'jev');
  assert.equal(resolved.name, 'default');
});

test('saving a named decision profile seeds default when a named-only map is stored', async () => {
  const current = readRoles();
  current.decisionProfiles = { fast: { provider: 'mai-decision', fallback: ['jev'] } };
  fs.writeFileSync(rolesFile, JSON.stringify(current, null, 2) + '\n');

  const res = await post(DECISION, { name: 'other', profile: { provider: 'h2o-lightning', fallback: [] } });
  assert.equal(res.status, 200);
  assert.deepEqual(readRoles().decisionProfiles, {
    default: BUILTIN_DECISION.default,
    fast: { provider: 'mai-decision', fallback: ['jev'] },
    other: { provider: 'h2o-lightning', fallback: [] }
  });
});

test('saving default itself does not seed a second decision default', async () => {
  const current = readRoles();
  delete current.decisionProfiles;
  fs.writeFileSync(rolesFile, JSON.stringify(current, null, 2) + '\n');
  const res = await post(DECISION, { name: 'default', profile: { provider: 'h2o-lightning', fallback: [] } });
  assert.equal(res.status, 200);
  assert.deepEqual(readRoles().decisionProfiles, { default: { provider: 'h2o-lightning', fallback: [] } });
  const named = await post(DECISION, { name: 'fast', profile: { provider: 'mai-decision', fallback: ['jev'] } });
  assert.equal(named.status, 200);
  assert.deepEqual(readRoles().decisionProfiles, {
    default: { provider: 'h2o-lightning', fallback: [] },
    fast: { provider: 'mai-decision', fallback: ['jev'] }
  });
});

test('the built-in decision default may be edited but never deleted', async () => {

  const edit = await post(DECISION, { name: 'default', profile: { provider: 'h2o-lightning', fallback: [] } });
  assert.equal(edit.status, 200);
  const saved = readRoles();
  assert.equal(saved.decisionProfiles.default.provider, 'h2o-lightning');
  const roles = await rolesFrom(saved);
  assert.equal((await import('../src/decision-profile.mjs')).resolveDecisionProfile({}, roles).provider, 'h2o-lightning');

  const del = await post(DECISION, { name: 'default', profile: null });
  assert.equal(del.status, 400);
  assert.match((await del.json()).errors.join('; '), /default profile cannot be deleted/);
  assert.equal(readRoles().decisionProfiles.default.provider, 'h2o-lightning', 'delete must not write');
});

test('deleting a decision profile selected by a project returns 409 with the project', async () => {

  const res = await post(DECISION, { name: 'fast', profile: null });
  assert.equal(res.status, 409);
  const out = await res.json();
  assert.equal(out.error, 'profile is selected by projects');
  assert.deepEqual(out.projects, ['proj-dec']);
  assert.equal(readRoles().decisionProfiles.fast.provider, 'mai-decision', '409 must not delete');
});

test('deleting the configured default decision profile returns 409', async () => {
  // Remove the project selection so this delete is refused only by the default rule.
  fs.writeFileSync(strategyFile, JSON.stringify({
    version: 1, updated: new Date().toISOString(), source: 'agent2mind', agents: [],
    projects: { 'proj-dec': {}, 'proj-rev': { policy: { reviewer: 'strict' } } }
  }, null, 2) + '\n');
  const saved = readRoles();
  saved.defaultDecisionProfile = 'fast';
  fs.writeFileSync(rolesFile, JSON.stringify(saved, null, 2) + '\n');
  const res = await post(DECISION, { name: 'fast', profile: null });
  assert.equal(res.status, 409);
  const out = await res.json();
  assert.equal(out.error, 'profile is the configured default');
  assert.deepEqual(out.projects, []);
});

test('deleting an unused decision profile succeeds', async () => {
  const saved = readRoles();
  delete saved.defaultDecisionProfile;
  fs.writeFileSync(rolesFile, JSON.stringify(saved, null, 2) + '\n');
  const res = await post(DECISION, { name: 'fast', profile: null });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
  const after = readRoles();
  assert.equal(Object.hasOwn(after.decisionProfiles, 'fast'), false);
  assert.equal(Object.hasOwn(after.decisionProfiles, 'default'), true);
});

test('a decision options.keyFile is echoed as stored, never read', async () => {

  const keyPath = path.join(dir, 'secret-key-file');
  const res = await post(DECISION, { name: 'remote', profile: { provider: 'laya-service', fallback: [], options: { endpoint: 'https://laya.invalid', keyFile: keyPath } } });
  assert.equal(res.status, 200);
  assert.equal(fs.existsSync(keyPath), false, 'the key file must never be created or read');
  const out = await (await get(DECISION)).json();
  assert.deepEqual(out.profiles.remote.options, { endpoint: 'https://laya.invalid', keyFile: keyPath });
  await post(DECISION, { name: 'remote', profile: null });
});

test('POST reviewer-profiles rejects a bad name and invalid profiles without writing', async () => {

  const before = fs.existsSync(rolesFile) ? fs.readFileSync(rolesFile, 'utf8') : null;
  for (const name of ['NOPE', 'x'.repeat(33)]) {
    const res = await post(REVIEWER, { name, profile: { mode: 'lanes' } });
    assert.equal(res.status, 400, name);
  }
  const cases = [
    [{ mode: 'paranoid' }, /unknown reviewer mode/],
    [{ mode: 'dedicated', agent: 'dsh' }, /dedicated model must be a non-empty string/],
    [{ mode: 'dedicated', model: 'm' }, /dedicated agent must be a non-empty string/],
    [{ mode: 'dedicated', agent: 'hermes', model: 'm' }, /other than hermes or jev/],
    [{ mode: 'lanes', extra: 1 }, /lanes mode only supports the mode field/]
  ];
  for (const [profile, expected] of cases) {
    const res = await post(REVIEWER, { name: 'strict', profile });
    assert.equal(res.status, 400, JSON.stringify(profile));
    const out = await res.json();
    assert.equal(out.ok, false);
    assert.match(out.errors.join('; '), expected, JSON.stringify(profile));
  }
  assert.equal(fs.readFileSync(rolesFile, 'utf8'), before, 'roles.json must be unchanged after 400s');
});

test('saving the first named reviewer profile seeds the built-in default', async () => {

  const res = await post(REVIEWER, { name: 'strict', profile: { mode: 'dedicated', agent: 'dsh', model: 'deepseek-x', fallback: 'lanes' } });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.ok, true);
  const saved = readRoles();
  assert.deepEqual(saved.reviewerProfiles, { ...BUILTIN_REVIEWER, strict: { mode: 'dedicated', agent: 'dsh', model: 'deepseek-x', fallback: 'lanes' } });
  const roles = await rolesFrom(saved);
  const resolved = (await import('../src/reviewer-profile.mjs')).resolveReviewerProfile({}, roles);
  assert.equal(resolved.ok, true);
  assert.equal(resolved.mode, 'lanes');
  assert.equal(resolved.name, 'default');
});

test('saving a named reviewer profile seeds default when a named-only map is stored', async () => {
  const current = readRoles();
  current.reviewerProfiles = { fast: { mode: 'lanes' } };
  fs.writeFileSync(rolesFile, JSON.stringify(current, null, 2) + '\n');

  const res = await post(REVIEWER, { name: 'other', profile: { mode: 'dedicated', agent: 'dsh', model: 'deepseek-x', fallback: 'lanes' } });
  assert.equal(res.status, 200);
  assert.deepEqual(readRoles().reviewerProfiles, {
    default: BUILTIN_REVIEWER.default,
    fast: { mode: 'lanes' },
    other: { mode: 'dedicated', agent: 'dsh', model: 'deepseek-x', fallback: 'lanes' }
  });
});

test('saving default itself does not seed a second reviewer default', async () => {
  const current = readRoles();
  delete current.reviewerProfiles;
  fs.writeFileSync(rolesFile, JSON.stringify(current, null, 2) + '\n');
  const res = await post(REVIEWER, { name: 'default', profile: { mode: 'lanes' } });
  assert.equal(res.status, 200);
  assert.deepEqual(readRoles().reviewerProfiles, { default: { mode: 'lanes' } });
  const named = await post(REVIEWER, { name: 'strict', profile: { mode: 'dedicated', agent: 'dsh', model: 'deepseek-x', fallback: 'lanes' } });
  assert.equal(named.status, 200);
  assert.deepEqual(readRoles().reviewerProfiles, {
    default: { mode: 'lanes' },
    strict: { mode: 'dedicated', agent: 'dsh', model: 'deepseek-x', fallback: 'lanes' }
  });
});

test('reviewer deletes: default 400, project-selected 409, configured default 409, unused 200', async () => {

  assert.equal((await post(REVIEWER, { name: 'default', profile: null })).status, 400);

  const res = await post(REVIEWER, { name: 'strict', profile: null });
  assert.equal(res.status, 409);
  const out = await res.json();
  assert.equal(out.error, 'profile is selected by projects');
  assert.deepEqual(out.projects, ['proj-rev']);

  const saved = readRoles();
  saved.defaultReviewerProfile = 'strict';
  fs.writeFileSync(rolesFile, JSON.stringify(saved, null, 2) + '\n');
  const res2 = await post(REVIEWER, { name: 'strict', profile: null });
  assert.equal(res2.status, 409);
  assert.equal((await res2.json()).error, 'profile is the configured default');

  // Drop both the configured default and the project selection, then delete.
  fs.writeFileSync(strategyFile, JSON.stringify({
    version: 1, updated: new Date().toISOString(), source: 'agent2mind', agents: [],
    projects: { 'proj-dec': {}, 'proj-rev': {} }
  }, null, 2) + '\n');
  const clean = readRoles();
  delete clean.defaultReviewerProfile;
  fs.writeFileSync(rolesFile, JSON.stringify(clean, null, 2) + '\n');
  const res3 = await post(REVIEWER, { name: 'strict', profile: null });
  assert.equal(res3.status, 200);
  assert.deepEqual(readRoles().reviewerProfiles, BUILTIN_REVIEWER);
});

test('GET reviewer-profiles surfaces stored invalidReviewerProfiles diagnostics', async () => {

  const saved = readRoles();
  saved.reviewerProfiles = { default: { mode: 'lanes' } };
  saved.invalidReviewerProfiles = { broken: 'unknown reviewer mode (expected lanes or dedicated)' };
  fs.writeFileSync(rolesFile, JSON.stringify(saved, null, 2) + '\n');
  const out = await (await get(REVIEWER)).json();
  assert.equal(out.ok, true);
  assert.deepEqual(out.profiles, BUILTIN_REVIEWER);
  assert.deepEqual(out.invalid, { broken: 'unknown reviewer mode (expected lanes or dedicated)' });
});
