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
    env: { ...process.env, AGENT2MIND_ROLES: path.join(dir, 'roles.json'), AGENT2MIND_CAPABILITIES: file, JEV_KEY_FILE: path.join(dir, 'missing-jev-key'), TYPESAFE_API_KEY: '', AGENT2MIND_COORDINATION_LOG: path.join(dir, 'coordination.jsonl'), AGENT2MIND_SHARED_COORDINATION_LOG: path.join(dir, 'shared-coordination.jsonl'), AGENT2MIND_COORDINATION_INBOX: path.join(dir, 'inbox.jsonl') }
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

test('direct MCP JEV tools follow the default decision profile', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-mcp-jev-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const roles = path.join(dir, 'roles.json');
  const registry = path.join(dir, 'providers.json');
  const requests = path.join(dir, 'requests.jsonl');
  const log = path.join(dir, 'coordination.jsonl');
  const preload = path.join(dir, 'fetch.mjs');
  const endpoint = 'https://sumopod.invalid/v1';
  const vaultKey = 'fixture-sumopod-vault-key';
  fs.mkdirSync(path.join(dir, 'providers'));
  fs.writeFileSync(path.join(dir, 'providers', 'sumopod.key'), vaultKey, { mode: 0o600 });
  fs.writeFileSync(registry, JSON.stringify({ providers: [
    { id: 'sumopod', kind: 'sumopod', endpoint },
    { id: 'disabled', kind: 'sumopod', endpoint, enabled: false },
    { id: 'wrong-kind', kind: 'custom-openai', endpoint },
    { id: 'no-key', kind: 'sumopod', endpoint }
  ] }));
  fs.writeFileSync(preload, `
    import fs from 'node:fs';
    globalThis.fetch = async (url, options) => {
      const auth = options.headers.authorization;
      const body = JSON.parse(options.body);
      fs.appendFileSync(${JSON.stringify(requests)}, JSON.stringify({
        url, model: body.model, vaultAuth: auth === 'Bearer ${vaultKey}', legacyAuth: auth === 'Bearer fixture-hosted-key'
      }) + '\\n');
      if (body.state.task === 'Fail check') throw new Error('Fetch failure echoed ' + auth);
      return { ok: true, json: async () => ({
        answers: { best: { probabilities: { best: 0.9 }, confidence: 0.8 }, safe: { noul: 0.9 } }, usage: { echo: auth }
      }) };
    };
  `);
  function call(name, args, options) {
    fs.writeFileSync(roles, JSON.stringify({ defaultDecisionProfile: 'routing', decisionProfiles: {
      default: { provider: 'jev' }, routing: { provider: 'jev', options }
    } }));
    fs.writeFileSync(requests, '');
    const out = execFileSync(process.execPath, ['--import', preload, 'mcp/capabilities.mjs'], {
      input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) + '\n',
      encoding: 'utf8', timeout: 10000,
      env: { ...process.env, AGENT2MIND_DATA: dir, AGENT2MIND_STATE: dir, AGENT2MIND_ROLES: roles,
        AGENT2MIND_PROVIDERS: registry, TYPESAFE_API_KEY: 'fixture-hosted-key', AGENT2MIND_COORDINATION: 'on',
        AGENT2MIND_COORDINATION_LOG: log, AGENT2MIND_SHARED_COORDINATION_LOG: path.join(dir, 'shared.jsonl'),
        AGENT2MIND_JEV_PAYLOADS: path.join(dir, 'payloads.jsonl') }
    });
    assert.ok(!out.includes(vaultKey), 'tool output exposes the vault key');
    assert.ok(!fs.existsSync(log) || !fs.readFileSync(log, 'utf8').includes(vaultKey), 'coordination exposes the vault key');
    return {
      result: JSON.parse(JSON.parse(out).result.content[0].text),
      sent: fs.readFileSync(requests, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
    };
  }
  const checkArgs = { task: 'Check', decision: 'Assign worker' };
  const reportArgs = { agent: 'codex', claim: 'Can run the test', source: 'https://evidence.invalid/' };
  const options = { provider: 'sumopod', model: 'jev-1.14.0' };
  const expected = [{ url: `${endpoint}/systemone`, model: 'jev-1.14.0', vaultAuth: true, legacyAuth: false }];
  await t.test('jev_check_decision uses the configured endpoint, model and vault key', () => {
    const { result, sent } = call('jev_check_decision', checkArgs, options);
    assert.deepEqual(sent, expected);
    assert.equal(result.verdict, 'accept');
  });
  await t.test('report_capability uses the configured endpoint, model and vault key', () => {
    const { result, sent } = call('report_capability', reportArgs, options);
    assert.deepEqual(sent, expected);
    assert.equal(result.status, 'validated');
  });
  await t.test('a profile without options uses hosted JEV defaults', () => {
    const { result, sent } = call('jev_check_decision', checkArgs);
    assert.deepEqual(sent, [{ url: 'https://api.typesafe.ai/v1/systemone', model: 'jev-latest', vaultAuth: false, legacyAuth: true }]);
    assert.equal(result.verdict, 'accept');
  });
  await t.test('unavailable providers send no request even with a hosted key configured', () => {
    for (const [provider, error] of [['unknown', 'provider_not_found'], ['disabled', 'provider_disabled'],
      ['wrong-kind', 'unsupported_provider'], ['no-key', 'no_api_key']]) {
      const { result, sent } = call('jev_check_decision', checkArgs, { ...options, provider });
      assert.deepEqual(sent, [], provider);
      assert.equal(result.ok, false, provider);
      assert.equal(result.error, error, provider);
    }
    const { result, sent } = call('report_capability', reportArgs, { ...options, provider: 'unknown' });
    assert.deepEqual(sent, []);
    assert.equal(result.status, 'unverified');
    assert.equal(result.jev.ok, false);
    assert.equal(result.jev.error, 'provider_not_found');
  });
  await t.test('an error that echoes the vault key is redacted', () => {
    const { result, sent } = call('jev_check_decision', { ...checkArgs, task: 'Fail check' }, options);
    assert.deepEqual(sent, expected);
    assert.equal(result.error, 'api_error');
    assert.match(result.detail, /Bearer \[redacted\]/);
  });
});
