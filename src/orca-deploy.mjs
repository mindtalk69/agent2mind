import { spawnSync } from 'node:child_process';
import { which } from './scan.mjs';

// Orca's worker-start agent ids. Agents it does not know are reported as
// skipped rather than silently launched under a different runtime.
export const ORCA_AGENT = { codex: 'codex', agy: 'antigravity', muse: 'muse', opencode: 'opencode' };
const MODEL_OK = new Set(['codex', 'agy', 'muse']);
const EFFORT_OK = new Set(['codex', 'agy', 'muse']);

function specFor(project, agent) {
  return `You are ${agent.id} working on the ${project.name} project (${project.stack}). `
    + `Inspect the repository and produce a concise implementation plan for the ${agent.reason || agent.id} lane. `
    + 'Do not modify files yet. Report the files you would touch, risks, and the first concrete task.';
}

export function deployToOrca(project, plan) {
  const bin = which('orca');
  if (!bin) return plan.agents.map((a) => ({ agent: a.id, ok: false, skipped: true, error: 'orca CLI not found' }));
  return plan.agents.map((agent) => {
    const orcaId = ORCA_AGENT[agent.id];
    if (!orcaId) return { agent: agent.id, ok: false, skipped: true, error: 'no Orca agent id' };
    const name = `${project.name}-${agent.id}-${Date.now().toString(36)}`.replace(/[^a-zA-Z0-9._-]/g, '-');
    const args = [
      'orchestration', 'worker-start',
      '--spec', specFor(project, agent),
      '--task-title', `Onboard ${project.name} · ${agent.id}`,
      '--repo', `path:${project.dir}`,
      '--worktree', 'new-top-level',
      '--name', name,
      '--agent', orcaId,
      '--setup', 'inherit',
      '--json'
    ];
    if (agent.model && MODEL_OK.has(agent.id)) args.push('--model', agent.model);
    if (agent.effort && EFFORT_OK.has(agent.id)) args.push('--effort', agent.effort);
    const r = spawnSync(bin, args, { cwd: project.dir, encoding: 'utf8', timeout: 120000, env: process.env });
    let parsed = null;
    try { parsed = JSON.parse(r.stdout || '{}'); } catch {}
    const handle = parsed && (parsed.handle || parsed.worker || parsed.terminalHandle || parsed.id);
    return r.status === 0
      ? { agent: agent.id, orca: orcaId, ok: true, handle: handle || null }
      : { agent: agent.id, orca: orcaId, ok: false, error: (r.stderr || r.stdout || 'worker-start failed').slice(-400) };
  });
}
