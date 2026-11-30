// T33 review (dsh r2 B1): the dashboard saves a key through POST /api/providers/<id>/key with test:true.
// A Tencent (formerly WorkBuddy) key is never probed, so that route must store it (mode 600) without calling any endpoint.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');

test('a Tencent key saved from the dashboard is stored without a probe', { timeout: 60000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-wbkey-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const listener = net.createServer();
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const registry = path.join(dir, 'providers.json');
  // The old kind name, as the operator saved it before the rename.
  fs.writeFileSync(registry, JSON.stringify({ version: 1, providers: [{ id: 'codebuddy', label: 'CodeBuddy', kind: 'codebuddy', endpoint: '', models: [], auth: { mode: 'api-key', envKey: 'CODEBUDDY_API_KEY' } }] }));
  const child = spawn(process.execPath, ['src/server.mjs'], { cwd: ROOT, env: { ...process.env,
    HOST: '127.0.0.1', PORT: String(port), A2M_TOKEN: 'wb-test-token', A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off',
    AGENT2MIND_DATA: dir, JEV_KEY_FILE: path.join(dir, 'missing-jev-key'), TYPESAFE_API_KEY: '', AGENT2MIND_STATE: dir,
    AGENT2MIND_AGENT_HOME: dir, AGENT2MIND_PROJECT_ROOTS: dir, AGENT2MIND_PROVIDERS: registry }, stdio: 'ignore' });
  t.after(() => child.kill());
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    try { await fetch(base, { signal: AbortSignal.timeout(1000) }); ready = true; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  assert.ok(ready, 'server started');
  const res = await fetch(base + '/api/providers/codebuddy/key', {
    method: 'POST', headers: { authorization: 'Bearer wb-test-token', 'content-type': 'application/json' },
    body: JSON.stringify({ key: 'sk-tp-test-only', test: true })
  });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(body.test, null, 'no live test ran');
  const keyFile = path.join(dir, 'providers', 'codebuddy.key');
  assert.equal(fs.readFileSync(keyFile, 'utf8').trim(), 'sk-tp-test-only');
  assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600);
  const saved = JSON.parse(fs.readFileSync(registry, 'utf8')).providers.find((p) => p.id === 'codebuddy');
  assert.match(saved.validation.detail, /not tested against an endpoint/);
});
