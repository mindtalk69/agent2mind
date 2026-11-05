import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildCapabilities } from '../src/capabilities.mjs';

const caps = buildCapabilities({
  scan: { agents: [{ id: 'codex', lane: 'core', ready: true, dispatchable: true, flag: '--model', flagVerified: true, models: ['gpt-5'], model: { value: 'gpt-5' } }] },
  strategy: { agents: [{ id: 'codex', enabled: true, model: 'gpt-5' }] },
  health: { agents: { codex: { score: 90, dispatches: 3 } } },
  openrouter: { models: { models: [] } },
  policy: { maxAgents: 3, coordinators: ['claude'], rules: { core: ['codex'] } },
  generatedAt: '2026-01-01T00:00:00.000Z'
});

test('MCP server lists capability tools and returns a recommendation', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-mcp-'));
  const file = path.join(dir, 'capabilities.json');
  fs.writeFileSync(file, JSON.stringify(caps));
  const input = [
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }),
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'recommend_model', arguments: { taskType: 'core' } } })
  ].join('\n') + '\n';
  const out = execFileSync(process.execPath, ['mcp/capabilities.mjs'], {
    input, encoding: 'utf8', timeout: 10000,
    env: { ...process.env, AGENT2MIND_CAPABILITIES: file }
  });
  const msgs = out.trim().split('\n').map((l) => JSON.parse(l));
  const init = msgs.find((m) => m.id === 1);
  assert.equal(init.result.serverInfo.name, 'agent2mind-capabilities');
  const list = msgs.find((m) => m.id === 2);
  assert.ok(list.result.tools.some((t) => t.name === 'recommend_model'));
  assert.ok(list.result.tools.some((t) => t.name === 'model_feedback'));
  const call = msgs.find((m) => m.id === 3);
  const payload = JSON.parse(call.result.content[0].text);
  assert.equal(payload.recommendations[0].agent, 'codex');
  assert.equal(payload.recommendations[0].model, 'gpt-5');
  fs.rmSync(dir, { recursive: true, force: true });
});
