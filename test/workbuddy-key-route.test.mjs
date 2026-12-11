// T33 review (dsh r2 B1): the dashboard saves a key through POST /api/providers/<id>/key with test:true.
// A Tencent (formerly WorkBuddy) key is never probed, so that route must store it (mode 600) without calling any endpoint.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { startServer } from './helpers/server.mjs';

test('a Tencent key saved from the dashboard is stored without a probe', { timeout: 60000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-wbkey-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const registry = path.join(dir, 'providers.json');
  // The old kind name, as the operator saved it before the rename.
  fs.writeFileSync(registry, JSON.stringify({ version: 1, providers: [{ id: 'codebuddy', label: 'CodeBuddy', kind: 'codebuddy', endpoint: '', models: [], auth: { mode: 'api-key', envKey: 'CODEBUDDY_API_KEY' } }] }));
  const server = await startServer({
    env: { A2M_TOKEN: 'wb-test-token', A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off',
      AGENT2MIND_DATA: dir, JEV_KEY_FILE: path.join(dir, 'missing-jev-key'), TYPESAFE_API_KEY: '', AGENT2MIND_STATE: dir,
      AGENT2MIND_AGENT_HOME: dir, AGENT2MIND_PROJECT_ROOTS: dir, AGENT2MIND_PROVIDERS: registry },
  });
  t.after(() => server.stop());
  const { base } = server;
  assert.ok(server.port > 0, 'server started');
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
