import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isWorktreeCheckout } from '../src/scan.mjs';

test('a linked git worktree is not listed as a project; a submodule-style or normal repo is', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-'));
  const wt = path.join(d, 'wt'); fs.mkdirSync(wt);
  fs.writeFileSync(path.join(wt, '.git'), 'gitdir: /home/x/projects/agent2mind/.git/worktrees/agent2mind-compact-character\n');
  const repo = path.join(d, 'repo'); fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  const sub = path.join(d, 'sub'); fs.mkdirSync(sub); fs.writeFileSync(path.join(sub, '.git'), 'gitdir: ../.git/modules/sub\n');
  assert.equal(isWorktreeCheckout(wt), true);
  assert.equal(isWorktreeCheckout(repo), false);
  assert.equal(isWorktreeCheckout(sub), false);
  assert.equal(isWorktreeCheckout(path.join(d, 'missing')), false);
});
