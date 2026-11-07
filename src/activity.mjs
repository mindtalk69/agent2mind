import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseRoutingLog } from './health.mjs';
import { inspectTooling } from './tooling.mjs';

const runGit = (dir, args) => {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 5000 });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
};

// Same coral/amber reading as the dashboard's resultTone: a failed result is
// actionable failure; a returned result is a review outcome, not a winner.
const FAILED_RESULT = /fail|error|blocked|reject|drop/i;
const RETURNED_RESULT = /escalat|sent back|waiting|hold/i;

// Per-agent history over every routing row, not just the 8-row preview. The
// aggregate is what supports "redesign or remove this agent here"; one live
// failed task is only an event.
function agentHistory(rows) {
  const out = {};
  for (const r of rows) {
    const id = r.agent || 'unknown';
    const s = out[id] || (out[id] = {
      agent: id, dispatches: 0, failed: 0, returned: 0,
      classes: {}, lastDate: null, lastResult: '', lastNote: ''
    });
    s.dispatches += 1;
    const result = String(r.result || '');
    if (FAILED_RESULT.test(result)) s.failed += 1;
    else if (RETURNED_RESULT.test(result)) s.returned += 1;
    for (const c of r.classes || []) s.classes[c] = (s.classes[c] || 0) + 1;
    if (!s.lastDate || String(r.date) >= String(s.lastDate)) {
      s.lastDate = r.date;
      s.lastResult = result;
      s.lastNote = r.note || '';
    }
  }
  return out;
}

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
    agents: agentHistory(rows),
    tooling: inspectTooling(project.dir)
  };
}
