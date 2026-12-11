import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../bin/a2a-gateway.mjs', import.meta.url));
const host = '127.0.0.1';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-a2a-service-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const projects = path.join(root, 'projects');
  const fleetDir = path.join(projects, 'alpha', 'docs', 'agents');
  fs.mkdirSync(fleetDir, { recursive: true });
  fs.writeFileSync(path.join(fleetDir, 'fleet.json'), JSON.stringify({ lanes: [{ agent: 'worker', generalist: true }] }));
  const state = path.join(root, 'state');
  const env = {
    ...process.env, HOME: root, AGENT2MIND_AGENT_HOME: root, AGENT2MIND_STATE: state,
    AGENT2MIND_PROJECT_ROOTS: projects, AGENT2MIND_DATA: path.join(root, 'data'),
    AGENT2MIND_COORDINATION_LOG: path.join(state, 'coordination.jsonl'),
    AGENT2MIND_SHARED_COORDINATION_LOG: path.join(root, 'shared.jsonl'), AGENT2MIND_COORDINATION: 'on',
    A2M_A2A_GATEWAY: 'off', A2M_A2A_HOST: host
  };
  const run = (...args) => spawnSync(process.execPath, [entry, ...args], { env, encoding: 'utf8', timeout: 20000 });
  return { env, state, run };
}

async function freePort() {
  const server = net.createServer();
  const ready = once(server, 'listening');
  server.listen(0, host);
  await ready;
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return String(port);
}

async function assertNoListener(port) {
  const socket = net.createConnection({ host, port, timeout: 5000 });
  try {
    await assert.rejects(Promise.race([
      once(socket, 'connect'),
      once(socket, 'timeout')
    ]), { code: 'ECONNREFUSED' });
  } finally {
    socket.destroy();
  }
}

test('the switch must be exactly on before the gateway listens', async (t) => {
  const { env, run } = fixture(t);
  env.A2M_A2A_GATEWAY = 'On';
  env.A2M_A2A_PORT = await freePort();
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'a2a gateway off (A2M_A2A_GATEWAY != on)\n');
  await assertNoListener(env.A2M_A2A_PORT);
});

test('non-loopback gateway startup refuses an empty caller vault', async (t) => {
  const { env, run } = fixture(t);
  env.A2M_A2A_GATEWAY = 'on';
  env.A2M_A2A_HOST = '0.0.0.0';
  env.A2M_A2A_PORT = await freePort();
  const result = run('serve');
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /enabled caller/);
  await assertNoListener(env.A2M_A2A_PORT);
});

test('the loopback process serves the card and authenticated proposals, audits each call and stops on SIGTERM', { timeout: 60000 }, async (t) => {
  const { env, state, run } = fixture(t);
  const added = run('callers', 'add', 'partner', '--projects', 'alpha');
  assert.equal(added.status, 0, added.stderr);
  const [token] = added.stdout.match(/[A-Za-z0-9_-]{43}/g);
  env.A2M_A2A_GATEWAY = 'on';
  env.A2M_A2A_PORT = await freePort();
  const origin = `http://${host}:${env.A2M_A2A_PORT}`;
  const child = spawn(process.execPath, [entry], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  const exited = once(child, 'close');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
  });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });

  let card;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    assert.equal(child.exitCode, null, stderr);
    try { card = await fetch(`${origin}/.well-known/agent-card.json`, { signal: AbortSignal.timeout(10000) }); }
    catch (error) {
      if (error.cause?.code !== 'ECONNREFUSED') throw error;
      await delay(50);
      continue;
    }
    break;
  }
  assert.ok(card, stderr);
  assert.equal(card.status, 200);
  assert.ok(card.headers.get('etag'));
  const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const payload = await card.json();
  assert.equal(payload.version, version);
  assert.equal(payload.supportedInterfaces[0].url, `${origin}/rpc`);

  const denied = await fetch(`${origin}/rpc`, { method: 'POST', headers: { 'X-Forwarded-For': '203.0.113.5' } });
  assert.equal(denied.status, 401);
  assert.equal(await denied.text(), '');
  const response = await fetch(`${origin}/rpc`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'SendMessage', params: {
      tenant: 'alpha', message: { messageId: 'first', role: 'ROLE_USER', parts: [{ text: 'private proposal text' }] }
    } })
  });
  assert.equal(response.status, 200);
  const { result: { task } } = await response.json();
  assert.equal(task.status.state, 'TASK_STATE_SUBMITTED');

  child.kill('SIGTERM');
  assert.deepEqual(await exited, [0, null], stderr);
  await assertNoListener(env.A2M_A2A_PORT);
  const audit = fs.readFileSync(path.join(state, 'a2a', 'audit.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const entries = audit.map(({ at, ...entry }) => {
    assert.ok(Number.isFinite(Date.parse(at)));
    return entry;
  });
  assert.deepEqual(entries, [
    { caller: 'local', method: 'GET card', tenant: null, taskId: null, outcome: 'ok' },
    { caller: '-', method: 'POST /rpc', tenant: null, taskId: null, outcome: '401' },
    { caller: 'partner', method: 'SendMessage', tenant: 'alpha', taskId: task.id, outcome: 'ok' }
  ]);
});

test('callers add shows the token once, list hides its hash, and remove deletes the caller', (t) => {
  const { state, run } = fixture(t);
  const added = run('callers', 'add', 'partner', '--projects', 'alpha,beta');
  assert.equal(added.status, 0, added.stderr);
  const tokens = added.stdout.match(/[A-Za-z0-9_-]{43}/g) ?? [];
  assert.equal(tokens.length, 1);
  assert.match(added.stdout, /not stored.*cannot be shown again/);
  const [token] = tokens;
  const vault = fs.readFileSync(path.join(state, 'providers', 'a2a-callers.json'), 'utf8');
  const hash = createHash('sha256').update(token).digest('hex');
  assert.ok(!vault.includes(token));
  assert.equal(JSON.parse(vault).callers[0].tokenSha256, hash);

  const listed = run('callers', 'list');
  assert.equal(listed.status, 0, listed.stderr);
  assert.doesNotMatch(listed.stdout, /[a-f0-9]{64}/);
  assert.ok(!listed.stdout.includes(token));
  assert.deepEqual(JSON.parse(listed.stdout).map(({ id, projects }) => ({ id, projects })), [
    { id: 'partner', projects: ['alpha', 'beta'] }
  ]);
  assert.equal(run('callers', 'remove', 'partner').status, 0);
  assert.deepEqual(JSON.parse(run('callers', 'list').stdout), []);
});
