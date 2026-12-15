import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mergeClaudeConfig, applyClaudeRegistration, planMcpRegistration, applyMcpRegistration, mergeMuseConfig, applyMuseRegistration, museSettingsPath } from '../src/mcp-register.mjs';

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
    xdgConfigHome: '',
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
    xdgConfigHome: '',
    whichFn: (bin) => (bin === 'jcodemunch-mcp' ? '/opt/jcodemunch-mcp' : bin === 'hermes' ? '/opt/hermes' : null),
    runFn: () => ({ status: 1, stdout: '', stderr: 'not run' })
  });
  assert.equal(plan.actions.find((a) => a.id === 'hermes').action, 'skip');
  fs.rmSync(home, { recursive: true, force: true });
});

test('muse merge adds jcodemunch under mcpServers and preserves the rest', () => {
  const raw = JSON.stringify({
    schema_version: 1,
    provider: 'meta',
    mcpServers: { other: { type: 'stdio', command: '/bin/other', args: [] } }
  });
  const first = mergeMuseConfig(raw, '/opt/jcodemunch-mcp');
  assert.equal(first.changed, true);
  assert.equal(first.config.provider, 'meta');
  assert.equal(first.config.schema_version, 1);
  assert.equal(first.config.mcpServers.other.command, '/bin/other');
  assert.deepEqual(first.config.mcpServers.jcodemunch, {
    type: 'stdio', command: '/opt/jcodemunch-mcp', args: [], mode: 'optional'
  });

  const second = mergeMuseConfig(JSON.stringify(first.config), '/opt/jcodemunch-mcp');
  assert.equal(second.changed, false);
  assert.throws(() => mergeMuseConfig('{not json', '/opt/jcodemunch-mcp'), /not valid JSON/);
});

test('muse merge creates schema_version and leaves an existing jcodemunch entry alone', () => {
  const fresh = mergeMuseConfig(null, '/opt/jcodemunch-mcp');
  assert.equal(fresh.changed, true);
  assert.equal(fresh.config.schema_version, 1);
  assert.deepEqual(fresh.config.mcpServers.jcodemunch, {
    type: 'stdio', command: '/opt/jcodemunch-mcp', args: [], mode: 'optional'
  });

  const custom = JSON.stringify({
    schema_version: 1,
    mcpServers: { jcodemunch: { type: 'stdio', command: '/custom/jcm', args: ['--flag'] } }
  });
  const kept = mergeMuseConfig(custom, '/opt/jcodemunch-mcp');
  assert.equal(kept.changed, false);
  assert.deepEqual(kept.config.mcpServers.jcodemunch, { type: 'stdio', command: '/custom/jcm', args: ['--flag'] });

  const empty = mergeMuseConfig(JSON.stringify({ schema_version: 1, mcpServers: { jcodemunch: {} } }), '/opt/jcodemunch-mcp');
  assert.equal(empty.changed, true);
  assert.equal(empty.config.mcpServers.jcodemunch.command, '/opt/jcodemunch-mcp');
});

test('muse merge folds legacy mcp_servers into mcpServers, canonical wins', () => {
  const merged = mergeMuseConfig(JSON.stringify({
    schema_version: 1,
    mcp_servers: {
      old: { command: '/bin/old' },
      same: { command: '/legacy' },
      jcodemunch: { command: '/custom/jcm' }
    },
    mcpServers: { same: { command: '/canonical' } }
  }), '/opt/jcodemunch-mcp');

  assert.equal(merged.changed, true);
  assert.equal(Object.hasOwn(merged.config, 'mcp_servers'), false);
  assert.equal(merged.config.mcpServers.old.command, '/bin/old');
  assert.equal(merged.config.mcpServers.same.command, '/canonical');
  assert.deepEqual(merged.config.mcpServers.jcodemunch, { command: '/custom/jcm' });
});

test('muse registration writes 600, backs up, and is idempotent', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-muse-home-'));
  const file = museSettingsPath({ home, xdgConfigHome: path.join(home, '.config') });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ schema_version: 1, provider: 'meta' }, null, 2));
  fs.chmodSync(file, 0o644);

  const first = applyMuseRegistration({ file, command: '/opt/jcodemunch-mcp' });
  assert.equal(first.action, 'add');
  assert.ok(first.backup);
  assert.equal(fs.statSync(first.backup).mode & 0o777, 0o600);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.provider, 'meta');
  assert.equal(saved.mcpServers.jcodemunch.command, '/opt/jcodemunch-mcp');

  const second = applyMuseRegistration({ file, command: '/opt/jcodemunch-mcp' });
  assert.equal(second.action, 'skip');
  fs.rmSync(home, { recursive: true, force: true });
});

test('plan registers muse through settings.json without shelling out', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-muse-plan-'));
  const xdgConfigHome = path.join(home, '.config');
  const plan = planMcpRegistration({
    home,
    xdgConfigHome,
    whichFn: (bin) => (bin === 'jcodemunch-mcp' ? '/opt/jcodemunch-mcp' : bin === 'muse' ? '/opt/muse' : null),
    runFn: () => { throw new Error('muse has no mcp add command'); }
  });
  const muse = plan.actions.find((a) => a.id === 'muse');
  assert.equal(muse.action, 'add');
  assert.equal(muse.file, path.join(xdgConfigHome, 'muse', 'settings.json'));

  const out = applyMcpRegistration(plan);
  const applied = out.results.find((r) => r.id === 'muse');
  assert.equal(applied.applied, true);
  const saved = JSON.parse(fs.readFileSync(muse.file, 'utf8'));
  assert.equal(saved.mcpServers.jcodemunch.command, '/opt/jcodemunch-mcp');

  const again = planMcpRegistration({
    home,
    xdgConfigHome,
    whichFn: (bin) => (bin === 'jcodemunch-mcp' ? '/opt/jcodemunch-mcp' : bin === 'muse' ? '/opt/muse' : null),
    runFn: () => { throw new Error('muse has no mcp add command'); }
  });
  assert.equal(again.actions.find((a) => a.id === 'muse').action, 'skip');
  fs.rmSync(home, { recursive: true, force: true });
});

test('muse settings path follows an absolute XDG_CONFIG_HOME', () => {
  assert.equal(museSettingsPath({ home: '/home/u', xdgConfigHome: '/xdg' }), '/xdg/muse/settings.json');
  assert.equal(museSettingsPath({ home: '/home/u', xdgConfigHome: 'relative' }), '/home/u/.config/muse/settings.json');
  assert.equal(museSettingsPath({ home: '/home/u', xdgConfigHome: '' }), '/home/u/.config/muse/settings.json');
});
