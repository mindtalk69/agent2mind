import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeTaskPackage } from './assessment.mjs';
import { dispatchGate } from './plan.mjs';

const FINAL_JOB_STATES = new Set(['accepted', 'cancelled', 'superseded']);

function checkPlanTasks(plan, jobs, at) {
  const activeJobs = new Map();
  for (const job of jobs) {
    const { task, state } = job;
    if (task?.planId !== plan.id || FINAL_JOB_STATES.has(state)) continue;
    // Prefer a job from another revision for the skip reason.
    if (!activeJobs.has(task.planTaskId) || task.planRevision !== plan.revision) {
      activeJobs.set(task.planTaskId, job);
    }
  }
  return plan.tasks
    .filter((task) => (task.state === 'queued' || task.state === 'ready')
      && task.origin !== 'reviewer-gate')
    .flatMap((task) => {
      const activeJob = activeJobs.get(task.id);
      if (activeJob && activeJob.task.planRevision === plan.revision) return [];
      return [{ task, activeJob, gate: dispatchGate(plan, { taskId: task.id, at }) }];
    });
}

export function readyPlanTasks(plan, jobs = []) {
  if (!plan) return [];
  return checkPlanTasks(plan, jobs).filter(({ activeJob, gate }) => !activeJob && gate.dispatch).map(({ task }) => task);
}

function writeBrief(file, content) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const directory = fs.lstatSync(dir);
  if (!directory.isDirectory() || (directory.mode & 0o777) !== 0o700) {
    throw new Error('brief directory must be a directory with mode 700');
  }

  // Publish a complete brief once. Retries may reuse it, and concurrent intake
  // or colliding filenames may never change the brief an existing job uses.
  const temporary = path.join(dir, `.brief-${randomUUID()}`);
  try {
    fs.writeFileSync(temporary, content, { flag: 'wx', mode: 0o600 });
    fs.linkSync(temporary, file);
  } catch (error) {
    if (error.code !== 'EEXIST' || error.path !== temporary || error.dest !== file) throw error;
    const existing = fs.lstatSync(file);
    if (!existing.isFile() || (existing.mode & 0o777) !== 0o600 || fs.readFileSync(file, 'utf8') !== content) {
      throw new Error(`brief already exists with different content or permissions: ${file}`);
    }
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

const safeBriefId = (id) => typeof id === 'string' && id.length > 0 && !/[\\/\0]/.test(id);

export function planTaskPackage(plan, task, { briefDir }) {
  const pkg = {
    project: plan.project, projectRoot: plan.projectRoot,
    objective: task.objective, deliverable: task.deliverable,
    acceptance: task.acceptance, files: task.files, verify: task.verify,
    taskType: task.taskType, capabilities: task.capabilities, dependsOn: task.dependsOn,
    permissions: task.permissions, impact: task.impact, routine: task.routine,
    planId: plan.id, planRevision: plan.revision, planTaskId: task.id,
    authorization: {
      by: plan.authorization?.by, dispatch: true, at: plan.authorization?.at,
      note: `plan ${plan.id} r${plan.revision}`
    },
    brief: briefDir ? path.resolve(briefDir, `${plan.id}-${task.id}-r${plan.revision}.md`) : null
  };
  const { task: normalized, missing, authorized } = normalizeTaskPackage(pkg);
  if (!authorized) missing.push('authorization.by');
  if (missing.length) return { ok: false, missing };
  if (!safeBriefId(plan.id) || !safeBriefId(task.id) || !Number.isInteger(plan.revision)) {
    throw new Error('invalid plan id, task id, or revision for a brief filename');
  }

  // Hermes supersedes older jobs with the same task id and project. Keep this
  // id stable across revisions and distinct across plans in the same project.
  const hash = createHash('sha256').update(JSON.stringify([plan.id, task.id])).digest('hex').slice(0, 16);
  pkg.id = `${task.id.slice(0, 32)}-${hash}`;
  const brief = [
    `# Task: ${task.id}`, '', `Type: ${normalized.taskType}`, '',
    '## Goal', normalized.objective, '',
    '## Deliverable', normalized.deliverable, '',
    'Files:', ...normalized.files.map((file) => `- ${file}`), '',
    '## Acceptance criteria', ...normalized.acceptance.map((item) => `- [ ] ${item}`), '',
    '## How to verify', '```bash', normalized.verify, '```', ''
  ].join('\n');
  writeBrief(pkg.brief, brief);
  return pkg;
}

export function submitReadyPlanTasks({ planStore, store, submit, briefDir, now = Date.now }) {
  const submitted = [];
  const skipped = [];
  const skip = (planId, taskId, reason) => skipped.push({ planId, taskId, reason });
  const errorText = (error) => String(error?.message || error);
  try {
    const jobs = typeof store.view === 'function' ? store.view() : store.list();
    const at = typeof now === 'function' ? now() : now;
    for (const plan of planStore.list()) {
      for (const { task, activeJob, gate } of checkPlanTasks(plan, jobs, at)) {
        // The dispatch gate catches an incomplete brief before a task is ready.
        // Still validate its package so the report identifies the missing fields.
        if (!gate.dispatch && gate.blockers[0]?.code !== 'task-brief-incomplete') continue;
        if (activeJob) {
          const { id, state, task: { planRevision } } = activeJob;
          skip(plan.id, task.id, `previous attempt still active (${id}, ${state}, r${planRevision})`);
          continue;
        }
        try {
          const pkg = planTaskPackage(plan, task, { briefDir });
          if (pkg.ok === false) {
            skip(plan.id, task.id, `missing: ${pkg.missing.join(', ')}`);
          } else if (gate.dispatch) {
            const result = submit(pkg, { channel: 'local' });
            if (result?.ok === false || !result?.job?.id) {
              skip(plan.id, task.id, result?.detail || result?.error || 'submission returned no job id');
            } else if (!result.duplicate) {
              submitted.push(result.job.id);
            }
          }
        } catch (error) {
          skip(plan.id, task.id, errorText(error));
        }
      }
    }
  } catch (error) {
    skip(null, null, errorText(error));
  }
  return { submitted, skipped };
}
