import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { readCodebuddySettings } from '../src/scan.mjs';
import { buildCapabilities } from '../src/capabilities.mjs';
import { byId } from '../src/agents.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const SCAN_URL = pathToFileURL(path.join(ROOT, 'src', 'scan.mjs')).href;

function homeWith({ settings = null } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-codebuddy-'));
  const state = path.join(home, '.config', 'agent2mind');
  fs.mkdirSync(path.join(home, '.codebuddy'), { recursive: true });
  fs.mkdirSync(state, { recursive: true });
  const settingsFile = path.join(home, '.codebuddy', 'settings.json');
  if (settings != null) fs.writeFileSync(settingsFile, settings);
  return { home, state, settingsFile };
}

function scanned(home, state) {
  const code = `import { scanAgents } from ${JSON.stringify(SCAN_URL)};`
    + `const a = scanAgents().find((x) => x.id === 'codebuddy');`
    + `console.log(JSON.stringify(a));`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, HOME: home, AGENT2MIND_AGENT_HOME: home, AGENT2MIND_STATE: state }
  });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split('\n').pop());
}

test('readCodebuddySettings reads the model the CLI picker wrote', () => {
  const { settingsFile } = homeWith({ settings: '{"trustedDirectories":[],"model":"hy3","reasoningEffort":"high"}' });
  assert.deepEqual(readCodebuddySettings(settingsFile), { file: settingsFile, present: true, model: 'hy3' });
});

test('missing, model-less and corrupt settings report no model instead of throwing', () => {
  const { settingsFile, home } = homeWith({ settings: '{"trustedDirectories":[]}' });
  assert.deepEqual(readCodebuddySettings(settingsFile), { file: settingsFile, present: true, model: null });
  fs.writeFileSync(settingsFile, '{ not json');
  assert.deepEqual(readCodebuddySettings(settingsFile), { file: settingsFile, present: true, model: null });
  fs.writeFileSync(settingsFile, '{"model": 42}');
  assert.equal(readCodebuddySettings(settingsFile).model, null);
  const missing = readCodebuddySettings(path.join(home, 'nope.json'));
  assert.equal(missing.present, false);
  assert.equal(missing.model, null);
});

test('codebuddy is profile-managed: no model flag is passed', () => {
  assert.equal(byId('codebuddy').flag, '');
});

test('scan reports the settings model as current and as advertised evidence', () => {
  const { home, state, settingsFile } = homeWith({ settings: '{"model":"hy3"}' });
  const seen = scanned(home, state);
  assert.equal(seen.model.value, 'hy3');
  assert.equal(seen.model.source, '~/.codebuddy/settings.json');
  assert.ok(seen.advertised.includes('hy3'));
  assert.equal(seen.configFile, settingsFile);
});

test('without a settings model the lane still has no model (nothing is invented)', () => {
  const { home, state } = homeWith({ settings: '{}' });
  const seen = scanned(home, state);
  assert.equal(seen.model.value, null);
  assert.deepEqual(seen.advertised, []);
});

// Regression: a ready codebuddy with its model set in its own settings was reported as
// "assigned without a model", so the router skipped it.
test('capability matrix marks the settings model available for a ready codebuddy', () => {
  const { home, state } = homeWith({ settings: '{"model":"hy3"}' });
  const agent = { ...scanned(home, state), ready: true, dispatchable: true };
  const caps = buildCapabilities({
    scan: { agents: [agent], projects: [] },
    strategy: { agents: [{ id: 'codebuddy', enabled: true, model: '' }] },
    health: { agents: {} },
    openrouter: { models: [] },
    policy: { maxAgents: 3, coordinators: ['claude'], rules: { review: ['codebuddy'] } },
    generatedAt: '2026-01-01T00:00:00.000Z'
  });
  const cb = caps.agents.find((a) => a.id === 'codebuddy');
  assert.equal(cb.currentModel, 'hy3');
  const model = cb.models.find((m) => m.id === 'hy3');
  assert.ok(model, 'the settings model is listed');
  assert.equal(model.available, true);
  assert.equal(model.current, true);
});
