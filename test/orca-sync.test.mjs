import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planOrcaSync, applyOrcaSync } from '../src/orca-sync.mjs';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-sync-'));
  const home = path.join(dir, 'home');
  const root = path.join(dir, 'root');
  const extra = path.join(dir, 'extra');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(extra, { recursive: true });
  return { dir, home, root, extra };
}
const scan = (bin, ready = false) => ({ agents: [{ id: 'novel', bin, ready }] });
const strategy = { agents: [{ id: 'novel', enabled: true }] };

test('plan proposes a symlink into the service bin dir, and apply creates it', () => {
  const { dir, home, root, extra } = fixture();
  const source = path.join(extra, 'novel');
  fs.writeFileSync(source, '#!/bin/sh\necho novel\n');
  fs.chmodSync(source, 0o755);

  const plan = planOrcaSync(scan('novel'), strategy, { home, root, extraDirs: [extra] });
  assert.equal(plan.actions.length, 1);
  assert.equal(plan.actions[0].action, 'symlink');
  assert.equal(plan.actions[0].source, source);
  assert.equal(plan.targetDir, path.join(home, '.local', 'bin'));
  assert.equal(fs.existsSync(plan.actions[0].target), false, 'preview must not write');

  const applied = applyOrcaSync(plan);
  assert.equal(applied[0].applied, true);
  assert.equal(fs.readlinkSync(path.join(home, '.local', 'bin', 'novel')), source);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a missing binary is reported, not invented', () => {
  const { dir, home, root } = fixture();
  const plan = planOrcaSync(scan('nope'), strategy, { home, root, extraDirs: [path.join(dir, 'empty')] });
  assert.equal(plan.actions[0].action, 'missing');
  assert.equal(applyOrcaSync(plan).length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an existing target is a conflict, not overwritten', () => {
  const { dir, home, root, extra } = fixture();
  const source = path.join(extra, 'novel');
  fs.writeFileSync(source, '#!/bin/sh\n');
  fs.chmodSync(source, 0o755);
  const targetDir = path.join(home, '.local', 'bin');
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, 'novel'), 'hand-written\n');

  const plan = planOrcaSync(scan('novel'), strategy, { home, root, extraDirs: [extra] });
  assert.equal(plan.actions[0].action, 'error');
  assert.match(plan.actions[0].reason, /target exists/);
  assert.equal(fs.readFileSync(path.join(targetDir, 'novel'), 'utf8'), 'hand-written\n');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an already-ready agent is not touched', () => {
  const { dir, home, root } = fixture();
  const plan = planOrcaSync(scan('novel', true), strategy, { home, root });
  assert.deepEqual(plan.actions, []);
  fs.rmSync(dir, { recursive: true, force: true });
});
