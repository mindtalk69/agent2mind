import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fleetJson, mergeFleet } from '../src/strategy.mjs';

const profiles = { decision: 'laya-first', reviewer: 'strict' };
const manualPolicy = { decision: 'manual-decision', reviewer: 'manual-reviewer' };

for (const [key, profile] of Object.entries(profiles)) {
  test(`fleet generation and merge set, clear, and preserve policy.${key}`, () => {
    const scan = { agents: [], projects: [] };
    const generate = (policy) => fleetJson({ agents: [], projects: { demo: { policy } } }, 'demo', scan);
    const existing = JSON.stringify({ policy: manualPolicy, lanes: [] });

    const selected = generate({ [key]: profile });
    assert.equal(selected.policy[key], profile);
    assert.equal(mergeFleet(existing, selected).policy[key], profile);

    const cleared = generate({ [key]: null });
    assert.equal(Object.hasOwn(cleared.policy, key), true);
    assert.equal(cleared.policy[key], undefined);
    assert.equal(Object.hasOwn(JSON.parse(JSON.stringify(mergeFleet(existing, cleared))).policy, key), false);

    const omitted = generate({});
    assert.equal(Object.hasOwn(omitted.policy, key), false);
    assert.equal(mergeFleet(existing, omitted).policy[key], manualPolicy[key]);
  });
}

const root = path.resolve(import.meta.dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-project-role-policy-'));
const home = path.join(dir, 'agent-home');
const strategyFile = path.join(dir, 'strategy.json');
const project = 'project roles';
const preservedProject = 'hand-set-roles';
const fleetPath = (name) => path.join(dir, name, 'docs', 'agents', 'fleet.json');
const readStrategy = () => fs.readFileSync(strategyFile, 'utf8');
const readFleet = (name) => fs.readFileSync(fleetPath(name), 'utf8');
const token = 'project-role-policy-test';

let child;
let base;
before(async () => {
  fs.mkdirSync(home);
  for (const name of [project, preservedProject]) {
    const file = fleetPath(name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ policy: manualPolicy, lanes: [] }));
  }
  fs.writeFileSync(strategyFile, JSON.stringify({
    version: 1, agents: [], projects: {
      [project]: { agents: [], apply: false, policy: { allowOwnerLane: true } },
      [preservedProject]: { agents: [], apply: true }
    }
  }));
  fs.writeFileSync(path.join(dir, 'roles.json'), JSON.stringify({
    version: 1, roles: {},
    decisionProfiles: { 'laya-first': { provider: 'laya-local' } },
    reviewerProfiles: { strict: { mode: 'lanes' } }
  }));
  const registry = path.join(dir, 'providers.json');
  fs.writeFileSync(registry, JSON.stringify({ version: 1, providers: [] }));

  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['src/server.mjs'], { cwd: root, env: { ...process.env,
    HOST: '127.0.0.1', PORT: String(port), A2M_TOKEN: token, A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off',
    A2M_CAPABILITY_REGISTRY: 'off', AGENT2MIND_DATA: dir, AGENT2MIND_STATE: dir,
    AGENT2MIND_AGENT_HOME: home, AGENT2MIND_PROJECT_ROOTS: dir, AGENT2MIND_PROVIDERS: registry,
    AGENT2MIND_DISPATCH: path.join(dir, 'no-agent-dispatch') }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { await fetch(base, { signal: AbortSignal.timeout(1000) }); return; }
    catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  assert.fail('server did not start');
});

after(async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    await new Promise((resolve) => { child.once('exit', resolve); child.kill(); });
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

const post = (route, payload, authenticated = true) => fetch(base + route, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(authenticated ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(payload)
});

test('Apply preserves hand-set decision and reviewer profiles when the strategy omits them', async () => {
  const res = await post('/api/apply', { confirm: true });
  const applied = await res.json();
  assert.equal(res.status, 200);
  assert.equal(applied.applied, true, JSON.stringify(applied.errors || applied.refused));
  assert.ok(applied.written.some(({ file }) => file === fleetPath(preservedProject)));
  const { policy } = JSON.parse(readFleet(preservedProject));
  assert.equal(policy.decision, 'manual-decision');
  assert.equal(policy.reviewer, 'manual-reviewer');
});

for (const [key, profile] of Object.entries(profiles)) {
  const route = `/api/projects/${encodeURIComponent(project)}/${key}`;

  test(`project ${key} selection requires a token, a known project, and a valid profile`, async () => {
    const before = readStrategy();
    assert.equal((await post(route, { profile }, false)).status, 401);
    assert.equal((await post(`/api/projects/missing/${key}`, { profile })).status, 404);
    assert.equal((await post(route, {})).status, 400);
    assert.equal((await post(route, { profile: 42 })).status, 400);
    const unknown = await post(route, { profile: 'missing' });
    assert.equal(unknown.status, 400);
    assert.deepEqual(await unknown.json(), { ok: false, error: `unknown ${key} profile "missing"` });
    assert.equal(readStrategy(), before);
  });

  test(`project ${key} selection stages the profile name and null in strategy`, async () => {
    const beforeFleet = readFleet(project);
    const beforeConfig = JSON.parse(readStrategy()).projects[project];
    for (const value of [profile, null]) {
      const res = await post(route, { profile: value });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ok: true, project, profile: value, applyRequired: true });
      assert.deepEqual(JSON.parse(readStrategy()).projects[project], {
        ...beforeConfig, policy: { ...beforeConfig.policy, [key]: value }
      });
      assert.equal(readFleet(project), beforeFleet);
    }
  });
}
