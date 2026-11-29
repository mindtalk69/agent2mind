import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { readCodebuddySettings, parseModelListing } from '../src/scan.mjs';
import { buildCapabilities } from '../src/capabilities.mjs';
import { byId, DEFAULT_AGENTS } from '../src/agents.mjs';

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

// T33: codebuddy 2.187.0 takes --model <id> and lists its ids in --help ("Currently supported: (...)");
// the settings file still holds the default. env.sh keeps --dangerously-skip-permissions next to it.
test('codebuddy takes --model and reads its model list from --help', () => {
  // Both the shipped default and the tracked roster (data/agents.json, which byId reads) carry it.
  for (const def of [DEFAULT_AGENTS.find((a) => a.id === 'codebuddy'), byId('codebuddy')]) {
    assert.equal(def.flag, '--model');
    assert.deepEqual(def.modelsCmd, ['--help']);
    assert.equal(def.modelsParse, 'supported-list');
  }
  const help = '  --model <model>   Model for the current session. Please provide the model ID. Currently supported: (default-model, hy4-preview, hy3, gpt-6.1-sol, bad id!)\n  --fallback-model <model>  ...';
  assert.deepEqual(parseModelListing(help, 'supported-list'), ['default-model', 'hy4-preview', 'hy3', 'gpt-6.1-sol']);
  assert.deepEqual(parseModelListing('no list here', 'supported-list'), []);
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
  assert.equal(seen.model.value, null, 'no current model is invented');
  // advertised comes only from the CLI's own --help listing (empty when codebuddy is not installed here).
  assert.ok(seen.advertised.every((id) => /^[A-Za-z0-9][\w.:@/-]*$/.test(id)), seen.advertised.join(' '));
  // Help headings must never leak in as model ids (review: line parsing would match them).
  for (const heading of ['Arguments:', 'Options:', 'Commands:', 'Usage:']) assert.ok(!seen.advertised.includes(heading), heading);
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

// Found live 2026-11-29: a line-parsed --help listing cached the headings for 6 h ("Arguments:", "Options:", ...)
// and agent-project refused codebuddy's real model. Headings are never ids, and a cache from another parse mode
// is ignored.
test('help headings are never model ids, and a cache from another parse mode is re-listed', async () => {
  const { parseModelLine, cliModels } = await import('../src/scan.mjs');
  assert.deepEqual(parseModelLine('Options:'), []);
  assert.deepEqual(parseModelLine('hy3'), ['hy3']);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-climodels-'));
  const file = path.join(dir, 'cli-models.json');
  const now = Date.parse('2026-11-29T12:40:00Z');
  fs.writeFileSync(file, JSON.stringify({ codebuddy: { at: '2026-11-29T12:34:34.567Z', models: ['Arguments:', 'Options:', 'Commands:'] } }));
  const def = { id: 'codebuddy', bin: 'codebuddy', modelsCmd: ['--help'], modelsParse: 'supported-list' };
  const help = '--model <model>  Currently supported: (hy4-preview, hy3)';
  assert.deepEqual(cliModels(def, { file, now, run: () => help }), ['hy4-preview', 'hy3']);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).codebuddy.parse, 'supported-list');
  // A failed listing never falls back to the other mode's stale list.
  fs.writeFileSync(file, JSON.stringify({ codebuddy: { at: '2026-11-29T12:34:34.567Z', models: ['Options:'] } }));
  assert.deepEqual(cliModels(def, { file, now, run: () => { throw new Error('boom'); } }), []);
  fs.rmSync(dir, { recursive: true, force: true });
});
