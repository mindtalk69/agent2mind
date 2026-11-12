import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildCapabilities } from '../src/capabilities.mjs';

const caps = buildCapabilities({
  scan: {
    agents: [
      { id: 'codex', lane: 'core', ready: true, dispatchable: true, flag: '--model', flagVerified: true, models: ['gpt-5'], model: { value: 'gpt-5' } },
      { id: 'dsh', lane: 'long-tail fixes', ready: true, dispatchable: true, flag: '--model', flagVerified: false, models: ['deepseek-v4-pro'], model: { value: 'deepseek-v4-pro' } }
    ],
    projects: [{
      name: 'demo', hasFleet: true, fleetUpdated: '2026-01-01T00:00:00.000Z',
      fleet: { lanes: [{ agent: 'codex', lane: 'core implementation', model: 'gpt-5', dispatches: false }] }
    }]
  },
  strategy: { agents: [{ id: 'codex', enabled: true, model: 'gpt-5' }, { id: 'dsh', enabled: true, model: 'deepseek-v4-pro' }] },
  health: { agents: { codex: { score: 90, dispatches: 3 } } },
  openrouter: { models: { models: [] } },
  policy: { maxAgents: 3, coordinators: ['claude'], rules: { core: ['codex'] } },
  generatedAt: '2026-01-01T00:00:00.000Z'
});

test('MCP server lists capability tools and returns a recommendation', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-mcp-'));
  const file = path.join(dir, 'capabilities.json');
  fs.writeFileSync(file, JSON.stringify(caps));
  // A second checkout of the same project: only dsh has a lane here. The
  // local root must win over the snapshot's demo lanes.
  const local = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-local-'));
  fs.mkdirSync(path.join(local, 'docs', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(local, 'docs', 'agents', 'fleet.json'), JSON.stringify({
    project: 'demo', updated: '2026-02-02T00:00:00.000Z',
    policy: { maxConcurrent: 2, maxConcurrentCeiling: 8 },
    lanes: [
      { agent: 'dsh', lane: 'long-tail fixes', model: 'deepseek-v4-pro', usedHere: true, dispatchable: true, ready: true },
      { agent: 'goose', lane: 'core implementation', model: null, usedHere: false }
    ]
  }));
  const input = [
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }),
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'recommend_model', arguments: { taskType: 'core' } } }),
    JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'fleet_capabilities', arguments: { project: 'demo' } } }),
    JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'fleet_capabilities', arguments: { project: 'nope' } } }),
    JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'fleet_capabilities', arguments: { projectRoot: local } } }),
    JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'report_capability', arguments: { agent: 'muse', model: 'muse-wonder-1.0', taskType: 'docs', claim: 'Modelgrep headroom looks fine', source: 'https://modelgrep.com/api/v1/models/muse-wonder-1.0', fetchedAt: '2026-01-02T00:00:00.000Z' } } }),
    JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'coordination_record', arguments: { type: 'objective.submitted', project: 'demo', objective: 'Exercise the coordination surface', actor: 'claude' } } })
  ].join('\n') + '\n';
  const out = execFileSync(process.execPath, ['mcp/capabilities.mjs'], {
    input, encoding: 'utf8', timeout: 10000,
    env: { ...process.env, AGENT2MIND_CAPABILITIES: file, JEV_KEY_FILE: path.join(dir, 'missing-jev-key'), TYPESAFE_API_KEY: '', AGENT2MIND_COORDINATION_LOG: path.join(dir, 'coordination.jsonl'), AGENT2MIND_SHARED_COORDINATION_LOG: path.join(dir, 'shared-coordination.jsonl'), AGENT2MIND_COORDINATION_INBOX: path.join(dir, 'inbox.jsonl') }
  });
  const msgs = out.trim().split('\n').map((l) => JSON.parse(l));
  const init = msgs.find((m) => m.id === 1);
  assert.equal(init.result.serverInfo.name, 'agent2mind-capabilities');
  const list = msgs.find((m) => m.id === 2);
  assert.ok(list.result.tools.some((t) => t.name === 'recommend_model'));
  assert.ok(list.result.tools.some((t) => t.name === 'model_feedback'));
  assert.ok(list.result.tools.some((t) => t.name === 'coordination_record'));
  assert.ok(list.result.tools.some((t) => t.name === 'coordination_state'));
  assert.ok(list.result.tools.some((t) => t.name === 'coordination_inbox'));
  for (const name of ['assessment_submit', 'assessment_state', 'assessment_failure', 'assessment_decide']) assert.ok(list.result.tools.some((t) => t.name === name), name);
  const call = msgs.find((m) => m.id === 3);
  const payload = JSON.parse(call.result.content[0].text);
  assert.equal(payload.recommendations[0].agent, 'codex');
  assert.equal(payload.recommendations[0].model, 'gpt-5');
  assert.ok(['delegate', 'queue', 'blocked'].includes(payload.delegation.decision), `unexpected delegation decision ${payload.delegation.decision}`);
  assert.equal(payload.delegation.policy.delegationFirst, true);
  assert.equal(payload.delegation.policy.maxDelegatedRecoveryAttempts, 2);
  assert.ok(Array.isArray(payload.delegation.reasons) && payload.delegation.reasons.length > 0);
  if (payload.delegation.decision === 'delegate') assert.equal(payload.delegation.selected.agent, 'codex');

  const scoped = JSON.parse(msgs.find((m) => m.id === 4).result.content[0].text);
  assert.equal(scoped.project.name, 'demo');
  const codex = scoped.agents.find((a) => a.id === 'codex');
  assert.equal(codex.assigned, true);
  assert.equal(codex.fleetLane, 'core implementation');
  assert.equal(codex.usedHere, false);
  assert.equal(codex.dispatchable, true);
  const dsh = scoped.agents.find((a) => a.id === 'dsh');
  assert.equal(dsh.assigned, false);
  assert.equal(dsh.dispatchable, true);

  const unknown = msgs.find((m) => m.id === 5);
  assert.equal(unknown.result.isError, true);
  const err = JSON.parse(unknown.result.content[0].text);
  assert.equal(err.error, 'unknown project');
  assert.deepEqual(err.knownProjects, ['demo']);

  const locallyScoped = JSON.parse(msgs.find((m) => m.id === 6).result.content[0].text);
  assert.equal(locallyScoped.project.name, 'demo');
  assert.equal(locallyScoped.context.assignmentSource, 'local');
  assert.equal(locallyScoped.context.projectRoot, local);
  assert.equal(locallyScoped.project.source, 'local');
  assert.equal(locallyScoped.project.maxConcurrent, 2);
  assert.equal(locallyScoped.project.maxConcurrentCeiling, 8);
  const localCodex = locallyScoped.agents.find((a) => a.id === 'codex');
  assert.equal(localCodex.assigned, false);
  assert.equal(localCodex.dispatchable, true);
  const localDsh = locallyScoped.agents.find((a) => a.id === 'dsh');
  assert.equal(localDsh.assigned, true);
  assert.equal(localDsh.usedHere, true);
  const localGoose = locallyScoped.agents.find((a) => a.id === 'goose');
  assert.equal(localGoose.known, false);
  assert.equal(localGoose.scanMissing, true);
  assert.equal(localGoose.assigned, true);
  assert.deepEqual(locallyScoped.checks.missingFromScan, ['goose']);
  assert.match(locallyScoped.warnings.join(' '), /goose/);
  // The name-only lookup keeps the snapshot, but says so.
  assert.equal(scoped.context.assignmentSource, 'snapshot');
  assert.match(scoped.warning, /pass projectRoot/);
  assert.equal(init.result.serverInfo.version, '1.3.0');

  const report = JSON.parse(msgs.find((m) => m.id === 7).result.content[0].text);
  const coord = JSON.parse(msgs.find((m) => m.id === 8).result.content[0].text);
  assert.equal(coord.ok, true);
  assert.equal(coord.event.type, 'objective.submitted');
  assert.match(coord.event.handoffId, /^demo\/exercise-the-coordination-surface\//);
  assert.equal(report.ok, true);
  assert.equal(report.status, 'unverified_no_key');
  assert.equal(report.jev.error, 'no_api_key');
  assert.equal(report.context.keyReadable, false);
  assert.match(report.handoff, /Capability: muse\/muse-wonder-1\.0/);
  assert.match(report.handoff, /JEV: no_api_key/);
  fs.rmSync(local, { recursive: true, force: true });
  fs.rmSync(dir, { recursive: true, force: true });
});
