// Version and build identity of the running dashboard.
//
// The build is captured once, when the server starts: that is the code that is
// actually running. Each read also looks at the checkout's HEAD now, so the
// dashboard can say "restart to load <sha>" when the checkout moved on.
//
// The systemd service runs as orca inside mlk's checkout, where plain git
// refuses with "dubious ownership"; `-c safe.directory=<root>` scopes the trust
// to this one repository instead of a global config change.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as P from './paths.mjs';

export function gitFacts(root = P.ROOT, spawnImpl = spawnSync) {
  const git = (...args) => {
    const r = spawnImpl('git', ['-c', `safe.directory=${root}`, '-C', root, ...args], { encoding: 'utf8', timeout: 4000 });
    return r && r.status === 0 ? String(r.stdout || '').trim() : null;
  };
  const commit = git('rev-parse', '--short=7', 'HEAD');
  if (!commit) return null;
  return {
    commit,
    branch: git('branch', '--show-current') || null,
    committedAt: git('log', '-1', '--format=%cI') || null,
    // Tracked changes only: untracked notes do not make the running code differ.
    dirty: (git('status', '--porcelain', '--untracked-files=no') || '') !== ''
  };
}

function packageVersion(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version || null; }
  catch { return null; }
}

export function createBuildInfo({ root = P.ROOT, spawnImpl = spawnSync, now = () => Date.now(), env = process.env } = {}) {
  const startedAt = new Date(now()).toISOString();
  const version = packageVersion(root);
  // A2M_BUILD lets a packaged install (no .git) name its build.
  const started = gitFacts(root, spawnImpl) || (env.A2M_BUILD ? { commit: String(env.A2M_BUILD).slice(0, 40), branch: null, committedAt: null, dirty: false } : null);

  return function read() {
    const head = started && !env.A2M_BUILD ? gitFacts(root, spawnImpl) : null;
    const pendingCommit = head && head.commit !== started.commit ? head.commit : null;
    return {
      version,
      commit: started ? started.commit : null,
      branch: started ? started.branch : null,
      committedAt: started ? started.committedAt : null,
      dirty: started ? started.dirty : false,
      startedAt,
      node: process.version,
      // The checkout now holds a different commit than the one running.
      restartNeeded: !!pendingCommit,
      pendingCommit
    };
  };
}

// One line for the footer and the CLI: "v0.1.0 · 6e7d19b (main) · …".
export function buildLabel(b) {
  const parts = [b.version ? 'v' + b.version : 'version unknown'];
  if (b.commit) parts.push(b.commit + (b.dirty ? '+dirty' : '') + (b.branch ? ` (${b.branch})` : ''));
  else parts.push('build unknown');
  if (b.restartNeeded) parts.push(`restart to load ${b.pendingCommit}`);
  return parts.join(' · ');
}
