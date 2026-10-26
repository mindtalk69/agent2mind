import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseRoutingLog } from './health.mjs';
import { inspectTooling } from './tooling.mjs';

const runGit = (dir, args) => {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 5000 });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
};

// Near-live project snapshot for the map modal: recent routing-log rows, git
// state and tooling. No agent processes are inspected here; this is the
// cheap file/git layer that can be polled while the diagram is open.
export function projectActivity(project, { limit = 8 } = {}) {
  let rows = [];
  try {
    rows = parseRoutingLog(fs.readFileSync(path.join(project.dir, 'tasks', 'ROUTING-LOG.md'), 'utf8'));
  } catch {}

  const branch = runGit(project.dir, ['branch', '--show-current']);
  const status = runGit(project.dir, ['status', '--porcelain']);
  const head = runGit(project.dir, ['log', '-1', '--format=%h%x09%cI%x09%s']);
  const lines = status.out ? status.out.split('\n').filter(Boolean) : [];
  const [hash, committedAt, subject] = head.out ? head.out.split('\t') : [];
  const error = [branch, status, head].find((x) => !x.ok);

  return {
    project: project.name,
    generatedAt: new Date().toISOString(),
    git: {
      branch: branch.out || '(detached)',
      head: hash || null,
      committedAt: committedAt || null,
      subject: subject || null,
      dirty: lines.length,
      untracked: lines.filter((l) => l.startsWith('??')).length,
      error: error ? error.err || 'git failed' : null
    },
    dispatches: rows.slice(-limit).reverse(),
    totalDispatches: rows.length,
    failures: project.failures || {},
    tooling: inspectTooling(project.dir)
  };
}
