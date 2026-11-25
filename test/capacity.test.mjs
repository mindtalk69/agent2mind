import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCapacity, readCodexProvider } from '../src/capacity.mjs';
import { buildCapabilities, recommendFromCapabilities } from '../src/capabilities.mjs';

const agents = [
  { id: 'codex', bin: 'codex', ready: true, dispatchable: true, flag: '--model', advertised: ['gpt-5'], models: ['gpt-5'], model: { value: 'gpt-5' }, openrouter: 'proxy' },
  { id: 'opencode', bin: 'opencode', ready: true, dispatchable: true, flag: '-m', advertised: ['m'], models: ['m'], model: { value: 'openrouter/m' }, openrouter: 'supported' }
];
const strategy = { agents: [{ id: 'codex', enabled: true, model: 'gpt-5' }, { id: 'opencode', enabled: true, model: 'openrouter/m' }] };

test('capacity does not count resident app-server daemons as runs', () => {
  const caps = buildCapacity({
    agents, strategy: strategy.agents, projects: [],
    processLines: [
      'codex -c features.code_mode_host=true app-server --listen unix://',
      'codex app-server proxy',
      'codex app-server --listen stdio://'
    ],
    codex: { provider: 'azure', baseUrl: 'https://x.openai.azure.com', source: 'config' }
  });
  assert.equal(caps.codex.status, 'idle');
  assert.equal(caps.codex.activeRuns, 0);
  const run = buildCapacity({
    agents, strategy: strategy.agents, projects: [],
    processLines: ['codex app-server proxy', '/usr/local/bin/codex exec task.md'],
    codex: { provider: 'azure', baseUrl: 'https://x.openai.azure.com', source: 'config' }
  });
  assert.equal(run.codex.activeRuns, 1);
});

test('capacity marks active agents busy and leaves others idle', () => {
  const caps = buildCapacity({
    agents, strategy: strategy.agents, projects: [],
    processLines: ['/usr/local/bin/codex exec task.md', 'node src/server.mjs'],
    openrouter: { credits: { ok: true, remaining: 4, limit: 10, usage: 6 } },
    codex: { provider: 'azure', baseUrl: 'https://x.openai.azure.com', source: 'config' }
  });
  assert.equal(caps.codex.status, 'busy');
  assert.equal(caps.codex.activeRuns, 1);
  assert.equal(caps.codex.provider, 'azure');
  assert.equal(caps.opencode.status, 'idle');
  assert.equal(caps.opencode.provider, 'openrouter');
  assert.equal(caps.opencode.tokenHeadroom, 'ok');
});

test('an idle agent ranks above a busy agent with equal capability', () => {
  const scan = { agents, projects: [] };
  const caps = buildCapabilities({
    scan, strategy,
    health: { agents: { codex: { score: 60 }, opencode: { score: 60 } } },
    openrouter: { models: { models: [{ id: 'gpt-5' }, { id: 'm' }] }, credits: { ok: true, remaining: 10 } },
    policy: { rules: { core: ['codex', 'opencode'] } }
  });
  const codex = caps.agents.find((a) => a.id === 'codex');
  const opencode = caps.agents.find((a) => a.id === 'opencode');
  codex.capacity = { ...codex.capacity, status: 'busy', activeRuns: 2 };
  opencode.capacity = { ...opencode.capacity, status: 'idle', activeRuns: 0 };
  const rows = recommendFromCapabilities(caps, { taskType: 'core' });
  assert.equal(rows[0].agent, 'opencode');
  assert.ok(rows[0].reasons.includes('idle'));
});

test('codex provider parsing is narrow and does not invent reset data', () => {
  const out = readCodexProvider('/definitely/missing/config.toml');
  assert.equal(out.provider, null);
  const caps = buildCapacity({ agents: [agents[0]], strategy: strategy.agents, processLines: [], codex: { provider: 'openai', baseUrl: null, source: 'x' } });
  assert.equal(caps.codex.resetAt, null);
  assert.equal(caps.codex.resetSource, 'not exposed by the agent CLI');
});

test('Codex plan usage supplies headroom, plan and reset time', () => {
  const caps = buildCapacity({
    agents: [agents[0]], strategy: strategy.agents, processLines: [],
    codex: { provider: 'openai', baseUrl: null, source: 'x' },
    codexRate: { ok: true, usedPercent: 92, tokenHeadroom: 'low', resetAt: '2026-11-06T18:00:00.000Z', planType: 'pro', source: 'codex app-server account/rateLimits/read' }
  });
  assert.equal(caps.codex.tokenHeadroom, 'low');
  assert.equal(caps.codex.resetAt, '2026-11-06T18:00:00.000Z');
  assert.equal(caps.codex.planType, 'pro');
  assert.equal(caps.codex.billing, 'plan');
});

test('manual capacity overrides work for providers without a probe', () => {
  const caps = buildCapacity({
    agents: [agents[1]], strategy: strategy.agents, processLines: [],
    overrides: { opencode: { provider: 'minimax', usedPercent: 95, resetAt: '2026-11-07T00:00:00.000Z', planType: 'max', billing: 'plan' } }
  });
  assert.equal(caps.opencode.provider, 'minimax');
  assert.equal(caps.opencode.tokenHeadroom, 'low');
  assert.equal(caps.opencode.planType, 'max');
  assert.equal(caps.opencode.billing, 'plan');
});

test('recommendations keep at least one best model per eligible agent', () => {
  const scan = { agents, projects: [] };
  const caps = buildCapabilities({
    scan, strategy,
    health: { agents: { codex: { score: 90 }, opencode: { score: 20 } } },
    openrouter: { models: { models: [{ id: 'gpt-5' }, { id: 'm' }] }, credits: { ok: true, remaining: 10 } },
    policy: { rules: { core: ['codex', 'opencode'] } }
  });
  const rows = caps.recommendations.core;
  assert.ok(rows.some((r) => r.agent === 'codex'));
  assert.ok(rows.some((r) => r.agent === 'opencode'));
});

test('a codex probe that loses stdin resolves instead of crashing the service', async () => {
  const { EventEmitter } = await import('node:events');
  const { readCodexRateLimits } = await import('../src/capacity.mjs');
  class FakeChild extends EventEmitter {
    constructor() {
      super();
      this.stdout = new EventEmitter();
      this.stderr = new EventEmitter();
      this.stdin = new EventEmitter();
      this.stdin.write = () => {
        process.nextTick(() => this.stdin.emit('error', new Error('write EPIPE')));
        return false;
      };
      this.killed = false;
    }
    kill() { this.killed = true; }
  }
  const child = new FakeChild();
  const resultPromise = readCodexRateLimits({ spawnImpl: () => child, timeoutMs: 300 });
  setTimeout(() => child.emit('close'), 10);
  const result = await resultPromise;
  assert.equal(result.ok, false);
  assert.equal(child.killed, true);
});
