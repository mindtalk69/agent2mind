import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from './helpers/server.mjs';

const TOKEN = 'scan-coalesce-test';
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const traceLines = (file) => {
  try { return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean); } catch { return []; }
};

function isolatedEnv(root, trace) {
  const preload = path.join(root, 'no-network.mjs');
  fs.writeFileSync(preload, 'globalThis.fetch = async () => { throw Error("Unexpected external request"); };');
  return {
    args: ['--import', preload],
    env: {
      A2M_TOKEN: TOKEN,
      A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off', A2M_GEO_REFRESH: 'off',
      A2M_CAPABILITY_REGISTRY: 'off',
      AGENT2MIND_DATA: root, AGENT2MIND_STATE: root,
      AGENT2MIND_AGENT_HOME: root, AGENT2MIND_PROJECT_ROOTS: root,
      A2M_STATE_TTL_MS: '500', A2M_BACKGROUND_STATE_TTL_MS: '4000',
      ...(trace ? { A2M_SCAN_TRACE: trace } : {}),
      OPENROUTER_API_KEY: '',
    },
  };
}

describe('background state scan coalescing', () => {
  let root; let trace; let server; let base;
  const headers = { authorization: `Bearer ${TOKEN}` };

  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-scan-coalesce-'));
    trace = path.join(root, 'scan-trace.log');
    server = await startServer(isolatedEnv(root, trace));
    base = server.base;
  });

  after(async () => {
    await server?.stop();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('lets dispatch SSE use the background TTL while interactive state uses its own TTL', async () => {
    const initial = traceLines(trace).length;
    const controller = new AbortController();
    const response = await fetch(`${base}/api/live/stream?source=dispatch`, { headers, signal: controller.signal });
    assert.equal(response.status, 200);
    await delay(3000);
    controller.abort();
    await response.body?.cancel().catch(() => {});

    const afterFeed = traceLines(trace).length;
    assert.ok(afterFeed - initial <= 2, `expected at most two scans while subscribed, got ${afterFeed - initial}`);

    await delay(600);
    const beforeInteractive = traceLines(trace).length;
    const state = await fetch(`${base}/api/state`, { headers });
    assert.equal(state.status, 200);
    await state.json();
    for (let waited = 0; waited < 5000 && traceLines(trace).length === beforeInteractive; waited += 50) await delay(50);
    assert.ok(traceLines(trace).length > beforeInteractive, 'interactive state refresh starts a scan after its TTL');
  });

  it('forces a fresh scan for an explicit registry refresh at the default background TTL', async () => {
    const registryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-scan-registry-'));
    const registryTrace = path.join(registryRoot, 'scan-trace.log');
    let registryServer;
    try {
      const env = isolatedEnv(registryRoot, registryTrace);
      registryServer = await startServer({
        ...env,
        env: {
          ...env.env,
          A2M_CAPABILITY_REGISTRY: 'on',
          A2M_BACKGROUND_STATE_TTL_MS: '60000',
        },
      });
      const warm = await fetch(`${registryServer.base}/api/state`, { headers });
      assert.equal(warm.status, 200);
      await warm.json();
      const beforeRefresh = traceLines(registryTrace).length;
      const refresh = await fetch(`${registryServer.base}/api/capabilities/profiles/refresh`, { method: 'POST', headers });
      assert.ok([200, 409].includes(refresh.status), `unexpected registry refresh status ${refresh.status}`);
      await refresh.json();
      assert.equal(traceLines(registryTrace).length, beforeRefresh + 1, 'manual registry refresh starts a fresh scan despite a warm background cache');
    } finally {
      await registryServer?.stop();
      fs.rmSync(registryRoot, { recursive: true, force: true });
    }
  });

  it('does not create a trace file when tracing is unset', async () => {
    const secondRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-scan-no-trace-'));
    const absentTrace = path.join(secondRoot, 'absent.log');
    let second;
    try {
      second = await startServer(isolatedEnv(secondRoot));
      const response = await fetch(`${second.base}/api/state`, { headers });
      assert.equal(response.status, 200);
      await response.json();
      assert.equal(fs.existsSync(absentTrace), false);
    } finally {
      await second?.stop();
      fs.rmSync(secondRoot, { recursive: true, force: true });
    }
  });

  it('continues refreshing when the trace path is unwritable', async () => {
    const secondRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-scan-bad-trace-'));
    const missingTrace = path.join(secondRoot, 'missing', 'scan-trace.log');
    let second;
    try {
      second = await startServer(isolatedEnv(secondRoot, missingTrace));
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await fetch(`${second.base}/api/state?refresh=1`, { headers });
        assert.equal(response.status, 200);
        await response.json();
      }
    } finally {
      await second?.stop();
      fs.rmSync(secondRoot, { recursive: true, force: true });
    }
  });
});
