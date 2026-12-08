import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import * as P from '../paths.mjs';
import { readRunStatus } from '../completion.mjs';
import { dispatchArgErrors } from '../mcp-guard.mjs';

const sha = (value, n = 16) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex').slice(0, n);
const slug = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'task';

export function dispatchBranch(task, agent, run) {
  // The failed assessment identifies the recovery attempt across restarts,
  // without changing the original branch or relying on mutable job counts.
  const recoverySuffix = task.recovery?.failedAttempt ? `-r${sha(task.recovery.failedAttempt)}` : '';
  // Completion polling uses branch names to distinguish overlapping runs.
  const runSuffix = run > 1 ? `-run-${run}` : '';
  return `agent/${agent}/${slug(task.id)}${recoverySuffix}${runSuffix}`;
}

// Preserve the synchronous CLI helper; the supervisor injects the asynchronous
// runner below, including for newly generated review jobs.
export function defaultDispatch({ task, lane, job, exec = null }) {
  const bin = path.join(P.ROOT, 'bin', 'agent-project');
  const branch = dispatchBranch(task, lane.agent, job.run);
  const base = task.continueFrom || task.base;
  // Defense in depth: never hand an option-looking base or timeout to agent-project argv.
  const argErrors = dispatchArgErrors({ base, timeout: task.timeout });
  if (argErrors.length) return { ok: false, error: 'invalid_dispatch_args', detail: argErrors.join('; '), branch };
  const args = [bin, '--project', task.projectRoot, '--agent', lane.agent, '--brief', task.brief, '--branch', branch, '--bg'];
  if (base) args.push('--base', base);
  if (task.timeout) args.push('--timeout', task.timeout);
  const options = { encoding: 'utf8', timeout: 120000, env: { ...process.env, A2M_ASSESSMENT_ID: job.id } };
  const result = (run) => {
    const tail = `${run.stdout || ''}\n${run.stderr || ''}`.trim().split('\n').slice(-4).join(' ').slice(0, 400);
    if (run.error) return { ok: false, error: run.error.code || 'spawn_error', detail: String(run.error.message).slice(0, 300), branch };
    return run.status === 0 ? { ok: true, branch, detail: tail } : { ok: false, error: `exit_${run.status}`, detail: tail, branch };
  };
  if (exec) return exec(process.execPath, args, options).then(
    (run) => result({ ...run, status: 0 }),
    (error) => result({ ...error, error: typeof error.code === 'number' ? null : error, status: error.code })
  );
  return result(spawnSync(process.execPath, args, options));
}

export function registerAgentDispatch(registerAdapter) {
  registerAdapter({
    id: 'agent-dispatch',
    dispatch: defaultDispatch,
    status: ({ task, branch, exec }) => readRunStatus(task.projectRoot, branch, { exec }),
    async cancel() {
      return { ok: false, error: 'not_supported', detail: 'agent-dispatch has no cancel; use agent-dispatch clean' };
    }
  });
}
