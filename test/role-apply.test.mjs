import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  readClaudeModel, writeClaudeModel, writeClaudeRole, readHermesModel, writeHermesModel,
  readRole, applyRole, applyProjectOwner, projectOwnerDrift, clearProjectOwner, projectOwnerClearDrift
} from '../src/role-apply.mjs';

function fixture() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-apply-'));
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(home, '.hermes'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ model: 'sonnet', env: { KEEP: '1' } }, null, 2));
  fs.writeFileSync(path.join(home, '.hermes', 'config.yaml'), [
    'model:', '  # comment', '  default: "deepseek-chat"', '  provider: "deepseek"',
    'gateway:', '  port: 7317'
  ].join('\n') + '\n');
  return home;
}

test('orchestrator: read + write settings.json model, preserving other keys and backing up', () => {
  const home = fixture();
  const before = readClaudeModel(home);
  assert.equal(before.ok, true);
  assert.equal(before.model, 'sonnet');

  const w = writeClaudeModel('opus', { home });
  assert.equal(w.ok, true);
  assert.equal(w.before, 'sonnet');
  assert.equal(w.after, 'opus');

  const after = readClaudeModel(home);
  assert.equal(after.model, 'opus');
  const raw = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'));
  assert.deepEqual(raw.env, { KEEP: '1' }, 'unrelated keys preserved');

  const backups = fs.readdirSync(path.join(home, '.claude')).filter((n) => n.includes('.bak'));
  assert.equal(backups.length, 1, 'one backup created');
});

test('hermes: read + write model block, preserving other top-level keys', () => {
  const home = fixture();
  const before = readHermesModel(home);
  assert.equal(before.model, 'deepseek-chat');
  assert.equal(before.provider, 'deepseek');

  const w = writeHermesModel({ provider: 'anthropic', model: 'claude-sonnet-4-6' }, { home });
  assert.equal(w.ok, true);
  assert.equal(w.changed, 2);

  const after = readHermesModel(home);
  assert.equal(after.model, 'claude-sonnet-4-6');
  assert.equal(after.provider, 'anthropic');
  const raw = fs.readFileSync(path.join(home, '.hermes', 'config.yaml'), 'utf8');
  assert.ok(raw.includes('gateway:'), 'unrelated top-level block preserved');
  assert.ok(raw.includes('  # comment'), 'comment preserved');
});

test('dispatcher routes file-backed roles and refuses runtime-only roles', () => {
  const home = fixture();
  assert.equal(readRole('orchestrator', { home }).model, 'sonnet');
  assert.equal(readRole('hermes', { home }).provider, 'deepseek');
  const r = readRole('jev-decision', { home });
  assert.equal(r.ok, false);
  assert.match(r.error, /no file target/);
  const a = applyRole('reviewer', { provider: 'kimi', model: 'k3.1-pro' }, { home });
  assert.equal(a.ok, false);
});

test('orchestrator: effortLevel and fallbackModel written, kept or removed exactly as specified (R2a)', () => {
  const home = fixture();
  const file = path.join(home, '.claude', 'settings.json');
  const raw = () => JSON.parse(fs.readFileSync(file, 'utf8'));

  const w = applyRole('orchestrator', { model: 'claude-opus-5-5', reasoningEffort: 'high',
    fallback: [{ provider: 'anthropic', model: 'claude-sonnet-5-5' }, { provider: 'anthropic', model: 'claude-haiku-5-5' }] }, { home });
  assert.equal(w.ok, true, w.error);
  assert.deepEqual([raw().model, raw().effortLevel, raw().fallbackModel], ['claude-opus-5-5', 'high', ['claude-sonnet-5-5', 'claude-haiku-5-5']]);
  assert.deepEqual(raw().env, { KEEP: '1' }, 'unrelated keys preserved');
  const r = readClaudeModel(home);
  assert.deepEqual([r.effort, r.fallback], ['high', ['claude-sonnet-5-5', 'claude-haiku-5-5']]);

  // Unset effort leaves effortLevel (Claude Code /effort also writes it); empty fallback removes fallbackModel.
  applyRole('orchestrator', { model: 'claude-opus-5-5', reasoningEffort: null, fallback: [] }, { home });
  assert.equal(raw().effortLevel, 'high');
  assert.equal('fallbackModel' in raw(), false);
  // Undefined fallback keeps whatever is there.
  writeClaudeRole({ fallback: ['claude-sonnet-5-5'] }, { home });
  writeClaudeRole({ model: 'claude-opus-5-5' }, { home });
  assert.deepEqual(raw().fallbackModel, ['claude-sonnet-5-5']);

  const backups = fs.readdirSync(path.join(home, '.claude')).filter((n) => n.includes('.bak'));
  // backupFile stamps to the millisecond, so writes in the same ms share one name (follow-up);
  // what matters here is that a backup exists and is owner-only.
  assert.ok(backups.length >= 1, 'backed up');
  for (const b of backups) assert.equal(fs.statSync(path.join(home, '.claude', b)).mode & 0o777, 0o600);
});

test('orchestrator: a non-Anthropic fallback is refused and nothing is written (R2a)', () => {
  const home = fixture();
  const file = path.join(home, '.claude', 'settings.json');
  const before = fs.readFileSync(file, 'utf8');
  const w = applyRole('orchestrator', { model: 'claude-opus-5-5', fallback: [{ provider: 'azure-openai', model: 'gpt-6.1-sol' }] }, { home });
  assert.equal(w.ok, false);
  assert.match(w.error, /Anthropic models only/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('writeClaudeRole writes an explicit settings path and backs up its previous bytes', (t) => {
  const home = fixture();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, 'project-settings.json');
  const before = '{"permissions":{"allow":["Read"]}}';
  fs.writeFileSync(file, before);

  const result = writeClaudeRole({ model: 'opus' }, { home, file });
  assert.equal(result.ok, true);
  assert.equal(result.path, file);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { permissions: { allow: ['Read'] }, model: 'opus' });
  const name = fs.readdirSync(home).find((entry) => entry.startsWith('project-settings.json.agent2mind.bak.'));
  assert.ok(name);
  const backup = path.join(home, name);
  assert.equal(fs.readFileSync(backup, 'utf8'), before);
  assert.equal(fs.statSync(backup).mode & 0o777, 0o600);
});

test('applyProjectOwner writes Claude settings locally and skips launch-flag agents', (t) => {
  const home = fixture();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => home);
  const globalFile = path.join(home, '.claude', 'settings.json');
  const globalBefore = fs.readFileSync(globalFile, 'utf8');
  const dir = path.join(home, 'project');

  for (const agent of ['codex', 'agy']) {
    assert.deepEqual(applyProjectOwner(dir, { agent, model: 'fixture-model' }), { ok: true, skipped: 'launch-flag', agent });
  }
  assert.equal(fs.existsSync(dir), false);

  const result = applyProjectOwner(dir, { agent: 'claude', model: 'opus', reasoningEffort: 'high', fallback: ['sonnet'] });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8')), {
    model: 'opus', effortLevel: 'high', fallbackModel: ['sonnet']
  });
  assert.equal(fs.readFileSync(globalFile, 'utf8'), globalBefore);
  assert.deepEqual(fs.readdirSync(path.dirname(globalFile)), ['settings.json']);

  const blocked = applyProjectOwner(globalFile, { agent: 'claude', model: 'opus' });
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /ENOTDIR/);

  const linked = path.join(home, 'linked-project');
  fs.mkdirSync(linked);
  fs.symlinkSync(path.dirname(globalFile), path.join(linked, '.claude'), 'dir');
  const unsafe = applyProjectOwner(linked, { agent: 'claude', model: 'opus' });
  assert.equal(unsafe.ok, false);
  assert.match(unsafe.error, /symlink/);
  assert.equal(fs.readFileSync(globalFile, 'utf8'), globalBefore);
});

test('projectOwnerDrift detects missing and invalid settings without writing', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-owner-drift-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const profile = { agent: 'claude', model: 'opus' };
  const file = path.join(dir, '.claude', 'settings.json');

  assert.equal(projectOwnerDrift(dir, profile), true);
  assert.equal(fs.existsSync(path.dirname(file)), false);
  fs.mkdirSync(path.dirname(file));
  for (const invalid of ['{', '']) {
    fs.writeFileSync(file, invalid);
    assert.equal(projectOwnerDrift(dir, profile), true);
    const result = applyProjectOwner(dir, profile);
    assert.equal(result.ok, false);
    assert.match(result.error, /not valid JSON/);
    assert.equal(fs.readFileSync(file, 'utf8'), invalid);
  }
});

test('clearing a Claude owner preserves hand-edited settings and ignores missing files', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-owner-clear-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const profile = { agent: 'claude', model: 'opus', reasoningEffort: 'high',
    fallback: ['sonnet', { model: 'haiku' }] };
  const settingsDir = path.join(dir, '.claude');
  const file = path.join(settingsDir, 'settings.json');

  assert.equal(projectOwnerClearDrift(dir, profile), false);
  assert.deepEqual(clearProjectOwner(dir, profile).removed, []);
  assert.equal(fs.existsSync(settingsDir), false);

  fs.mkdirSync(settingsDir);
  fs.writeFileSync(file, '{"model":"custom","effortLevel":"high","fallbackModel":["haiku","sonnet"],"env":{"KEEP":"1"}}');
  assert.equal(projectOwnerClearDrift(dir, profile), true);
  const result = clearProjectOwner(dir, profile, { backup: false });
  assert.equal(result.ok, true);
  assert.deepEqual(result.removed, ['effortLevel']);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
    model: 'custom', fallbackModel: ['haiku', 'sonnet'], env: { KEEP: '1' }
  });
  assert.equal(projectOwnerClearDrift(dir, profile), false);
  assert.deepEqual(fs.readdirSync(settingsDir), ['settings.json']);
});

test('clearing a Claude owner refuses symlinks and non-regular settings files', (t) => {
  const dir = fixture();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const profile = { agent: 'claude', model: 'sonnet' };
  const settings = path.join(dir, '.claude', 'settings.json');
  const before = fs.readFileSync(settings, 'utf8');
  const project = path.join(dir, 'project');
  const settingsDir = path.join(project, '.claude');
  fs.mkdirSync(project);
  fs.symlinkSync(path.dirname(settings), settingsDir, 'dir');
  const file = path.join(settingsDir, 'settings.json');

  for (const target of ['directory symlink', 'file symlink', 'directory as file']) {
    assert.equal(projectOwnerClearDrift(project, profile), false, target);
    const result = clearProjectOwner(project, profile);
    assert.equal(result.ok, false, target);
    assert.deepEqual(result.removed, []);
    assert.equal(fs.readFileSync(settings, 'utf8'), before);
    if (target === 'directory symlink') {
      fs.unlinkSync(settingsDir);
      fs.mkdirSync(settingsDir);
      fs.symlinkSync(settings, file);
    } else if (target === 'file symlink') {
      fs.unlinkSync(file);
      fs.mkdirSync(file);
    }
  }
});

test('clearing a Claude owner preserves a settings edit made during the backup', (t) => {
  const dir = fixture();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, '.claude', 'settings.json');
  const edited = '{"model":"custom","env":{"KEEP":"2"}}\n';
  const copyFile = fs.copyFileSync;
  t.mock.method(fs, 'copyFileSync', (source, ...args) => {
    copyFile(source, ...args);
    if (source === file) fs.writeFileSync(file, edited);
  });

  const result = clearProjectOwner(dir, { agent: 'claude', model: 'sonnet' });
  assert.equal(result.ok, false);
  assert.deepEqual(result.removed, []);
  assert.equal(fs.readFileSync(file, 'utf8'), edited);
});

// A config shaped like the live ~/.hermes/config.yaml: banners, an agent block with
// reasoning_effort, sections after it.
function hermesHome(extra = []) {
  const home = fixture();
  fs.writeFileSync(path.join(home, '.hermes', 'config.yaml'), [
    'model:', '  default: "deepseek-flash"', '  provider: "deepseek"',
    '# ====', '# Agent Behavior', '# ====',
    'agent:', '  max_turns: 500', '  # reasoning_effort: "" (comment, untouched)', '  reasoning_effort: "medium"', '',
    ...extra,
    '# ====', '# Gateway', '# ====', 'gateway:', '  port: 7317'
  ].join('\n') + '\n');
  return home;
}
const hermesRaw = (home) => fs.readFileSync(path.join(home, '.hermes', 'config.yaml'), 'utf8');
const OPERATOR = {
  provider: 'openrouter', model: 'google/gemini-3.1-flash-lite', reasoningEffort: null,
  fallback: [{ provider: 'openrouter', model: 'google/gemini-2.5-flash' }, { provider: 'deepseek', model: 'deepseek-v4-pro' }, { provider: 'openrouter', model: 'z-ai/glm-5.1' }]
};

test('hermes: operator setup writes model + fallback_providers, keeps effort and every other line (R2b)', () => {
  const home = hermesHome();
  const before = hermesRaw(home);
  const w = applyRole('hermes', OPERATOR, { home });
  assert.equal(w.ok, true, w.error);
  const r = readHermesModel(home);
  assert.deepEqual([r.provider, r.model, r.effort], ['openrouter', 'google/gemini-3.1-flash-lite', 'medium'], 'unset effort leaves medium');
  assert.deepEqual(r.fallback, OPERATOR.fallback);
  const after = hermesRaw(home);
  // Only the two model lines changed; the list is appended; banners, comments and sections intact.
  const removed = before.split('\n').filter((l) => !after.split('\n').includes(l));
  assert.deepEqual(removed, ['  default: "deepseek-flash"', '  provider: "deepseek"']);
  assert.match(after, /# Gateway\n# ====\ngateway:\n  port: 7317\nfallback_providers:\n  - provider: "openrouter"\n    model: "google\/gemini-2.5-flash"\n/);
  assert.ok(!/api_key|base_url/.test(after), 'no key or base_url written');
});

test('hermes: effort replaces only the live reasoning_effort line; replace and remove fallback keep banners (R2b)', () => {
  const home = hermesHome(['fallback_providers:', '  - provider: "deepseek"', '    model: "deepseek-chat"', '']);
  applyRole('hermes', { provider: 'deepseek', model: 'deepseek-v4-pro', reasoningEffort: 'max', fallback: [{ provider: 'deepseek', model: 'deepseek-flash' }] }, { home });
  let raw = hermesRaw(home);
  assert.match(raw, /\n  reasoning_effort: "max"\n/);
  assert.match(raw, /# reasoning_effort: "" \(comment, untouched\)/);
  assert.deepEqual(readHermesModel(home).fallback, [{ provider: 'deepseek', model: 'deepseek-flash' }]);
  assert.equal((raw.match(/^fallback_providers:/gm) || []).length, 1, 'one list, old one replaced');
  assert.match(raw, /# ====\n# Gateway\n# ====\ngateway:/, 'banners after the replaced block survive');
  applyRole('hermes', { provider: 'deepseek', model: 'deepseek-v4-pro', fallback: [] }, { home });
  raw = hermesRaw(home);
  assert.equal(/fallback_providers/.test(raw), false, 'empty list removes it');
  assert.match(raw, /# ====\n# Gateway\n# ====\ngateway:/);
  // Undefined fallback keeps the list.
  applyRole('hermes', { provider: 'deepseek', model: 'deepseek-v4-pro', fallback: [{ provider: 'openrouter', model: 'z-ai/glm-5.1' }] }, { home });
  writeHermesModel({ provider: 'deepseek', model: 'deepseek-v4-pro' }, { home });
  assert.deepEqual(readHermesModel(home).fallback, [{ provider: 'openrouter', model: 'z-ai/glm-5.1' }]);
});

test('hermes: refuses unsafe values, unverified fallback providers and the dict effort form; writes nothing (R2b)', () => {
  const home = hermesHome();
  const before = hermesRaw(home);
  const cases = [
    [{ provider: 'deepseek', model: 'x"\nevil: 1' }, /refusing to write/],
    [{ provider: 'deepseek', model: 'deepseek-flash', reasoningEffort: 'high # x' }, /refusing to write/],
    [{ provider: 'deepseek', model: 'deepseek-flash', fallback: [{ provider: 'azure-openai', model: 'gpt-6.1-sol' }] }, /not verified: azure-openai/]
  ];
  for (const [cfg, expected] of cases) {
    const w = applyRole('hermes', cfg, { home });
    assert.equal(w.ok, false);
    assert.match(w.error, expected);
  }
  assert.equal(hermesRaw(home), before);
  const dict = hermesHome();
  fs.writeFileSync(path.join(dict, '.hermes', 'config.yaml'), hermesRaw(dict).replace('  reasoning_effort: "medium"', '  reasoning_effort:\n    enabled: true\n    effort: thinking'));
  const d = applyRole('hermes', { provider: 'deepseek', model: 'deepseek-flash', reasoningEffort: 'high' }, { home: dict });
  assert.equal(d.ok, false);
  assert.match(d.error, /dict form/);
  assert.ok(hermesRaw(dict).includes('effort: thinking'));
});

test('hermes: a blank line or comment inside an old fallback_providers list does not orphan entries (RV B1)', () => {
  const home = hermesHome(['fallback_providers:', '  - provider: "deepseek"', '    model: "deepseek-chat"', '',
    '# second entry', '  - provider: "openrouter"', '    model: "z-ai/glm-5.1"', '']);
  const w = applyRole('hermes', { provider: 'deepseek', model: 'deepseek-v4-pro', fallback: [{ provider: 'deepseek', model: 'deepseek-flash' }] }, { home });
  assert.equal(w.ok, true, w.error);
  const raw = hermesRaw(home);
  assert.equal((raw.match(/^fallback_providers:/gm) || []).length, 1);
  assert.equal(/deepseek-chat|second entry|z-ai\/glm-5\.1/.test(raw), false, 'no line of the old list survives');
  assert.match(raw, /\n\n# ====\n# Gateway\n# ====\ngateway:/, 'blank line and banner before the next key survive');
  assert.deepEqual(readHermesModel(home).fallback, [{ provider: 'deepseek', model: 'deepseek-flash' }]);
  // Removing the list at the end of the file keeps the held trailing lines too.
  const tail = hermesHome();
  fs.appendFileSync(path.join(tail, '.hermes', 'config.yaml'), 'fallback_providers:\n  - provider: "deepseek"\n\n    model: "deepseek-chat"\n# end\n');
  applyRole('hermes', { provider: 'deepseek', model: 'deepseek-v4-pro', fallback: [] }, { home: tail });
  assert.match(hermesRaw(tail), /port: 7317\n# end\n$/);
});

test('hermes: a fallback entry without a model is refused, nothing written (RV S2)', () => {
  const home = hermesHome();
  const before = hermesRaw(home);
  for (const fallback of [[null], [{ provider: 'deepseek' }]]) {
    const w = writeHermesModel({ provider: 'deepseek', model: 'deepseek-v4-pro', fallback }, { home });
    assert.equal(w.ok, false);
    assert.match(w.error, /needs a model/);
  }
  assert.equal(hermesRaw(home), before);
});

test('hermes: quoted and digit-initial top-level keys end the replaced block (RV1 r2 S3)', () => {
  for (const key of ['"gateway":', "'gw':", '2fa:']) {
    for (const fallback of [[{ provider: 'deepseek', model: 'deepseek-flash' }], []]) {
      const home = hermesHome(['fallback_providers:', '  - provider: "deepseek"', '    model: "deepseek-chat"', key, '  port: 9']);
      assert.equal(applyRole('hermes', { provider: 'deepseek', model: 'deepseek-v4-pro', fallback }, { home }).ok, true);
      const raw = hermesRaw(home);
      assert.ok(raw.includes(`\n${key}\n  port: 9\n`), `${key} and its child kept (fallback ${fallback.length})`);
      assert.equal(raw.includes('deepseek-chat'), false);
    }
  }
});
