import fs from 'node:fs';
import path from 'node:path';

// Project sweep scheduling is generated, not hard-coded to one project.
//
// A project opts in with a readable brief. The project-local brief is preferred
// (`docs/agents/SWEEP.md`) because it is versioned with the project and is
// readable by whichever account hosts the gateway. The older external layout
// (`/srv/orca/briefs/<project>/sweep.md`) remains supported as a fallback.
// This module only plans commands; it never creates a cron job itself.

export const DEFAULT_SWEEP_INTERVAL = '20m';
export const DEFAULT_SWEEP_BRIEF = path.join('docs', 'agents', 'SWEEP.md');
export const DEFAULT_SWEEP_BRIEF_ROOT = process.env.A2M_SWEEP_BRIEF_ROOT || '/srv/orca/briefs';

const safeName = (value) => String(value || '')
  .toLowerCase()
  .replace(/[^a-z0-9._-]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 80);

export const shellQuote = (value) => {
  const text = String(value == null ? '' : value);
  return /^[A-Za-z0-9_./:=@%+,-]+$/.test(text) ? text : `'${text.replace(/'/g, "'\\''")}'`;
};

export function sweepPrompt(brief) {
  return `Read ${brief} and carry out one sweep exactly as it says. Keep it short. ` +
    'Record only real coordination events with coordination_record; never claim a handoff, check or result that did not happen.';
}

export function sweepBriefCandidates(project, {
  brief = DEFAULT_SWEEP_BRIEF,
  briefRoot = DEFAULT_SWEEP_BRIEF_ROOT
} = {}) {
  if (!project || !project.dir || !project.name) return [];
  const candidates = [path.resolve(project.dir, brief)];
  if (briefRoot) candidates.push(path.resolve(briefRoot, project.name, 'sweep.md'));
  return [...new Set(candidates)];
}

const readable = (file) => { try { fs.accessSync(file, fs.constants.R_OK); return fs.statSync(file).isFile(); } catch { return false; } };

export function planSweeps(projects, {
  interval = DEFAULT_SWEEP_INTERVAL,
  brief = DEFAULT_SWEEP_BRIEF,
  briefRoot = DEFAULT_SWEEP_BRIEF_ROOT,
  nameSuffix = '-sweep'
} = {}) {
  const rows = [];
  for (const project of Array.isArray(projects) ? projects : []) {
    if (!project || !project.name || !project.dir) continue;
    const candidates = sweepBriefCandidates(project, { brief, briefRoot });
    const found = candidates.find(readable) || null;
    const cronName = `${safeName(project.name)}${nameSuffix}`;
    const prompt = found ? sweepPrompt(found) : null;
    const args = found
      ? ['cron', 'create', '--name', cronName, '--workdir', path.resolve(project.dir), '--deliver', 'local', interval, prompt]
      : null;
    rows.push({
      project: project.name,
      workdir: path.resolve(project.dir),
      brief: found,
      candidates,
      cronName,
      interval,
      status: found ? 'ready' : 'missing-brief',
      reason: found ? null : 'no readable sweep brief; add docs/agents/SWEEP.md (preferred) or the configured external brief',
      args,
      command: args ? ['hermes', ...args].map(shellQuote).join(' ') : null,
      stop: `hermes cron pause ${shellQuote(cronName)}`
    });
  }
  return {
    generatedAt: new Date().toISOString(),
    interval,
    brief: brief,
    briefRoot: briefRoot || null,
    ready: rows.filter((row) => row.status === 'ready').length,
    missing: rows.filter((row) => row.status === 'missing-brief').length,
    projects: rows
  };
}

export function sweepShellScript(plan, { header = true } = {}) {
  const lines = [];
  if (header) lines.push('#!/bin/sh', 'set -eu', `# generated ${plan.generatedAt} · interval ${plan.interval}`, '');
  for (const row of plan.projects || []) {
    if (row.status !== 'ready') {
      lines.push(`# skipped ${row.project}: ${row.reason}`);
      continue;
    }
    lines.push(`# ${row.project} · ${row.brief}`);
    lines.push(row.command);
    lines.push('');
  }
  return lines.join('\n').replace(/\n+$/, '\n');
}

export function sweepSummary(plan) {
  const rows = (plan && plan.projects) || [];
  return {
    interval: plan && plan.interval,
    ready: rows.filter((row) => row.status === 'ready').map((row) => row.project),
    missing: rows.filter((row) => row.status !== 'ready').map((row) => ({ project: row.project, reason: row.reason })),
    jobs: rows.filter((row) => row.status === 'ready').map((row) => ({ project: row.project, name: row.cronName, brief: row.brief }))
  };
}
