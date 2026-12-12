import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import * as P from '../paths.mjs';
import { readRunStatus } from '../completion.mjs';
import { dispatchArgErrors } from '../mcp-guard.mjs';
import { which as defaultWhich } from '../scan.mjs';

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

export function workerScope({
  branch,
  uid = typeof process.getuid === 'function' ? process.getuid() : null,
  runtimeDir = uid == null ? null : `/run/user/${uid}`,
  which = defaultWhich,
  exists = fs.existsSync
} = {}) {
  if (!runtimeDir || !which('systemd-run') || !exists(runtimeDir)) return null;
  const unitSlug = String(branch || '').replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 200) || 'worker';
  const unit = `a2m-worker-${unitSlug}.scope`;
  return {
    unit,
    argv: ['systemd-run', '--user', '--scope', '--quiet', '--collect', '--unit', unit, '--'],
    env: { XDG_RUNTIME_DIR: runtimeDir }
  };
}

const isScopeFailure = (run) => Boolean(
  (run.status !== 0 || run.error) && /systemd|Failed to connect/i.test(String(run.stderr || ''))
);

const scopeFailureReason = (run) =>
  String(run.stderr || '').trim().split(/\r?\n/)[0].slice(0, 200) || `systemd-run exited ${run.status}`;

// Preserve the synchronous CLI helper; the supervisor injects the asynchronous
// runner below, including for newly generated review jobs.
export function defaultDispatch({
  task,
  lane,
  job,
  exec = null,
  spawn = spawnSync,
  scope: scopeOverride = undefined,
  uid,
  runtimeDir,
  which,
  exists
}) {
  const bin = path.join(P.ROOT, 'bin', 'agent-project');
  const branch = dispatchBranch(task, lane.agent, job.run);
  const base = task.continueFrom || task.base;
  // Defense in depth: never hand an option-looking base or timeout to agent-project argv.
  const argErrors = dispatchArgErrors({ base, timeout: task.timeout });
  if (argErrors.length) return { ok: false, error: 'invalid_dispatch_args', detail: argErrors.join('; '), branch };
  const args = [bin, '--project', task.projectRoot, '--agent', lane.agent, '--brief', task.brief, '--branch', branch, '--bg'];
  if (base) args.push('--base', base);
  if (task.timeout) args.push('--timeout', task.timeout);
  const scope = scopeOverride !== undefined
    ? scopeOverride
    : workerScope({
        branch,
        ...(uid !== undefined && { uid }),
        ...(runtimeDir !== undefined && { runtimeDir }),
        ...(which !== undefined && { which }),
        ...(exists !== undefined && { exists })
      });
  const baseOptions = { encoding: 'utf8', timeout: 120000, env: { ...process.env, A2M_ASSESSMENT_ID: job.id } };
  const scopedCmd = scope ? scope.argv[0] : process.execPath;
  const scopedArgs = scope ? [...scope.argv.slice(1), process.execPath, ...args] : args;
  const scopedOptions = scope
    ? { ...baseOptions, env: { ...process.env, ...scope.env, A2M_ASSESSMENT_ID: job.id } }
    : baseOptions;
  const result = (run, extra = {}) => {
    const tail = `${run.stdout || ''}\n${run.stderr || ''}`.trim().split('\n').slice(-4).join(' ').slice(0, 400);
    if (run.error) return { ok: false, error: run.error.code || 'spawn_error', detail: String(run.error.message).slice(0, 300), branch, ...extra };
    return run.status === 0 ? { ok: true, branch, detail: tail, ...extra } : { ok: false, error: `exit_${run.status}`, detail: tail, branch, ...extra };
  };
  if (exec) {
    const runExec = (cmd, cmdArgs, opts) => exec(cmd, cmdArgs, opts).then(
      (run) => ({ ...run, status: 0 }),
      (error) => ({ ...error, error: typeof error.code === 'number' ? null : error, status: error.code })
    );
    return runExec(scopedCmd, scopedArgs, scopedOptions).then((firstRun) => {
      if (scope && isScopeFailure(firstRun)) {
        const reason = scopeFailureReason(firstRun);
        return runExec(process.execPath, args, baseOptions).then((retryRun) =>
          result(retryRun, { isolation: 'none', reason })
        );
      }
      const extra = scope && !firstRun.error && firstRun.status === 0 ? { scope: scope.unit } : {};
      return result(firstRun, extra);
    });
  }
  const firstRun = spawn(scopedCmd, scopedArgs, scopedOptions);
  if (scope && isScopeFailure(firstRun)) {
    const reason = scopeFailureReason(firstRun);
    const retryRun = spawn(process.execPath, args, baseOptions);
    return result(retryRun, { isolation: 'none', reason });
  }
  const extra = scope && !firstRun.error && firstRun.status === 0 ? { scope: scope.unit } : {};
  return result(firstRun, extra);
}

export function cancelDispatch({
  job,
  spawn = spawnSync,
  exec = null,
  uid = typeof process.getuid === 'function' ? process.getuid() : null,
  runtimeDir = uid == null ? null : `/run/user/${uid}`,
  env = null
} = {}) {
  const scope = job?.steps?.dispatch?.scope;
  if (!scope) {
    return { ok: false, error: 'not_supported', detail: 'agent-dispatch has no cancel; use agent-dispatch clean' };
  }
  if (typeof scope !== 'string' || scope.startsWith('-')) {
    return { ok: false, detail: 'invalid scope name' };
  }
  const stopEnv = {
    ...process.env,
    ...(runtimeDir ? { XDG_RUNTIME_DIR: runtimeDir } : {}),
    ...(env || {})
  };
  const options = { encoding: 'utf8', timeout: 15000, env: stopEnv };
  const args = ['--user', 'stop', scope];
  const format = (run) => {
    if (run.error) return { ok: false, detail: String(run.error.message || run.error).slice(0, 300) };
    const detail = `${run.stdout || ''}\n${run.stderr || ''}`.trim().slice(0, 400);
    if (run.status === 0) return { ok: true, detail: detail || `stopped ${scope}` };
    return { ok: false, detail: detail || `systemctl stop exited ${run.status}` };
  };
  if (exec) {
    return exec('systemctl', args, options).then(
      (run) => format({ ...run, status: 0 }),
      (error) => format({ ...error, error: typeof error.code === 'number' ? null : error, status: error.code })
    );
  }
  return format(spawn('systemctl', args, options));
}

export function registerAgentDispatch(registerAdapter) {
  registerAdapter({
    id: 'agent-dispatch',
    dispatch: defaultDispatch,
    status: ({ task, branch, exec }) => readRunStatus(task.projectRoot, branch, { exec }),
    cancel: cancelDispatch
  });
}
