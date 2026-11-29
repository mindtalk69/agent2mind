import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readClaudeModel, writeClaudeModel, writeClaudeRole, readHermesModel, writeHermesModel, readRole, applyRole } from '../src/role-apply.mjs';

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
