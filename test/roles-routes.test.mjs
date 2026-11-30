import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-roles-routes-'));
const home = path.join(dir, 'agent-home');
const registry = path.join(dir, 'providers.json');
const rolesFile = path.join(dir, 'roles.json');

fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
fs.mkdirSync(path.join(home, '.hermes'), { recursive: true });
fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ model: 'old-model' }, null, 2) + '\n');
fs.writeFileSync(path.join(home, '.hermes', 'config.yaml'), [
  'model:', '  default: "deepseek-chat"', '  provider: "deepseek"', 'gateway:', '  port: 7317'
].join('\n') + '\n');
// Stub the scan for provider "native": a codebuddy on PATH under the test home, running
// hy3 per its own settings.json. which() searches HOME/.local/bin explicitly, and with
// AGENT2MIND_DISPATCH/CODEBUDDY_FLAGS emptied the scanned model always comes from the stub.
fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true });
fs.writeFileSync(path.join(home, '.local', 'bin', 'codebuddy'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
fs.mkdirSync(path.join(home, '.codebuddy'), { recursive: true });
fs.writeFileSync(path.join(home, '.codebuddy', 'settings.json'), JSON.stringify({ model: 'hy3' }));
// listed: object model rows (one with a deployment); free: empty array; legacy: no models key.
const listedModels = [{ id: 'listed-model-a', deployment: 'dep-a' }, { id: 'listed-model-b' }];
fs.writeFileSync(registry, JSON.stringify({ version: 1, providers: [
  { id: 'anthropic', label: 'Anthropic', kind: 'anthropic', endpoint: 'https://anthropic.invalid/v1', models: [{ id: 'claude-opus-5-5' }, { id: 'claude-sonnet-5-5' }], auth: { mode: 'api-key' } },
  { id: 'listed', label: 'Listed', kind: 'custom-openai', endpoint: 'https://listed.invalid/v1', models: listedModels, auth: { mode: 'api-key' } },
  { id: 'free', label: 'Free', kind: 'custom-openai', endpoint: 'https://free.invalid/v1', models: [], auth: { mode: 'api-key' } },
  { id: 'legacy', label: 'Legacy', kind: 'custom-openai', endpoint: 'https://legacy.invalid/v1', auth: { mode: 'api-key' } }
] }));

const listener = net.createServer();
await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise((resolve) => listener.close(resolve));
const base = `http://127.0.0.1:${port}`;
const headers = { authorization: 'Bearer rr-test-token', 'content-type': 'application/json' };

let child = null;
before(async () => {
  const { spawn } = await import('node:child_process');
  child = spawn(process.execPath, ['src/server.mjs'], { cwd: ROOT, env: { ...process.env,
    HOST: '127.0.0.1', PORT: String(port), A2M_TOKEN: 'rr-test-token', A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off',
    AGENT2MIND_DATA: dir, AGENT2MIND_STATE: dir, AGENT2MIND_AGENT_HOME: home,
    AGENT2MIND_PROJECT_ROOTS: dir, AGENT2MIND_PROVIDERS: registry,
    AGENT2MIND_DISPATCH: path.join(dir, 'no-agent-dispatch'), CODEBUDDY_FLAGS: '',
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

test('roles routes keep the existing 401 without a token', async () => {
  assert.equal((await fetch(base + '/api/roles')).status, 401);
  assert.equal((await fetch(base + '/api/roles/apply', { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await fetch(base + '/api/roles/save', { method: 'POST', body: '{}' })).status, 401);
});

test('GET /api/roles passes each registered provider models through unchanged', async () => {
  const payload = await (await get('/api/roles')).json();
  assert.equal(payload.ok, true);
  const byId = Object.fromEntries(payload.providers.map((p) => [p.id, p]));
  assert.deepEqual(byId.listed.models, listedModels, 'object model rows are not filtered or reshaped');
  assert.deepEqual(byId.free.models, [], 'an empty registry array stays empty');
  assert.deepEqual(byId.legacy.models, [], 'a row without models reads as an empty list');
});

test('apply rejects unknown roles, unregistered providers and bad models with 400s', async () => {
  const cases = [
    [{ roleId: 'worker', provider: 'listed', model: 'listed-model-a' }, /unknown role "worker"/],
    [{ roleId: 'orchestrator', provider: 'nope', model: 'listed-model-a' }, /provider "nope" is not registered/],
    [{ roleId: 'orchestrator', provider: 'listed', model: '' }, /model is required/],
    [{ roleId: 'orchestrator', provider: 'listed', model: 'not-a-model' }, /model "not-a-model" is not registered for provider "listed"/],
    [{ roleId: 'orchestrator', provider: '', model: 'x-1' }, /provider is required/],
    [{ roleId: 'orchestrator', provider: 'free', model: 'two words' }, /model must not contain whitespace/]
  ];
  for (const [body, expected] of cases) {
    const res = await post('/api/roles/apply', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    const out = await res.json();
    assert.equal(out.ok, false);
    assert.match(out.error, expected, JSON.stringify(body));
    assert.ok(Array.isArray(out.errors) && out.errors.length);
  }
  // Nothing was written by a rejected apply.
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')).model, 'old-model');
  assert.equal(fs.existsSync(rolesFile), false);
});

test('apply accepts a listed model and reads back the previous value', async () => {
  const res = await post('/api/roles/apply', { roleId: 'orchestrator', provider: 'anthropic', model: 'claude-opus-5-5' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, roleId: 'orchestrator', provider: 'anthropic', model: 'claude-opus-5-5', before: 'old-model' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')).model, 'claude-opus-5-5');
});

test('T20: apply blocks a non-Anthropic orchestrator, bad effort and bad fallbacks; writes nothing', async () => {
  const settings = () => fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8');
  const before = settings();
  const cases = [
    [{ roleId: 'orchestrator', provider: 'listed', model: 'listed-model-a' }, /Anthropic models only/],
    [{ roleId: 'orchestrator', provider: 'anthropic', model: 'claude-opus-5-5', reasoningEffort: 'max' }, /effort "max" is not supported \(supported: low, medium, high, xhigh\)/],
    [{ roleId: 'orchestrator', provider: 'anthropic', model: 'claude-opus-5-5', fallback: [{ provider: 'listed', model: 'listed-model-a' }] }, /fallback listed:listed-model-a: Claude Code runs Anthropic models only/],
    [{ roleId: 'orchestrator', provider: 'anthropic', model: 'claude-opus-5-5', fallback: ['claude-nope'] }, /fallback anthropic:claude-nope: model is not registered/],
    [{ roleId: 'hermes', provider: 'listed', model: 'dep-a', reasoningEffort: 'high' }, /effort "high" is not supported: effort for Hermes on listed is not verified/],
    [{ roleId: 'hermes', provider: 'listed', model: 'dep-a', fallback: [{ provider: 'ghost', model: 'm' }] }, /fallback ghost:m: provider is not registered/],
    [{ roleId: 'jev-decision', provider: 'free', model: 'jev-latest', fallback: ['x'] }, /fixed fallback \(MS Decision\)/],
    [{ roleId: 'hermes', provider: 'free', model: 'a', fallback: ['b', 'c', 'd', 'e'] }, /at most 3/]
  ];
  for (const [body, expected] of cases) {
    const res = await post('/api/roles/apply', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    const out = await res.json();
    assert.equal(out.blocked, true);
    assert.ok(out.errors.some((e) => expected.test(e)), `${JSON.stringify(body)} -> ${out.errors}`);
  }
  assert.equal(settings(), before, 'a blocked apply writes nothing');
});

test('GET /api/roles/capabilities returns the runtime values for the edited provider/model', async () => {
  const orch = await (await get('/api/roles/capabilities?role=orchestrator&provider=anthropic&model=claude-opus-5-5')).json();
  assert.deepEqual([orch.ok, orch.effort, orch.fallback, orch.maxFallback], [true, ['low', 'medium', 'high', 'xhigh'], 'models', 3]);
  const or = await (await get('/api/roles/capabilities?role=hermes&provider=openrouter&model=google%2Fgemini-3.1-flash-lite')).json();
  assert.equal(or.effort, null);
  assert.match(or.effortReason, /OpenRouter/);
  assert.equal((await get('/api/roles/capabilities?role=worker')).status, 400);
  assert.equal((await fetch(base + '/api/roles/capabilities?role=hermes')).status, 401, 'token required');
});

test('T20: apply checks the saved effort/fallback when the request omits them', async () => {
  const saved = await post('/api/roles/save', { roles: { orchestrator: { provider: 'anthropic', model: 'claude-opus-5-5', reasoningEffort: 'turbo' } } });
  assert.equal(saved.status, 200);
  const res = await post('/api/roles/apply', { roleId: 'orchestrator', provider: 'anthropic', model: 'claude-opus-5-5' });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /effort "turbo" is not supported/);
  const ok = await post('/api/roles/apply', { roleId: 'orchestrator', provider: 'anthropic', model: 'claude-opus-5-5', reasoningEffort: 'high', fallback: ['claude-sonnet-5-5'] });
  assert.equal(ok.status, 200);
  await post('/api/roles/save', { roles: {} });
});

test('apply accepts a deployment the registry row holds for hermes', async () => {
  const res = await post('/api/roles/apply', { roleId: 'hermes', provider: 'listed', model: 'dep-a' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, roleId: 'hermes', provider: 'listed', model: 'dep-a', before: 'deepseek-chat' });
  assert.match(fs.readFileSync(path.join(home, '.hermes', 'config.yaml'), 'utf8'), /default: "dep-a"/);
});

test('apply records runtime roles in the roles store with consistent readback', async () => {
  const first = await (await post('/api/roles/apply', { roleId: 'reviewer', provider: 'free', model: 'anything-1' })).json();
  assert.deepEqual(first, { ok: true, roleId: 'reviewer', provider: 'free', model: 'anything-1', before: null });
  const second = await post('/api/roles/apply', { roleId: 'reviewer', provider: 'free', model: 'anything-2' });
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), { ok: true, roleId: 'reviewer', provider: 'free', model: 'anything-2', before: 'anything-1' });
  const stored = JSON.parse(fs.readFileSync(rolesFile, 'utf8'));
  assert.equal(stored.roles.reviewer.provider, 'free');
  assert.equal(stored.roles.reviewer.model, 'anything-2');
});

test('apply fails closed for an unlisted model even on a runtime role', async () => {
  const res = await post('/api/roles/apply', { roleId: 'jev-decision', provider: 'listed', model: 'nope-1' });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /not registered for provider "listed"/);
  if (fs.existsSync(rolesFile)) {
    assert.equal(JSON.parse(fs.readFileSync(rolesFile, 'utf8')).roles['jev-decision'].model, '');
  }
});

test('save still normalizes through RC.saveRoles and keeps backups', async () => {
  const res = await post('/api/roles/save', { roles: { hermes: { provider: 'listed', model: 'listed-model-b' } } });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.ok, true);
  assert.equal(out.roles.hermes.model, 'listed-model-b');
  const stored = JSON.parse(fs.readFileSync(rolesFile, 'utf8'));
  assert.equal(stored.version, 1);
  assert.equal(stored.roles.hermes.provider, 'listed');
  const backups = await (await get('/api/roles/backups')).json();
  assert.ok(backups.backups.length >= 1, 'save backed up the previous roles.json');
});

test('reviewer native: test and apply use the cached scan; other roles reject native', async () => {
  const passed = await (await post('/api/roles/test', { roleId: 'reviewer', config: { provider: 'native', model: 'hy3' } })).json();
  assert.equal(passed.ok, true, JSON.stringify(passed));
  assert.equal(passed.native, true);
  assert.equal(passed.agent, 'codebuddy', 'the ready scanned agent answers without any probe');
  assert.equal(passed.modelFound, true);
  assert.equal(passed.latencyMs, null);

  const ghost = await (await post('/api/roles/test', { roleId: 'reviewer', config: { provider: 'native', model: 'no-such-model-7' } })).json();
  assert.equal(ghost.ok, false);
  assert.equal(ghost.error, 'invalid config');
  assert.match(ghost.errors.join('\n'), /no ready agent runs "no-such-model-7" on its own login/);

  const applied = await post('/api/roles/apply', { roleId: 'reviewer', provider: 'native', model: 'hy3' });
  assert.equal(applied.status, 200);
  assert.equal((await applied.json()).ok, true);
  const stored = JSON.parse(fs.readFileSync(rolesFile, 'utf8'));
  assert.equal(stored.roles.reviewer.provider, 'native');
  assert.equal(stored.roles.reviewer.model, 'hy3');

  for (const roleId of ['orchestrator', 'hermes', 'jev-decision', 'ms-decision']) {
    const res = await post('/api/roles/apply', { roleId, provider: 'native', model: 'hy3' });
    assert.equal(res.status, 400, roleId);
    assert.match((await res.json()).error, /provider "native" is only for the reviewer role/, roleId);
  }
});
