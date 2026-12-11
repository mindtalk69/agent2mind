import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startServer } from './helpers/server.mjs';

async function withServer(token, run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-origin-guard-'));
  const preload = path.join(root, 'no-network.mjs');
  fs.writeFileSync(preload, 'globalThis.fetch = async () => { throw Error("Unexpected external request"); };');
  const server = await startServer({
    timeoutMs: 60000,
    args: ['--import', preload],
    env: { A2M_TOKEN: token || '', A2M_ALLOWED_HOSTS: 'dash.example',
      A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off', A2M_GEO_REFRESH: 'off', A2M_CAPABILITY_REGISTRY: 'off',
      AGENT2MIND_DATA: root, AGENT2MIND_STATE: root, AGENT2MIND_AGENT_HOME: root, AGENT2MIND_PROJECT_ROOTS: root,
      AGENT2MIND_COORDINATION: 'off', OPENROUTER_API_KEY: '' },
  });
  const { base } = server;
  const request = (method, route, headers) => new Promise((resolve, reject) => {
    const req = http.request(base + route, { method, headers, signal: AbortSignal.timeout(15000) }, async (res) => {
      try {
        let body = '';
        for await (const chunk of res.setEncoding('utf8')) body += chunk;
        resolve({ status: res.statusCode, contentType: res.headers['content-type'], body });
      } catch (error) { reject(error); }
    });
    req.on('error', reject);
    req.end(method === 'POST' ? '{}' : undefined);
  });
  try {
    assert.ok(server.port > 0, 'dashboard server started');
    await run(request, base);
  } finally {
    await server.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const dismiss = '/api/notices/dismiss';
const version = '/api/version';
const rejectedOrigin = { status: 403, contentType: 'application/json', body: '{"error":"same origin required"}' };

test('dashboard origin and Host guards in no-token mode', { timeout: 90000 }, async (t) => {
  await withServer('', async (request, base) => {
    for (const [name, headers, status] of [
      ['foreign Origin', { origin: 'http://evil.example' }, 403],
      ['cross-site Fetch Metadata', { 'sec-fetch-site': 'cross-site' }, 403],
      ['same-site Fetch Metadata', { 'sec-fetch-site': 'same-site' }, 403],
      ['no browser headers', {}, 400],
      ['same-origin POST', { origin: base }, 400],
      ['same-origin HTTPS proxy POST', { host: 'dash.example:7317', origin: 'https://dash.example:7317', 'x-forwarded-proto': 'https' }, 400]
    ]) {
      await t.test(name, async () => {
        const response = await request('POST', dismiss, headers);
        assert.equal(response.status, status);
        if (status === 403) assert.deepEqual(response, rejectedOrigin);
      });
    }
    await t.test('guard applies outside the dismiss route and to methods other than POST', async () => {
      assert.deepEqual(await request('PATCH', version, { origin: 'http://evil.example' }), rejectedOrigin);
    });
    await t.test('foreign Host is refused', async () => {
      const response = await request('GET', version, { host: 'evil.example' });
      assert.equal(response.status, 403);
      assert.match(response.contentType, /^text\/plain\b/);
      assert.equal(response.body, 'host not allowed');
    });
    await t.test('allowed Host, IPv6 loopback and default Host work', async () => {
      assert.equal((await request('GET', version, { host: 'dash.example:7317' })).status, 200);
      assert.equal((await request('GET', version, { host: `[::1]:${new URL(base).port}` })).status, 200);
      assert.equal((await request('GET', version, { origin: 'http://evil.example' })).status, 200);
    });
  });
});

test('dashboard origin guard in token mode', { timeout: 90000 }, async (t) => {
  await withServer('origin-test', async (request) => {
    const headers = { authorization: 'Bearer origin-test' };
    assert.equal((await request('GET', version, headers)).status, 200);
    assert.equal((await request('GET', version, { ...headers, host: 'evil.example' })).status, 200);
    assert.deepEqual(await request('POST', dismiss, { ...headers, origin: 'http://evil.example' }), rejectedOrigin);
  });
});
