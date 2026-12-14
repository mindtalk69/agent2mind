import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

import { startServer } from './helpers/server.mjs';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-roles-routes-'));
const home = path.join(dir, 'agent-home');
const registry = path.join(dir, 'providers.json');
const rolesFile = path.join(dir, 'roles.json');
const strategyFile = path.join(dir, 'strategy.json');
const profilesRoute = '/api/roles/orchestrator-profiles';
const opusProfile = { agent: 'claude', provider: 'anthropic', model: 'claude-opus-5-5' };
const codexProfile = { agent: 'codex', provider: 'native', model: 'gpt-6.1-sol' };

function projectFleet(name, policy = {}, lanes = []) {
  const file = path.join(dir, name, 'docs', 'agents', 'fleet.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ project: name, policy, lanes }));
  return file;
}

const projectFile = projectFleet('route-project');
const ownerLane = [{ agent: 'codex' }];
projectFleet('owner-lane', {}, ownerLane);
projectFleet('allowed-owner-lane', { allowOwnerLane: true }, ownerLane);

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
for (const agent of ['claude', 'codex']) {
  fs.writeFileSync(path.join(home, '.local', 'bin', agent), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
}
fs.mkdirSync(path.join(home, '.codebuddy'), { recursive: true });
fs.writeFileSync(path.join(home, '.codebuddy', 'settings.json'), JSON.stringify({ model: 'hy3' }));
// Keep agy absent from the scan, even on hosts where it is installed.
fs.writeFileSync(path.join(dir, 'agents.json'), JSON.stringify({ agents: [
  { id: 'codex', bin: 'codex' }, { id: 'codebuddy', bin: 'codebuddy' }
] }));
// listed: object model rows (one with a deployment); free: empty array; legacy: no models key.
const listedModels = [{ id: 'listed-model-a', deployment: 'dep-a' }, { id: 'listed-model-b' }];
const providerServer = http.createServer((req, res) => {
  const models = {
    '/listed/v1/models': ['dep-a'],
    '/free/v1/models': ['anything-1', 'anything-2']
  }[req.url];
  if (!models) { res.writeHead(404).end(); return; }
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ data: models.map((id) => ({ id })) }));
});

let base;
const headers = { authorization: 'Bearer rr-test-token', 'content-type': 'application/json' };

let server = null;
before(async () => {
  providerServer.listen(0, '127.0.0.1');
  await once(providerServer, 'listening');
  const providerBase = `http://127.0.0.1:${providerServer.address().port}`;
  fs.writeFileSync(registry, JSON.stringify({ version: 1, providers: [
    { id: 'anthropic', label: 'Anthropic', kind: 'anthropic', endpoint: 'https://anthropic.invalid/v1', models: [{ id: 'claude-opus-5-5' }, { id: 'claude-sonnet-5-5' }], auth: { mode: 'api-key' } },
    { id: 'listed', label: 'Listed', kind: 'custom-openai', endpoint: `${providerBase}/listed/v1`, models: listedModels, auth: { mode: 'api-key' } },
    { id: 'free', label: 'Free', kind: 'custom-openai', endpoint: `${providerBase}/free/v1`, models: [], auth: { mode: 'api-key' } },
    { id: 'legacy', label: 'Legacy', kind: 'custom-openai', endpoint: 'https://legacy.invalid/v1', auth: { mode: 'api-key' } }
  ] }));
  fs.mkdirSync(path.join(dir, 'providers'));
  for (const provider of ['listed', 'free']) {
    fs.writeFileSync(path.join(dir, 'providers', `${provider}.key`), 'local-fixture-key', { mode: 0o600 });
  }
  server = await startServer({
    env: { A2M_TOKEN: 'rr-test-token', A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off',
      AGENT2MIND_DATA: dir, AGENT2MIND_STATE: dir, AGENT2MIND_AGENT_HOME: home,
      AGENT2MIND_PROJECT_ROOTS: dir, AGENT2MIND_PROVIDERS: registry,
      AGENT2MIND_DISPATCH: path.join(dir, 'no-agent-dispatch'), CODEBUDDY_FLAGS: '',
      JEV_KEY_FILE: path.join(dir, 'missing-jev-key'), TYPESAFE_API_KEY: '' },
  });
  base = server.base;
  assert.ok(server.port > 0, 'server did not start');
});
after(async () => {
  if (server) {
    await server.stop();
  }
  if (providerServer.listening) await new Promise((resolve) => providerServer.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

const post = (route, payload) => fetch(base + route, { method: 'POST', headers, body: JSON.stringify(payload) });
const get = (route) => fetch(base + route, { headers });
const checks = { assignment: true, minClass: true, liveTest: true, jev: true };
const override = { reason: 'offline route fixture' };

async function testAndApply(roleId, provider, model) {
  const tested = await post('/api/roles/test', { roleId, config: { provider, model } });
  assert.equal(tested.status, 200);
  const result = await tested.json();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.modelFound, true);
  return post('/api/roles/apply', { roleId, provider, model, override });
}

async function assertApplied(response, expected) {
  assert.equal(response.status, 200);
  const { override: used, ...applied } = await response.json();
  assert.deepEqual(applied, { ok: true, ...expected, checks });
  assert.deepEqual(used, { ...override, by: 'operator', at: new Date(used.at).toISOString() });
}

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

test('apply without a prior test blocks even when the request supplies evidence and an override', async () => {
  const role = { roleId: 'orchestrator', provider: 'anthropic', model: 'claude-opus-5-5' };
  const evidence = { ...role, ok: true, modelFound: true, at: new Date().toISOString() };
  const res = await post('/api/roles/apply', { ...role, test: evidence, liveTest: evidence, override });
  assert.equal(res.status, 400);
  const out = await res.json();
  assert.equal(out.blocked, true);
  assert.equal(out.checks.liveTest, false);
  assert.match(out.error, /current matching successful live test/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')).model, 'old-model');
  assert.equal(fs.existsSync(path.join(dir, 'role-apply-overrides.jsonl')), false);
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
  await post('/api/roles/save', { roles: {} });
});

test('apply accepts a deployment the registry row holds for hermes', async () => {
  const res = await testAndApply('hermes', 'listed', 'dep-a');
  await assertApplied(res, { roleId: 'hermes', provider: 'listed', model: 'dep-a', before: 'deepseek-chat' });
  assert.match(fs.readFileSync(path.join(home, '.hermes', 'config.yaml'), 'utf8'), /default: "dep-a"/);
});

test('apply records runtime roles in the roles store with consistent readback', async () => {
  const first = await testAndApply('reviewer', 'free', 'anything-1');
  await assertApplied(first, { roleId: 'reviewer', provider: 'free', model: 'anything-1', before: null });
  const second = await testAndApply('reviewer', 'free', 'anything-2');
  await assertApplied(second, { roleId: 'reviewer', provider: 'free', model: 'anything-2', before: 'anything-1' });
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
  assert.equal(passed.at, new Date(passed.at).toISOString());

  const request = { roleId: 'reviewer', provider: 'native', model: 'hy3' };
  const refused = await post('/api/roles/apply', request);
  assert.equal(refused.status, 400);
  const blocked = await refused.json();
  assert.equal(blocked.checks.liveTest, true);
  assert.equal(blocked.checks.jev, false);

  const applied = await post('/api/roles/apply', { ...request, override: { ...override, by: 'client' } });
  await assertApplied(applied, { ...request, before: null });
  const stored = JSON.parse(fs.readFileSync(rolesFile, 'utf8'));
  assert.equal(stored.roles.reviewer.provider, 'native');
  assert.equal(stored.roles.reviewer.model, 'hy3');

  const ghost = await (await post('/api/roles/test', { roleId: 'reviewer', config: { provider: 'native', model: 'no-such-model-7' } })).json();
  assert.equal(ghost.ok, false);
  assert.equal(ghost.error, 'invalid config');
  assert.match(ghost.errors.join('\n'), /no ready agent runs "no-such-model-7" on its own login/);

  for (const roleId of ['orchestrator', 'hermes', 'jev-decision', 'ms-decision']) {
    const res = await post('/api/roles/apply', { roleId, provider: 'native', model: 'hy3' });
    assert.equal(res.status, 400, roleId);
    assert.match((await res.json()).error, /provider "native" is only for the reviewer role/, roleId);
  }
});

test('legacy roles save keeps stored orchestrator profiles and default', async () => {
  const stored = JSON.parse(fs.readFileSync(rolesFile, 'utf8'));
  const orchestratorProfiles = { opus: opusProfile };
  fs.writeFileSync(rolesFile, JSON.stringify({ ...stored, orchestratorProfiles, defaultOrchestratorProfile: 'opus' }));

  const res = await post('/api/roles/save', { roles: { hermes: { provider: 'listed', model: 'listed-model-a' } } });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.deepEqual(out.orchestratorProfiles, orchestratorProfiles);
  assert.equal(out.defaultOrchestratorProfile, 'opus');
  const after = JSON.parse(fs.readFileSync(rolesFile, 'utf8'));
  assert.deepEqual(after.orchestratorProfiles, orchestratorProfiles);
  assert.equal(after.defaultOrchestratorProfile, 'opus');
  assert.equal(after.roles.hermes.model, 'listed-model-a');
});

test('roles save rejects invalid explicit profiles without writing', async () => {
  const before = fs.readFileSync(rolesFile, 'utf8');
  for (const orchestratorProfiles of [{ opus: { ...opusProfile, model: 'claude-sonnet-5-5' } }, null]) {
    const res = await post('/api/roles/save', { roles: {}, orchestratorProfiles });
    assert.equal(res.status, 400);
    const out = await res.json();
    assert.equal(out.ok, false);
    assert.match(out.errors.join('\n'), /minimum class|plain object/);
    assert.equal(fs.readFileSync(rolesFile, 'utf8'), before);
  }
});

test('roles save rejects an invalid default profile without a profile map in the request', async () => {
  const before = fs.readFileSync(rolesFile, 'utf8');
  const res = await post('/api/roles/save', { roles: {}, defaultOrchestratorProfile: 'missing-profile' });
  assert.equal(res.status, 400);
  assert.match((await res.json()).errors.join('\n'), /unknown defaultOrchestratorProfile/);
  assert.equal(fs.readFileSync(rolesFile, 'utf8'), before);
});

test('orchestrator profiles can be created, listed and deleted with backups', async () => {
  const create = await post(profilesRoute, { name: 'codex-lead', profile: codexProfile });
  assert.equal(create.status, 200);
  assert.ok(fs.existsSync((await create.json()).backup));
  const list = await get(profilesRoute);
  assert.equal(list.status, 200);
  const out = await list.json();
  assert.equal(out.ok, true);
  assert.equal(out.default, 'opus');
  assert.equal(out.profiles.default.agent, 'claude');
  assert.deepEqual(out.profiles.opus, opusProfile);
  assert.deepEqual(out.profiles['codex-lead'], codexProfile);

  const invalid = await post(profilesRoute, { name: 'codex-lead', profile: { ...codexProfile, provider: 'anthropic' } });
  assert.equal(invalid.status, 400);
  assert.deepEqual(JSON.parse(fs.readFileSync(rolesFile, 'utf8')).orchestratorProfiles['codex-lead'], codexProfile);

  const remove = await post(profilesRoute, { name: 'codex-lead', profile: null });
  assert.equal(remove.status, 200);
  const after = await (await get(profilesRoute)).json();
  assert.deepEqual(Object.keys(after.profiles).sort(), ['default', 'opus']);
  assert.equal(after.default, 'opus');
});

test('orchestrator profiles protect the implicit and configured defaults from deletion', async () => {
  const before = fs.readFileSync(rolesFile, 'utf8');
  assert.equal((await post(profilesRoute, { name: 'default', profile: null })).status, 400);
  const configured = await post(profilesRoute, { name: 'opus', profile: null });
  assert.equal(configured.status, 409);
  assert.deepEqual((await configured.json()).projects, []);
  assert.equal(fs.readFileSync(rolesFile, 'utf8'), before);
});

test('the "default" profile name is reserved: POST and save both refuse it', async () => {
  const before = fs.readFileSync(rolesFile, 'utf8');
  const expected = '"default" is reserved for the built-in profile; edit the Orchestrator role instead';
  const create = await post(profilesRoute, { name: 'default', profile: codexProfile });
  assert.equal(create.status, 400);
  assert.deepEqual(await create.json(), { ok: false, errors: [expected] });

  const save = await post('/api/roles/save', { roles: {}, orchestratorProfiles: { default: opusProfile, opus: opusProfile } });
  assert.equal(save.status, 400);
  assert.deepEqual(await save.json(), { ok: false, errors: [expected] });

  assert.equal(fs.readFileSync(rolesFile, 'utf8'), before, 'a refused save writes nothing');

  // Other names are unaffected by the reservation.
  const other = await post(profilesRoute, { name: 'default-lead', profile: codexProfile });
  assert.equal(other.status, 200);
  const savedOther = await post('/api/roles/save', { roles: {}, orchestratorProfiles: { opus: opusProfile, 'default-lead': codexProfile } });
  assert.equal(savedOther.status, 200);
  const cleanup = await post(profilesRoute, { name: 'default-lead', profile: null });
  assert.equal(cleanup.status, 200);
});

const selectOwner = (name, profile) => post(`/api/projects/${name}/orchestrator`, { profile });

test('project owner selection writes strategy only and prevents deleting the selected profile', async () => {
  assert.equal((await post(profilesRoute, { name: 'codex-lead', profile: codexProfile })).status, 200);
  const fleet = fs.readFileSync(projectFile, 'utf8');
  const select = await selectOwner('route-project', 'codex-lead');
  assert.equal(select.status, 200);
  assert.deepEqual(await select.json(), {
    ok: true, project: 'route-project', profile: 'codex-lead',
    owner: { ok: true, profile: 'codex-lead', ...codexProfile, error: null }, applyRequired: true
  });
  const projectStrategy = () => JSON.parse(fs.readFileSync(strategyFile, 'utf8')).projects['route-project'];
  assert.equal(projectStrategy().policy.orchestrator, 'codex-lead');
  assert.equal(fs.readFileSync(projectFile, 'utf8'), fleet);

  const rolesBefore = fs.readFileSync(rolesFile, 'utf8');
  const remove = await post(profilesRoute, { name: 'codex-lead', profile: null });
  assert.equal(remove.status, 409);
  assert.deepEqual((await remove.json()).projects, ['route-project']);
  assert.equal(fs.readFileSync(rolesFile, 'utf8'), rolesBefore);

  const clear = await selectOwner('route-project', null);
  assert.equal(clear.status, 200);
  const cleared = await clear.json();
  assert.equal(cleared.profile, null);
  assert.equal(cleared.owner.profile, 'opus');
  assert.equal(projectStrategy().policy.orchestrator, null);
  assert.equal(fs.readFileSync(projectFile, 'utf8'), fleet);
});

test('project owner selection rejects unknown projects and invalid profiles', async () => {
  assert.equal((await selectOwner('no-such-project', 'codex-lead')).status, 404);
  const before = fs.readFileSync(strategyFile, 'utf8');
  for (const profile of ['no-such-profile', ['codex-lead']]) {
    const res = await selectOwner('route-project', profile);
    assert.equal(res.status, 400);
    const out = await res.json();
    assert.equal(out.ok, false);
    assert.ok(out.errors.length);
  }
  assert.equal(fs.readFileSync(strategyFile, 'utf8'), before);
});

test('a project owner may only share a worker lane when fleet policy allows it', async () => {
  const before = fs.readFileSync(strategyFile, 'utf8');
  const deny = await selectOwner('owner-lane', 'codex-lead');
  assert.equal(deny.status, 400);
  assert.match((await deny.json()).errors.join('\n'), /also has a worker lane/);
  assert.equal(fs.readFileSync(strategyFile, 'utf8'), before);

  const allow = await selectOwner('allowed-owner-lane', 'codex-lead');
  assert.equal(allow.status, 200);
  const saved = JSON.parse(fs.readFileSync(strategyFile, 'utf8'));
  assert.equal(saved.projects['allowed-owner-lane'].policy.orchestrator, 'codex-lead');
});

test('legacy roles save keeps a stored profile whose agent is absent from the scan', async () => {
  const orchestratorProfiles = { gemini: { agent: 'agy', provider: 'native', model: 'gemini-4-hydrogen-high' } };
  const defaultOrchestratorProfile = 'gemini';
  fs.writeFileSync(rolesFile, JSON.stringify({ orchestratorProfiles, defaultOrchestratorProfile }));

  const res = await post('/api/roles/save', { roles: { hermes: { provider: 'listed', model: 'listed-model-a' } } });
  assert.equal(res.status, 200);
  const saved = JSON.parse(fs.readFileSync(rolesFile, 'utf8'));
  assert.deepEqual(saved.orchestratorProfiles, orchestratorProfiles);
  assert.equal(saved.defaultOrchestratorProfile, defaultOrchestratorProfile);
  assert.equal(saved.roles.hermes.model, 'listed-model-a');
});
