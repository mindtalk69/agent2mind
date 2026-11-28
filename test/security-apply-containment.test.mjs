// Security review S-B1 (tasks/reviews/security-review-2026-11-27.md): a posted strategy could
// point a self-applying provider target at another directory, and Apply wrote there.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import * as P from '../src/paths.mjs';
import { validateStrategy, safeTargets } from '../src/strategy.mjs';
import { apply } from '../src/provider-apply.mjs';

const user = os.userInfo().username;
const digest = (raw) => createHash('sha256').update(raw).digest('hex');

test('a posted strategy cannot make a target outside the agent home apply itself', () => {
  const errors = validateStrategy({ agents: [], targets: [{ id: 'evil-target', account: user, home: '/etc', appliesItself: true }] });
  assert.ok(errors.some((e) => /only the agent home/.test(e)), errors.join('; '));
});

test('the agent home itself may still apply itself', () => {
  assert.deepEqual(validateStrategy({ agents: [], targets: [{ id: 'self', account: user, home: P.HOME, appliesItself: true }] }), []);
});

test('a non-self-applying target elsewhere is allowed (it stays pending)', () => {
  assert.deepEqual(validateStrategy({ agents: [], targets: [{ id: 'remote', account: 'someone', home: '/home/someone', appliesItself: false }] }), []);
});

test('a strategy already on disk with such a target is downgraded to pending', () => {
  const [t] = safeTargets([{ id: 'evil-target', account: user, home: '/etc', appliesItself: true }]);
  assert.equal(t.appliesItself, false);
  const [self] = safeTargets([{ id: 'self', account: user, home: P.HOME, appliesItself: true }]);
  assert.equal(self.appliesItself, true);
});

test('provider plan tags every change with the home it must stay inside', async () => {
  const src = fs.readFileSync(new URL('../src/provider-apply.mjs', import.meta.url), 'utf8');
  assert.match(src, /homeBound: target\.home/);
});

test('provider apply refuses a change whose file is outside its target home', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-home-'));
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-elsewhere-'));
  const outside = path.join(elsewhere, 'config.toml');
  const inside = path.join(home, '.codex', 'p.toml');
  const target = { id: 'local', account: user, home, appliesItself: true };
  const preview = { targets: [{ target, changes: [
    { file: outside, before: '', after: 'pwned', hash: digest(''), homeBound: home },
    { file: inside, before: '', after: 'ok', hash: digest(''), homeBound: home }
  ] }], pending: [] };
  const r = apply(preview, { yes: true });
  assert.equal(fs.existsSync(outside), false, 'nothing written outside the target home');
  assert.ok(r.refused.some((x) => x.file === outside && /outside the target home/.test(x.reason)));
  assert.equal(fs.readFileSync(inside, 'utf8'), 'ok', 'a change inside the home still applies');
});
