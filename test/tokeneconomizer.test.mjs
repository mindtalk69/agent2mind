import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectTokeneconomizer, planTokeneconomizer, applyTokeneconomizer } from '../src/tokeneconomizer.mjs';
import { inspectTooling } from '../src/tooling.mjs';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-te-'));
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  return { dir, home };
}

function clone(home) {
  const dir = path.join(home, 'TokenEconomizer');
  fs.mkdirSync(path.join(dir, 'plugin', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin', 'scripts', 'te'), '#!/bin/sh\n');
  fs.mkdirSync(path.join(dir, 'plugin', 'opencode'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin', 'opencode', 'tokeneconomizer.ts'), '// te\n');
  fs.mkdirSync(path.join(dir, 'plugin', 'hermes'), { recursive: true });
  return dir;
}

function claudePlugin(home) {
  const file = path.join(home, '.claude', 'plugins', 'installed_plugins.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 2, plugins: { 'tokeneconomizer@tokeneconomizer': { scope: 'user' } } }));
}

function codexPlugin(home, enabled = true) {
  const file = path.join(home, '.codex', 'config.toml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `[plugins."tokeneconomizer@tokeneconomizer"]\nenabled = ${enabled}\n`);
}

function piPlugin(home) {
  const file = path.join(home, '.pi', 'agent', 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ packages: ['git:github.com/microsoft/TokenEconomizer'] }));
}

function hermesEnabled(home) {
  const file = path.join(home, '.hermes', 'config.yaml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'plugins:\n  enabled:\n    - tokeneconomizer\n');
}

test('an empty home reports no clone and no registered agent', () => {
  const { dir, home } = fixture();
  const s = inspectTokeneconomizer({ home, python: '/usr/bin/python3' });
  assert.equal(s.clone, null);
  assert.equal(s.installed, false);
  assert.equal(s.ready, false);
  assert.deepEqual(s.installedAgents, []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inspect reads each agent registration from its real file', () => {
  const { dir, home } = fixture();
  const c = clone(home);
  claudePlugin(home);
  codexPlugin(home);
  piPlugin(home);
  fs.mkdirSync(path.join(home, '.config', 'opencode', 'plugins'), { recursive: true });
  fs.symlinkSync(path.join(c, 'plugin', 'opencode', 'tokeneconomizer.ts'), path.join(home, '.config', 'opencode', 'plugins', 'tokeneconomizer.ts'));
  fs.mkdirSync(path.join(home, '.hermes', 'plugins'), { recursive: true });
  fs.symlinkSync(path.join(c, 'plugin', 'hermes'), path.join(home, '.hermes', 'plugins', 'tokeneconomizer'));
  hermesEnabled(home);

  const s = inspectTokeneconomizer({ home, python: '/usr/bin/python3' });
  assert.equal(s.clone, c);
  assert.equal(s.te, path.join(c, 'plugin', 'scripts', 'te'));
  assert.deepEqual(s.installedAgents, ['claude', 'codex', 'pi', 'opencode', 'hermes']);
  assert.equal(s.installed, true);
  assert.equal(s.ready, true);
  assert.equal(s.state, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a disabled Codex plugin is not counted as installed', () => {
  const { dir, home } = fixture();
  clone(home);
  codexPlugin(home, false);
  const s = inspectTokeneconomizer({ home, python: '/usr/bin/python3' });
  assert.equal(s.agents.codex, false);
  assert.equal(s.installed, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('plan installs only the agents that are available and missing', () => {
  const { dir, home } = fixture();
  const c = clone(home);
  claudePlugin(home);
  const plan = planTokeneconomizer({
    home,
    bins: { claude: '/x/claude', codex: '/x/codex', pi: '/x/pi', opencode: '/x/opencode', hermes: '/x/hermes' }
  });
  assert.deepEqual(plan.actions.map((a) => a.agent), ['codex', 'codex', 'pi', 'opencode', 'hermes', 'hermes']);
  assert.match(plan.actions[0].line, /^codex plugin marketplace add /);
  assert.match(plan.actions[1].line, /tokeneconomizer@tokeneconomizer/);
  assert.equal(plan.actions[3].source, path.join(c, 'plugin', 'opencode', 'tokeneconomizer.ts'));
  assert.equal(plan.actions[4].target, path.join(home, '.hermes', 'plugins', 'tokeneconomizer'));
  assert.match(plan.actions[5].line, /^hermes plugins enable tokeneconomizer$/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a missing clone adds one clone action and no invented installers', () => {
  const { dir, home } = fixture();
  const plan = planTokeneconomizer({ home, bins: {} });
  assert.equal(plan.actions.length, 1);
  assert.equal(plan.actions[0].action, 'clone');
  assert.equal(plan.actions[0].args[2], path.join(home, 'TokenEconomizer'));
  assert.deepEqual(plan.available, []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('apply links opencode and hermes without running a model call', () => {
  const { dir, home } = fixture();
  const c = clone(home);
  hermesEnabled(home);
  const plan = planTokeneconomizer({ home, bins: { opencode: '/x/opencode', hermes: '/x/hermes' } });
  const calls = [];
  const out = applyTokeneconomizer(plan, { run: (cmd, args) => { calls.push([cmd, ...args].join(' ')); return { status: 0, signal: null, stdout: 'ok', stderr: '' }; } });
  assert.deepEqual(calls, []);
  assert.equal(out.ok, true);
  assert.equal(fs.readlinkSync(path.join(home, '.config', 'opencode', 'plugins', 'tokeneconomizer.ts')), path.join(c, 'plugin', 'opencode', 'tokeneconomizer.ts'));
  assert.equal(fs.readlinkSync(path.join(home, '.hermes', 'plugins', 'tokeneconomizer')), path.join(c, 'plugin', 'hermes'));
  assert.deepEqual(out.status.installedAgents, ['opencode', 'hermes']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a linked but unenabled Hermes plugin plans the enable command', () => {
  const { dir, home } = fixture();
  const c = clone(home);
  fs.mkdirSync(path.join(home, '.hermes', 'plugins'), { recursive: true });
  fs.symlinkSync(path.join(c, 'plugin', 'hermes'), path.join(home, '.hermes', 'plugins', 'tokeneconomizer'));
  const plan = planTokeneconomizer({ home, bins: { hermes: '/x/hermes' } });
  assert.deepEqual(plan.actions.map((a) => a.action), ['command']);
  assert.match(plan.actions[0].line, /^hermes plugins enable tokeneconomizer$/);
  assert.equal(plan.status.agents.hermes, false);
  assert.equal(plan.status.linked.hermes, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an existing conflicting target is reported, not overwritten', () => {
  const { dir, home } = fixture();
  clone(home);
  const target = path.join(home, '.config', 'opencode', 'plugins', 'tokeneconomizer.ts');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, 'hand-written\n');
  const plan = planTokeneconomizer({ home, bins: { opencode: '/x/opencode' } });
  const out = applyTokeneconomizer(plan, { run: () => ({ status: 0, stdout: '', stderr: '' }) });
  assert.equal(out.ok, false);
  assert.match(out.results[0].stderr, /target exists/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'hand-written\n');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inspectTooling carries the TokenEconomizer state alongside the project flags', () => {
  const { dir, home } = fixture();
  const project = path.join(dir, 'project');
  fs.mkdirSync(path.join(project, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(project, 'RTK.md'), '# rtk\n');
  fs.writeFileSync(path.join(project, '.codex', 'hooks.json'), '{}\n');
  fs.writeFileSync(path.join(project, 'AGENTS.md'), '@RTK.md\n\n## Code Exploration Policy\n\npolicy\n');
  fs.writeFileSync(path.join(project, 'CLAUDE.md'), '## Code Exploration Policy\n\npolicy\n');
  claudePlugin(home);

  const s = inspectTooling(project, { home, python: '/usr/bin/python3' });
  assert.equal(s.rtk, true);
  assert.equal(s.codexHook, true);
  assert.equal(s.agentsPolicy, true);
  assert.equal(s.claudePolicy, true);
  assert.equal(s.te, true);
  assert.deepEqual(s.teAgents, ['claude']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a stale clone reports a skip rather than creating a dangling link', () => {
  const { dir, home } = fixture();
  const c = clone(home);
  fs.rmSync(path.join(c, 'plugin', 'hermes'), { recursive: true, force: true });
  const plan = planTokeneconomizer({ home, bins: { hermes: '/x/hermes' } });
  assert.equal(plan.actions[0].action, 'skip');
  assert.match(plan.actions[0].reason, /git pull/);
  const out = applyTokeneconomizer(plan, { run: () => ({ status: 0, stdout: '', stderr: '' }) });
  assert.equal(out.results[0].status, 0);
  assert.match(out.results[0].stdout, /git pull/);
  assert.equal(fs.existsSync(path.join(home, '.hermes', 'plugins', 'tokeneconomizer')), false);
  fs.rmSync(dir, { recursive: true, force: true });
});
