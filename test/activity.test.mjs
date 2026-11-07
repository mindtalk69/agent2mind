import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { projectActivity } from '../src/activity.mjs';

const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe' });

test('projectActivity reads git state and recent routing rows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-activity-'));
  try {
    git(dir, 'init');
    git(dir, 'config', 'user.email', 'test@example.com');
    git(dir, 'config', 'user.name', 'test');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
    git(dir, 'add', 'a.txt');
    git(dir, 'commit', '-m', 'first');
    fs.mkdirSync(path.join(dir, 'tasks'));
    fs.writeFileSync(path.join(dir, 'tasks', 'ROUTING-LOG.md'),
      '2026-10-24 | pi | ui | c.js | sent back | outside the scope\n'
      + '2026-10-26 | codex | core | a.txt | merged | done\n'
      + '2026-10-25 | muse | docs | b.md | dropped | timeout\n');
    git(dir, 'add', 'tasks/ROUTING-LOG.md');
    git(dir, 'commit', '-m', 'routing log');

    const a = projectActivity({ name: 'demo', dir, failures: { timeout: 1 } });
    assert.equal(a.project, 'demo');
    assert.equal(a.totalDispatches, 3);
    assert.equal(a.dispatches[0].agent, 'muse');
    assert.equal(a.dispatches[1].agent, 'codex');
    assert.equal(a.failures.timeout, 1);
    assert.equal(a.agents.codex.dispatches, 1);
    assert.equal(a.agents.codex.failed, 0);
    assert.equal(a.agents.muse.dispatches, 1);
    assert.equal(a.agents.muse.failed, 1);
    assert.equal(a.agents.muse.classes.timeout, 1);
    assert.equal(a.agents.muse.lastResult, 'dropped');
    assert.equal(a.agents.pi.returned, 1);
    assert.equal(a.agents.pi.failed, 0);
    assert.equal(a.agents.pi.classes.scope, 1);
    assert.equal(a.git.dirty, 0);
    assert.ok(a.git.head);
    assert.ok(a.git.branch);

    fs.writeFileSync(path.join(dir, 'new.txt'), 'two\n');
    const b = projectActivity({ name: 'demo', dir });
    assert.equal(b.git.dirty, 1);
    assert.equal(b.git.untracked, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
