import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mergeClaudeConfig, applyClaudeRegistration, planMcpRegistration } from '../src/mcp-register.mjs';

test('claude config merge adds jcodemunch once and preserves other servers', () => {
  const raw = JSON.stringify({
    keep: true,
    mcpServers: { agent2mind: { type: 'stdio', command: '/usr/bin/node', args: ['x'] } }
  });
  const first = mergeClaudeConfig(raw, '/opt/jcodemunch-mcp');
  assert.equal(first.changed, true);
  assert.equal(first.config.keep, true);
  assert.equal(first.config.mcpServers.agent2mind.command, '/usr/bin/node');
  assert.deepEqual(first.config.mcpServers.jcodemunch, {
    type: 'stdio', command: '/opt/jcodemunch-mcp', args: [], env: {}
  });

  const second = mergeClaudeConfig(JSON.stringify(first.config), '/opt/jcodemunch-mcp');
  assert.equal(second.changed, false);
  assert.throws(() => mergeClaudeConfig('{not json', '/opt/jcodemunch-mcp'), /not valid JSON/);
});

test('claude registration writes 600, backs up, and is idempotent', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-mcp-home-'));
  const file = path.join(home, '.claude.json');
  fs.writeFileSync(file, JSON.stringify({ keep: true, mcpServers: {} }, null, 2));
  fs.chmodSync(file, 0o644);

  const first = applyClaudeRegistration({ home, command: '/opt/jcodemunch-mcp' });
  assert.equal(first.action, 'add');
  assert.ok(first.backup);
  assert.equal(fs.statSync(first.backup).mode & 0o777, 0o600);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).keep, true);

  const second = applyClaudeRegistration({ home, command: '/opt/jcodemunch-mcp' });
  assert.equal(second.action, 'skip');
  fs.rmSync(home, { recursive: true, force: true });
});

test('plan marks installed MCP clients and skips configured ones', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-mcp-plan-'));
  const bins = {
    'jcodemunch-mcp': '/opt/jcodemunch-mcp',
    claude: '/opt/claude',
    codex: '/opt/codex',
    agy: '/opt/agy'
  };
  const plan = planMcpRegistration({
    home,
    whichFn: (bin) => bins[bin] || null,
    runFn: (bin, args) => {
      if (bin === '/opt/codex') return { status: 0, stdout: 'Name Command\njcodemunch /opt/jcodemunch-mcp', stderr: '' };
      return { status: 0, stdout: 'No MCP servers configured.', stderr: '' };
    }
  });
  const byId = Object.fromEntries(plan.actions.map((a) => [a.id, a]));
  assert.equal(byId.claude.action, 'add');
  assert.equal(byId.codex.action, 'skip');
  assert.equal(byId.agy.action, 'add');
  assert.equal(byId.pi.action, 'missing');
  assert.equal(byId.grok.action, 'missing');
  assert.equal(byId.opencode.action, 'missing');
  assert.equal(byId.hermes.action, 'missing');
  fs.rmSync(home, { recursive: true, force: true });
});

test('plan skips Hermes when config.yaml already lists jcodemunch', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-mcp-hermes-'));
  fs.mkdirSync(path.join(home, '.hermes'), { recursive: true });
  fs.writeFileSync(path.join(home, '.hermes', 'config.yaml'), 'mcp_servers:\n  jcodemunch:\n    command: /opt/jcodemunch-mcp\n');
  const plan = planMcpRegistration({
    home,
    whichFn: (bin) => (bin === 'jcodemunch-mcp' ? '/opt/jcodemunch-mcp' : bin === 'hermes' ? '/opt/hermes' : null),
    runFn: () => ({ status: 1, stdout: '', stderr: 'not run' })
  });
  assert.equal(plan.actions.find((a) => a.id === 'hermes').action, 'skip');
  fs.rmSync(home, { recursive: true, force: true });
});
