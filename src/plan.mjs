// Plan-first preparation and dispatch.
//
// The Orchestrator prepares (inspect, clarify, investigate, write the plan,
// define interfaces and acceptance criteria, prepare worker briefs). Hermes
// validates that the plan is executable. JEV reviews the decisions the policy
// requires. The Orchestrator authorizes one revision. Hermes dispatches only
// from that revision, rechecking dynamic conditions at the gate.
//
// This module is the backend half of that contract:
//
//   - draft/submit/validate/finalize/authorize lifecycle (createDraft …);
//   - reviewable plan records with a stable id and integer revision;
//   - Hermes validation (completeness, dependencies, file conflicts, lanes,
//     capacity, verification, prior failure evidence);
//   - JEV decision-review records for high-impact/ambiguous/expensive work;
//   - one dispatch gate that refuses drafts, stale revisions, cancelled plans,
//     missing acceptance criteria, missing required assessments, unresolved
//     dependencies and duplicate dispatch;
//   - amendments that preserve completed work and isolate affected tasks;
//   - failure return to the Orchestrator and explicit recovery authorization.
//
// Everything except createPlanStore/append is pure, so tests, the CLI, the
// assessment pipeline and the scheduler share one implementation.

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import * as P from './paths.mjs';
import { laneFreshness } from './capacity.mjs';
import { lintTaskTypes } from './task-type-lint.mjs';

export const SCHEMA_VERSION = 1;

export const PLAN_STATES = Object.freeze([
  'clarifying', 'planning', 'draft', 'validating', 'decision-review', 'ready', 'authorized',
  'executing', 'verifying', 'accepted', 'needs-revision', 'blocked', 'cancelled'
]);

export const PLAN_TASK_STATES = Object.freeze([
  'queued', 'ready', 'dispatched', 'running', 'verifying', 'accepted',
  'awaiting-orchestrator', 'awaiting-human', 'needs-revision', 'blocked', 'cancelled'
]);

export const PLAN_TERMINAL_STATES = Object.freeze(['accepted', 'cancelled']);
export const PLAN_OPEN_STATES = Object.freeze(PLAN_STATES.filter((state) => !PLAN_TERMINAL_STATES.includes(state)));

export const PLAN_STATE_LABELS = Object.freeze({
  clarifying: 'Clarifying',
  planning: 'Planning',
  draft: 'Draft',
  validating: 'Validating plan',
  'decision-review': 'Decision review',
  ready: 'Ready for execution',
  authorized: 'Authorized',
  executing: 'Executing',
  verifying: 'Verifying',
  accepted: 'Accepted',
  'needs-revision': 'Needs revision',
  blocked: 'Blocked',
  cancelled: 'Cancelled'
});

export const PLAN_TONES = Object.freeze({
  clarifying: 'amber',
  planning: 'amber',
  draft: 'idle',
  validating: 'cyan',
  'decision-review': 'violet',
  ready: 'violet',
  authorized: 'violet',
  executing: 'cyan',
  verifying: 'amber',
  accepted: 'mint',
  'needs-revision': 'coral',
  blocked: 'coral',
  cancelled: 'idle'
});

export const ORCHESTRATOR_PLAN_LABELS = Object.freeze({
  clarifying: 'Clarifying objective',
  planning: 'Preparing plan',
  draft: 'Plan saved — awaiting submission',
  validating: 'Awaiting plan validation',
  'decision-review': 'Awaiting JEV review',
  ready: 'Plan ready — authorizing',
  authorized: 'Authorized — execution may start',
  executing: 'Coordinating execution',
  verifying: 'Reviewing results',
  accepted: 'Accepted',
  'needs-revision': 'Resolving findings',
  blocked: 'Blocked — awaiting decision',
  cancelled: 'Cancelled'
});

export const HERMES_PLAN_LABELS = Object.freeze({
  clarifying: 'No plan submitted',
  planning: 'No plan submitted',
  draft: 'No plan submitted',
  validating: 'Validating plan',
  'decision-review': 'Awaiting decision review',
  ready: 'Qualifying assignments',
  authorized: 'Qualifying assignments',
  executing: 'Dispatching approved revision',
  verifying: 'Validating returned evidence',
  accepted: 'Plan accepted',
  'needs-revision': 'Awaiting revised plan',
  blocked: 'Blocked — awaiting Orchestrator decision',
  cancelled: 'Cancelled'
});

export const NON_WORKER_COORDINATORS = Object.freeze(['hermes', 'jev']);
export const DEFAULT_COORDINATORS = Object.freeze(['claude', 'hermes', 'jev']);

export function resolveCoordinators(policy) {
  const value = policy?.coordinators;
  if (value == null) return { coordinators: new Set(DEFAULT_COORDINATORS), error: null };
  if (!Array.isArray(value) || !Array.from(value).every((id) => typeof id === 'string' && id.trim() !== '' && id === id.trim() && id === id.toLowerCase())) {
    return { coordinators: new Set(DEFAULT_COORDINATORS), error: 'policy.coordinators must be an array of non-empty lowercase strings' };
  }
  const coordinators = new Set([...value, ...NON_WORKER_COORDINATORS]);
  const missing = NON_WORKER_COORDINATORS.filter((id) => !value.includes(id));
  return { coordinators, error: missing.length ? `policy.coordinators must include non-worker coordinators: ${missing.join(', ')}` : null };
}

const nonWorkerLanes = (lanes) => (Array.isArray(lanes) ? lanes : [])
  .some((lane) => NON_WORKER_COORDINATORS.includes(lane?.agent) || NON_WORKER_COORDINATORS.includes(lane?.id));
const FINDING_SEVERITIES = new Set(['blocking', 'advisory']);
const RECOVERY_DECISIONS = new Set(['retry', 'reassign', 'split', 'defer', 'cancel', 'escalate']);

const text = (value, max = 4000) => (value == null ? '' : String(value).replace(/\s+/g, ' ').trim().slice(0, max));
const list = (value) => {
  if (Array.isArray(value)) return value.map((item) => text(item, 1000)).filter(Boolean);
  return value == null || value === '' ? [] : [text(value)];
};
const number = (value, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};
const iso = (value) => {
  if (value instanceof Date) return value.toISOString();
  const date = new Date(value == null ? Date.now() : value);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
};
const slug = (value, max = 48) => String(value || '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max) || 'plan';
const hash = (value, n = 8) => createHash('sha256').update(String(value)).digest('hex').slice(0, n);
const clone = (value) => (value == null ? value : JSON.parse(JSON.stringify(value)));

function stableId(source = {}) {
  const base = `${text(source.project) || path.basename(text(source.projectRoot) || '') || 'fleet'}\0${text(source.objective)}`;
  return `plan-${slug(source.project || 'fleet', 32)}-${hash(base, 10)}`;
}

function normalizeTask(raw = {}, index = 0) {
  const t = raw && typeof raw === 'object' ? raw : {};
  const state = text(t.state);
  return {
    id: text(t.id || t.taskId, 120) || '',
    objective: text(t.objective || t.goal),
    deliverable: text(t.deliverable),
    files: list(t.files ?? t.fileAllowlist ?? t.scopeFiles),
    acceptance: list(t.acceptance ?? t.acceptanceCriteria),
    verify: text(t.verify ?? t.verificationCommand ?? t.verification),
    dependsOn: list(t.dependsOn ?? t.dependencies),
    taskType: text(t.taskType || t.type, 80),
    capabilities: list(t.capabilities ?? t.capability).length
      ? list(t.capabilities ?? t.capability)
      : list(t.taskType || t.type),
    permissions: list(t.permissions ?? t.permission),
    verificationFeasible: t.verificationFeasible === false ? false : t.verificationFeasible === true ? true : null,
    impact: t.impact === 'high' ? 'high' : 'routine',
    routine: t.routine === true && t.impact !== 'high',
    requiresJev: t.requiresJev === true || t.assessmentRequired === true,
    assessment: t.assessment && typeof t.assessment === 'object' ? clone(t.assessment) : null,
    skills: (Array.isArray(t.skills) ? t.skills : []).map((s) => text(s, 120)).filter(Boolean),
    owner: t.owner == null ? null : text(t.owner, 120),
    assignment: t.assignment && typeof t.assignment === 'object' ? clone(t.assignment) : null,
    state: PLAN_TASK_STATES.includes(state) ? state : 'queued',
    attempt: Math.max(0, Math.floor(number(t.attempt, 0))),
    dispatch: t.dispatch && typeof t.dispatch === 'object' ? clone(t.dispatch) : null,
    origin: text(t.origin, 80) || null,
    reviewer: t.reviewer && typeof t.reviewer === 'object' ? clone(t.reviewer) : null,
    humanApproval: t.humanApproval === true,
    result: t.result == null ? null : clone(t.result),
    failure: t.failure && typeof t.failure === 'object' ? clone(t.failure) : null,
    recovery: t.recovery && typeof t.recovery === 'object' ? clone(t.recovery) : null,
    revalidationRequired: t.revalidationRequired === true,
    paused: t.paused === true,
    previousState: text(t.previousState) || null,
    index
  };
}

function normalizeFinding(raw = {}, revision = 1) {
  const f = raw && typeof raw === 'object' ? raw : {};
  const severity = FINDING_SEVERITIES.has(f.severity) ? f.severity : 'advisory';
  return {
    id: text(f.id, 160) || `${severity}:${text(f.code, 60) || 'finding'}:${text(f.taskId, 80) || 'plan'}`,
    code: text(f.code, 80) || 'finding',
    severity,
    detail: text(f.detail, 2000) || 'unspecified finding',
    taskId: text(f.taskId, 120) || null,
    source: text(f.source, 40) || 'hermes',
    revision: f.revision == null ? revision : Math.max(1, Math.floor(number(f.revision, revision))),
    resolved: f.resolved === true,
    resolution: text(f.resolution, 1000) || null
  };
}

const nullableScore = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;

function normalizeAssessment(raw = {}, revision = 1) {
  const a = raw && typeof raw === 'object' ? raw : {};
  return {
    id: text(a.id, 160) || `${text(a.source, 40) || 'jev'}:${text(a.taskId, 120) || 'plan'}:${revision}`,
    source: text(a.source, 40) || 'jev',
    taskId: text(a.taskId, 120) || null,
    outcome: text(a.outcome || a.verdict, 40).toLowerCase() || 'unknown',
    via: text(a.via, 40) || null,
    policyRef: text(a.policyRef, 200) || null,
    provider: text(a.provider, 80) || null,
    model: text(a.model, 160) || null,
    confidence: nullableScore(a.confidence),
    probability: nullableScore(a.probability),
    fetchedAt: text(a.fetchedAt, 80) || null,
    detail: text(a.detail, 1000) || null,
    revision: a.revision == null ? revision : Math.max(1, Math.floor(number(a.revision, revision))),
    at: iso(a.at)
  };
}

// A plan is a reviewable record, not a task list with a title. Nulls are kept
// when the Orchestrator has not supplied a value: validation must be able to
// say "missing acceptance criteria", so normalisation must not invent them.
export function normalizePlan(raw = {}, { now = Date.now() } = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const revision = Math.max(1, Math.floor(number(source.revision, 1)));
  const scope = source.scope && typeof source.scope === 'object' ? source.scope : {};
  const state = text(source.state);
  const authorization = source.authorization && typeof source.authorization === 'object'
    ? {
        by: text(source.authorization.by, 80) || null,
        authority: text(source.authorization.authority, 120) || 'orchestrator',
        revision: Math.max(1, Math.floor(number(source.authorization.revision, revision))),
        at: iso(source.authorization.at),
        scope: list(source.authorization.scope),
        humanApproval: source.authorization.humanApproval === true
      }
    : null;
  return {
    schema: SCHEMA_VERSION,
    id: text(source.id, 160) || stableId(source),
    revision,
    project: text(source.project, 160) || (source.projectRoot ? path.basename(String(source.projectRoot)) : null),
    projectRoot: source.projectRoot ? path.resolve(String(source.projectRoot)) : null,
    objective: text(source.objective),
    outcome: text(source.outcome || source.userVisibleOutcome),
    evidence: list(source.evidence ?? source.currentEvidence),
    scope: {
      in: list(scope.in ?? scope.inScope),
      out: list(scope.out ?? scope.outOfScope),
      authorizedBy: text(scope.authorizedBy, 120) || null,
      authorizationRef: text(scope.authorizationRef, 200) || null,
      newScope: scope.newScope === true
    },
    approach: text(source.approach),
    interfaces: list(source.interfaces),
    assumptions: list(source.assumptions),
    questions: list(source.questions ?? source.unresolvedQuestions),
    risks: list(source.risks),
    tasks: (Array.isArray(source.tasks) ? source.tasks : []).map(normalizeTask),
    acceptance: list(source.acceptance ?? source.acceptanceCriteria),
    verification: list(source.verification ?? source.verificationRequirements),
    integration: list(source.integration ?? source.integrationRequirements),
    review: list(source.review ?? source.reviewRequirements),
    stopping: list(source.stopping ?? source.stoppingConditions),
    tasksOrder: list(source.tasksOrder),
    findings: (Array.isArray(source.findings) ? source.findings : []).map((f) => normalizeFinding(f, revision)),
    assessments: (Array.isArray(source.assessments) ? source.assessments : []).map((a) => normalizeAssessment(a, revision)),
    skillUses: (Array.isArray(source.skillUses) ? source.skillUses : []).map((s) => ({
      skill: text(s && s.skill, 160),
      source: text(s && s.source, 300) || null,
      taskId: text(s && s.taskId, 120) || null,
      artifact: text(s && s.artifact, 1000) || null,
      findings: list(s && s.findings),
      verification: list(s && s.verification),
      status: text(s && s.status, 40) || 'used',
      at: s && s.at ? iso(s.at) : null
    })),
    authorization: authorization && authorization.revision === revision ? authorization : null,
    decisionReview: source.decisionReview === true || source.requiresDecisionReview === true,
    requiresJev: source.requiresJev === true,
    ambiguous: source.ambiguous === true,
    expensive: source.expensive === true,
    humanApprovalRequired: source.humanApprovalRequired === true,
    routinePolicy: source.routinePolicy && typeof source.routinePolicy === 'object'
      ? {
          ref: text(source.routinePolicy.ref, 200) || null,
          outcome: text(source.routinePolicy.outcome || 'accept', 40),
          reviewedAt: source.routinePolicy.reviewedAt ? iso(source.routinePolicy.reviewedAt) : null,
          expiresAt: source.routinePolicy.expiresAt ? iso(source.routinePolicy.expiresAt) : null,
          taskTypes: list(source.routinePolicy.taskTypes)
        }
      : null,
    state: PLAN_STATES.includes(state) ? state : 'draft',
    amendments: (Array.isArray(source.amendments) ? source.amendments : []).map((a) => clone(a)),
    failure: source.failure && typeof source.failure === 'object' ? clone(source.failure) : null,
    cancelled: source.cancelled && typeof source.cancelled === 'object' ? clone(source.cancelled) : null,
    accepted: source.accepted && typeof source.accepted === 'object' ? clone(source.accepted) : null,
    execution: source.execution && typeof source.execution === 'object' ? clone(source.execution) : { startedAt: null },
    createdAt: source.createdAt ? iso(source.createdAt) : iso(now),
    updatedAt: iso(now)
  };
}

/* ---------- dependencies, files and capacity ------------------------------------------------ */

function duplicates(ids) {
  const seen = new Set();
  const out = [];
  for (const id of ids) {
    if (!id) continue;
    if (seen.has(id)) out.push(id);
    seen.add(id);
  }
  return [...new Set(out)];
}

export function dependencyCycles(tasks = []) {
  const rows = Array.isArray(tasks) ? tasks : [];
  const ids = new Set(rows.map((t) => t.id).filter(Boolean));
  const indegree = new Map([...ids].map((id) => [id, 0]));
  const edges = new Map([...ids].map((id) => [id, []]));
  for (const task of rows) {
    if (!ids.has(task.id)) continue;
    for (const dep of task.dependsOn || []) {
      if (!ids.has(dep) || dep === task.id) continue;
      edges.get(dep).push(task.id);
      indegree.set(task.id, (indegree.get(task.id) || 0) + 1);
    }
  }
  const queue = [...ids].filter((id) => (indegree.get(id) || 0) === 0);
  let seen = 0;
  while (queue.length) {
    const id = queue.shift();
    seen += 1;
    for (const next of edges.get(id) || []) {
      indegree.set(next, indegree.get(next) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }
  return seen === ids.size ? [] : [...ids].filter((id) => (indegree.get(id) || 0) > 0);
}

const filePrefix = (value) => String(value).replace(/\*+$/, '');
function fileOverlap(a = [], b = []) {
  return a.some((x) => b.some((y) => {
    if (x === y) return true;
    if (x.endsWith('*') && y.startsWith(filePrefix(x))) return true;
    if (y.endsWith('*') && x.startsWith(filePrefix(y))) return true;
    return x.startsWith(y.endsWith('/') ? y : y + '/') || y.startsWith(x.endsWith('/') ? x : x + '/');
  }));
}

function dependsTransitively(task, targetId, byId) {
  const stack = [...(task.dependsOn || [])];
  const seen = new Set();
  while (stack.length) {
    const id = stack.pop();
    if (id === targetId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const next = byId.get(id);
    if (next) stack.push(...(next.dependsOn || []));
  }
  return false;
}

export function fileConflicts(tasks = []) {
  const rows = (Array.isArray(tasks) ? tasks : []).filter((t) => t && t.id);
  const byId = new Map(rows.map((t) => [t.id, t]));
  const out = [];
  for (let i = 0; i < rows.length; i += 1) {
    for (let j = i + 1; j < rows.length; j += 1) {
      const a = rows[i];
      const b = rows[j];
      if (!fileOverlap(a.files, b.files)) continue;
      if (dependsTransitively(a, b.id, byId) || dependsTransitively(b, a.id, byId)) continue;
      out.push({ a: a.id, b: b.id, files: a.files.filter((f) => fileOverlap([f], b.files)) });
    }
  }
  return out;
}

const busyWorker = (worker) => !!(worker && (worker.busy === true || (worker.capacity && worker.capacity.status === 'busy')));
const workerEligible = (worker, task, options = {}) => {
  const resolved = resolveCoordinators(options.policy);
  const coordinators = options.coordinators ?? resolved.coordinators;
  if (!worker || !worker.id || NON_WORKER_COORDINATORS.includes(worker.id) || resolved.error || coordinators.has(worker.id)) return false;
  if (worker && task.impact === 'high' && laneFreshness(worker, { ...options, liveModel: worker.liveModel ?? worker.capacity?.liveModel, freshnessDays: options.freshnessDays ?? worker.freshnessDays }).stale) return false;
  if (worker.ready === false || worker.dispatchable === false || worker.enabled === false) return false;
  if (worker.modelAvailable === false) return false;
  const caps = list(worker.capabilities ?? worker.capability);
  const taskCaps = list(task.capabilities);
  const required = taskCaps.length ? taskCaps : list(task.taskType);
  if (required.length && worker.generalist !== true && (!caps.length || !required.every((c) => caps.includes(c)))) return false;
  const perms = list(worker.permissions);
  if (perms.length && !(task.permissions || []).every((p) => perms.includes(p))) return false;
  return true;
};

// Assignment is a scheduling decision, not a readiness defect. Busy lanes
// queue; only "no eligible lane" blocks a plan.
export function assignmentForTask(task, workers = [], options = {}) {
  const roster = (Array.isArray(workers) ? workers : []).filter((w) => w && w.id);
  const eligible = roster.filter((worker) => workerEligible(worker, task, options));
  const idle = eligible.find((worker) => !busyWorker(worker));
  if (idle) return { status: 'assigned', agent: idle.id, model: idle.model || null, lane: idle.lane || null, queued: false, eligible: eligible.map((w) => w.id) };
  if (eligible.length) return { status: 'queued', agent: eligible[0].id, model: eligible[0].model || null, lane: eligible[0].lane || null, queued: true, eligible: eligible.map((w) => w.id) };
  return { status: 'unassigned', agent: null, model: null, lane: null, queued: false, eligible: [] };
}

/* ---------- readiness / Hermes validation --------------------------------------------------- */

function finding(code, detail, { severity = 'blocking', taskId = null, source = 'hermes' } = {}) {
  return {
    id: `${severity}:${code}:${taskId || 'plan'}`,
    code,
    severity,
    detail,
    taskId,
    source,
    resolved: false
  };
}

export function taskAssessmentRequired(task = {}, plan = {}) {
  return !!(task.assessmentRequired === true || task.requiresJev === true || task.impact === 'high' || plan.requiresJev === true);
}

export function validTaskAssessment(task = {}, plan = {}) {
  const revision = number(plan.revision, 1);
  const a = task.assessment;
  if (a) {
    if (a.revision != null && Number(a.revision) !== revision) return { ok: false, reason: `assessment is for revision ${a.revision}, plan is revision ${revision}` };
    if (a.via === 'policy-unsure' && task.impact === 'high') return { ok: false, reason: 'policy-unsure cannot clear an escalation for high-impact work' };
    const outcome = text(a.outcome || a.verdict).toLowerCase();
    if (outcome === 'accept') return { ok: true, ref: a.id || a.policyRef || null, via: a.via || 'jev', assessment: a };
    if ((a.via === 'policy' || a.via === 'policy-reused' || a.policyRef) && (outcome === 'accept' || outcome === 'policy-reused')) {
      return { ok: true, ref: a.policyRef || a.id || null, via: 'policy', assessment: a };
    }
    return { ok: false, reason: `assessment outcome is ${outcome || 'unknown'}, not accept` };
  }
  const routine = plan.routinePolicy;
  const routineEligible = routine && routine.ref && routine.outcome === 'accept'
    && task.impact !== 'high' && task.requiresJev !== true && plan.requiresJev !== true;
  if (routineEligible) {
    if (routine.expiresAt && Date.parse(routine.expiresAt) <= Date.now()) return { ok: false, reason: 'routine JEV policy is expired' };
    if (routine.taskTypes.length && task.taskType && !routine.taskTypes.includes(task.taskType)) {
      return { ok: false, reason: `routine JEV policy does not cover ${task.taskType}` };
    }
    return { ok: true, ref: routine.ref, via: 'policy', assessment: null };
  }
  return { ok: false, reason: 'required JEV assessment is missing' };
}

export function decisionReviewState(plan = {}) {
  const reasons = [];
  if (plan.decisionReview === true) reasons.push('the plan is marked for decision review');
  if (plan.ambiguous === true) reasons.push('the objective or approach is ambiguous');
  if (plan.expensive === true) reasons.push('the work is expensive');
  if (plan.requiresJev === true) reasons.push('the plan requires JEV review');
  const high = (plan.tasks || []).filter((task) => task.impact === 'high' || task.requiresJev === true);
  if (high.length) reasons.push(`high-impact tasks: ${high.map((task) => task.id || '(unnamed)').join(', ')}`);
  if (plan.routinePolicy && plan.routinePolicy.ref && high.length === 0 && !plan.requiresJev
    && !plan.decisionReview && !plan.ambiguous && !plan.expensive) return { required: false, reasons: [] };
  const planReviewed = (plan.assessments || []).some((a) =>
    a.taskId == null
    && a.revision === number(plan.revision, 1)
    && (a.outcome === 'accept' || a.outcome === 'policy-reused')
  );
  const taskReviewed = high.length > 0 && high.every((task) => validTaskAssessment(task, plan).ok);
  return { required: reasons.length > 0, satisfied: planReviewed || taskReviewed, reasons };
}

// JEV is tracked separately from the plan state. "Required" is not
// "accepted", and a valid routine matching policy is a distinct evidence path.
export function jevAssessmentState(plan = {}) {
  const p = normalizePlan(plan);
  const review = decisionReviewState(p);
  const planRows = p.assessments.filter((a) => a.taskId == null && a.revision === p.revision);
  const taskRows = p.tasks
    .filter((task) => taskAssessmentRequired(task, p))
    .map((task) => ({ task, row: task.assessment, valid: validTaskAssessment(task, p) }));
  const latest = planRows[planRows.length - 1] || null;
  let state = 'not-required';
  let ref = null;
  if (review.required) {
    if (!latest && !taskRows.some((row) => row.valid.ok)) state = 'pending';
    else if (latest && ['escalate', 'unavailable', 'unknown'].includes(latest.outcome)) state = latest.outcome;
    else if (latest && latest.outcome === 'accept') { state = 'accepted'; ref = latest.id; }
    else if (taskRows.some((row) => row.valid.ok)) { state = 'accepted'; ref = taskRows.find((row) => row.valid.ok).valid.ref; }
    else state = 'pending';
  } else if (p.routinePolicy && p.routinePolicy.ref) {
    state = 'policy';
    ref = p.routinePolicy.ref;
  }
  return {
    required: review.required || taskRows.length > 0,
    state,
    ref,
    reasons: review.reasons,
    tasks: taskRows.map((row) => ({
      taskId: row.task.id,
      required: true,
      outcome: row.row ? row.row.outcome : null,
      valid: row.valid.ok,
      reason: row.valid.ok ? null : row.valid.reason,
      ref: row.valid.ok ? row.valid.ref : null
    }))
  };
}

export const REVIEWER_POLICIES = ['disabled', 'advisory', 'automatic', 'mandatory'];

// High-impact work never downgrades below automatic review. Mandatory review
// requires an accepted independent review for every implementation task.
export function effectiveReviewPolicy(task = {}, configured = 'automatic') {
  const policy = REVIEWER_POLICIES.includes(configured) ? configured : 'automatic';
  if (task.impact === 'high' && (policy === 'disabled' || policy === 'advisory')) return 'automatic';
  return policy;
}

export function requiresReview(task, policy) {
  if (task.origin === 'reviewer-gate' || task.taskType === 'review') return false;
  const effective = effectiveReviewPolicy(task, policy);
  return effective === 'mandatory' || (effective === 'automatic' && (task.impact === 'high' || task.capabilities.includes('security')));
}

function reviewError(task, policy) {
  if (!requiresReview(task, policy)) return null;
  if (!task.reviewer || !text(task.reviewer.agent)) return 'review-required';
  if (task.reviewer.agent === task.dispatch?.agent) return 'reviewer-not-independent';
  if (task.reviewer.outcome !== 'accept') return 'review-rejected';
  if ((task.reviewer.findings || []).some((f) => f.severity === 'blocking' && f.resolved !== true)) return 'review-findings-unresolved';
  return null;
}

export function recordReview(plan, { taskId, agent, outcome, findings = [], at = null } = {}) {
  const next = clone(normalizePlan(plan, { now: at || Date.now() }));
  const task = next.tasks.find((row) => row.id === taskId);
  if (!task) return { ok: false, error: 'task-unknown', plan: next };
  if (!text(agent)) return { ok: false, error: 'reviewer-required', plan: next };
  if (!['accept', 'reject'].includes(outcome)) return { ok: false, error: 'invalid-review-outcome', plan: next };
  if (!Array.isArray(findings)) return { ok: false, error: 'invalid-review-findings', plan: next };
  task.reviewer = { agent: text(agent, 120), outcome, findings: clone(findings), at: iso(at || Date.now()) };
  return { ok: true, plan: next, task };
}

export function validatePlan(plan, { workers = null, fleet = null, policy = {}, reviewerPolicy = 'automatic', now = Date.now() } = {}) {
  const p = plan && typeof plan === 'object' ? normalizePlan(plan, { now }) : null;
  if (Array.isArray(workers) && Array.isArray(fleet?.lanes)) {
    workers = workers.map((worker) => {
      const lane = fleet.lanes.find((lane) => (lane.agent || lane.id) === worker.id && (!worker.lane || lane.lane === worker.lane));
      return lane ? { ...worker, capabilities: lane.capabilities, generalist: lane.generalist === true, model: lane.model, liveModel: worker.liveModel ?? worker.capacity?.liveModel ?? null, verifiedAt: lane.verifiedAt, staleReason: lane.staleReason, freshnessDays: fleet.policy?.freshnessDays ?? worker.freshnessDays } : worker;
    });
  }
  const blocking = [];
  const advisory = [];
  const { coordinators, error: coordinatorError } = resolveCoordinators({ coordinators: policy?.coordinators ?? fleet?.policy?.coordinators });
  if (coordinatorError) blocking.push(finding('invalid-coordinators', coordinatorError));
  if (nonWorkerLanes(fleet?.lanes) || nonWorkerLanes(workers)) blocking.push(finding('invalid-coordinators', 'hermes and jev are non-worker coordinators and cannot have worker lanes'));
  if (!p) {
    return { ok: false, state: 'blocked', findings: [finding('plan-missing', 'no plan record was supplied', { source: 'hermes' })], blocking: [finding('plan-missing', 'no plan record was supplied', { source: 'hermes' })], advisory: [], assignments: {}, requires: ['plan'] };
  }
  if (p.state === 'cancelled') blocking.push(finding('plan-cancelled', 'the plan is cancelled; cancellation prevents further dispatch'));
  if (p.state === 'accepted') blocking.push(finding('plan-accepted', 'the plan is already accepted; start a new plan for new work'));
  if (!p.objective) blocking.push(finding('objective-missing', 'the plan has no objective'));
  if (!p.outcome) advisory.push(finding('outcome-missing', 'record the intended user-visible outcome', { severity: 'advisory' }));
  if (!p.tasks.length) blocking.push(finding('tasks-missing', 'the plan has no executable tasks'));
  if (!p.stopping.length) advisory.push(finding('stopping-missing', 'record the completion and stopping conditions', { severity: 'advisory' }));

  const ids = p.tasks.map((task) => task.id);
  const dup = duplicates(ids);
  if (dup.length) blocking.push(finding('task-id-duplicate', `duplicate task ids: ${dup.join(', ')}`));
  const byId = new Map(p.tasks.filter((task) => task.id).map((task) => [task.id, task]));

  for (const task of p.tasks) {
    const label = task.id || '(unnamed task)';
    const review = task.dispatch ? reviewError(task, reviewerPolicy) : null;
    if (review) blocking.push(finding(review, `${label} requires an independent accepted review with no unresolved blocking findings`, { taskId: task.id }));
    if (!task.id) blocking.push(finding('task-id-missing', 'every executable task needs a stable id', { taskId: null }));
    if (!task.objective) blocking.push(finding('task-objective-missing', `${label} has no objective`, { taskId: task.id ?? null }));
    if (!task.files.length) blocking.push(finding('files-missing', `${label} has no Files: allowlist`, { taskId: task.id ?? null }));
    if (!task.acceptance.length) blocking.push(finding('acceptance-missing', `${label} has no acceptance criteria`, { taskId: task.id ?? null }));
    if (!task.verify) blocking.push(finding('verify-missing', `${label} has no verification command`, { taskId: task.id ?? null }));
    if (!task.capabilities.length && !task.taskType) blocking.push(finding('capabilities-missing', `${label} states no required capabilities or task type`, { taskId: task.id ?? null }));
    if (task.state === 'awaiting-orchestrator') blocking.push(finding('failure-awaiting-decision', `${label} has a confirmed failure awaiting an Orchestrator recovery decision`, { taskId: task.id ?? null }));
    if (task.state === 'needs-revision') blocking.push(finding('task-needs-revision', `${label} is paused for a plan amendment`, { taskId: task.id ?? null }));
    if (task.state === 'blocked') blocking.push(finding('task-blocked', `${label} is blocked by a dependency or shared blocker`, { taskId: task.id ?? null }));
    if (task.revalidationRequired === true) blocking.push(finding('revalidation-pending', `${label} needs Hermes revalidation before another dispatch`, { taskId: task.id ?? null }));
    if (task.verificationFeasible === false) blocking.push(finding('verification-infeasible', `${label} cannot be verified in the intended environment`, { taskId: task.id ?? null }));
    for (const dep of task.dependsOn) {
      if (!byId.has(dep)) blocking.push(finding('dependency-missing', `${label} depends on unknown task ${dep}`, { taskId: task.id ?? null }));
    }
    if (taskAssessmentRequired(task, p)) {
      const assessment = validTaskAssessment(task, p);
      if (!assessment.ok) blocking.push(finding('assessment-required', `${label}: ${assessment.reason}`, { taskId: task.id ?? null, source: 'jev' }));
    }
  }
  // Task types must be known and fit the files touched (PRD T8, R1: delegate by capability, not habit).
  for (const lint of lintTaskTypes(p.tasks)) {
    (lint.severity === 'blocking' ? blocking : advisory).push(finding(lint.code, lint.detail, { severity: lint.severity, taskId: lint.taskId }));
  }

  const cycles = dependencyCycles(p.tasks);
  if (cycles.length) blocking.push(finding('dependency-cycle', `dependency cycle involves ${cycles.join(', ')}`));
  const conflicts = fileConflicts(p.tasks);
  for (const conflict of conflicts) {
    blocking.push(finding('file-conflict', `tasks ${conflict.a} and ${conflict.b} overlap on ${conflict.files.join(', ')} without a dependency ordering`, { taskId: conflict.a }));
  }
  for (const prior of (p.findings || [])) {
    if (prior.revision === p.revision && prior.severity === 'blocking' && !prior.resolved) {
      blocking.push(finding(prior.code, `unresolved blocking finding: ${prior.detail}`, { taskId: prior.taskId, source: prior.source }));
    }
  }
  if (policy && policy.verificationFeasible === false) blocking.push(finding('verification-infeasible', 'the policy or environment reports verification is not feasible'));

  const assignments = {};
  if (fleet) {
    if (fleet.ok === false) blocking.push(finding('fleet-unreadable', `project fleet.json cannot be read: ${fleet.error || 'unknown error'}`));
    else if (fleet.assignmentSource && fleet.assignmentSource !== 'local') blocking.push(finding('fleet-snapshot', 'assignment did not come from the project checkout'));
    else if (Array.isArray(fleet.lanes) && fleet.lanes.length === 0) blocking.push(finding('no-lanes', 'no worker lane is assigned in this project; nothing here is dispatchable'));
  }
  if (Array.isArray(workers) && p.tasks.length) {
    if (!workers.length) blocking.push(finding('no-workers', 'no worker is available or assigned for this plan'));
    for (const task of p.tasks) {
      const freshnessOptions = { now, coordinators, freshnessDays: policy?.freshnessDays ?? fleet?.policy?.freshnessDays };
      const stale = workers.filter((worker) => workerEligible(worker, { ...task, impact: 'routine' }, freshnessOptions))
        .map((worker) => ({ worker, freshness: laneFreshness(worker, { ...freshnessOptions, freshnessDays: freshnessOptions.freshnessDays ?? worker.freshnessDays, liveModel: worker.liveModel ?? worker.capacity?.liveModel }) }))
        .filter((row) => row.freshness.stale);
      const staleDetail = stale.map(({ worker, freshness }) => `lane "${worker.lane || worker.id}" (${worker.id}): ${[...freshness.reasons, worker.staleReason].filter(Boolean).join('; ')}`).join('; ');
      const assignment = assignmentForTask(task, workers, freshnessOptions);
      if (stale.length) advisory.push(finding('lane-stale', staleDetail, { severity: 'advisory', taskId: task.id }));
      assignments[task.id || `task-${task.index + 1}`] = assignment;
      if (assignment.status === 'unassigned') {
        const undeclared = (fleet?.lanes || workers).some((lane) => lane.generalist !== true && !list(lane.capabilities ?? lane.capability).length);
        blocking.push(finding('no-eligible-lane', `${task.id || '(unnamed task)'} has no eligible lane for ${(task.capabilities || []).join(', ') || task.taskType || 'the stated work'}${undeclared ? '; undeclared non-generalist lanes are ineligible' : ''}${staleDetail ? ': ' + staleDetail : ''}`, { taskId: task.id ?? null }));
      } else if (assignment.status === 'queued') {
        advisory.push(finding('assignment-queued', `${task.id || '(unnamed task)'} is qualified but ${assignment.agent} is busy; queued rather than reassigned`, { severity: 'advisory', taskId: task.id ?? null }));
      }
    }
  }

  const review = decisionReviewState(p);
  let state = 'ready';
  if (blocking.length) state = 'needs-revision';
  else if (review.required && !review.satisfied) state = 'decision-review';

  const all = [...blocking, ...advisory];
  return {
    ok: blocking.length === 0,
    state,
    findings: all,
    blocking,
    advisory,
    assignments,
    decisionReview: review,
    requires: [
      ...(blocking.length ? ['revision'] : []),
      ...(review.required && !review.satisfied ? ['jev-decision-review'] : []),
      ...(blocking.length || (review.required && !review.satisfied) ? [] : ['execution-authorization'])
    ],
    checkedAt: iso(now)
  };
}

/* ---------- lifecycle transitions ------------------------------------------------------------ */

export function draftPlan(input = {}, { now = Date.now() } = {}) {
  const plan = normalizePlan(input, { now });
  plan.revision = Math.max(1, Math.floor(number(input.revision, 1)));
  plan.state = ['clarifying', 'planning'].includes(input.state) ? input.state : 'draft';
  plan.authorization = null;
  plan.findings = [];
  plan.updatedAt = iso(now);
  return plan;
}

// Preparation is recorded, not implied. Clarifying and planning are real
// states so the dashboard never has to guess whether the Orchestrator is
// still shaping the objective or writing the plan.
export function startPreparation(plan, { phase = 'clarifying', at = null } = {}) {
  const next = clone(normalizePlan(plan, { now: at || Date.now() }));
  if (next.state === 'cancelled' || next.state === 'accepted') return { ok: false, error: 'plan-terminal', plan: next };
  if (!['clarifying', 'planning'].includes(phase)) return { ok: false, error: 'invalid-preparation-phase', allowed: ['clarifying', 'planning'], plan: next };
  next.state = phase;
  next.authorization = null;
  next.updatedAt = iso(at || Date.now());
  return { ok: true, plan: next };
}

export function recordSkillUse(plan, {
  skill, source = null, taskId = null, artifact = null, findings = [], verification = [], status = 'used', at = null
} = {}) {
  const next = clone(normalizePlan(plan, { now: at || Date.now() }));
  const name = text(skill, 160);
  if (!name) return { ok: false, error: 'skill-required', plan: next };
  next.skillUses = [...next.skillUses, {
    skill: name,
    source: text(source, 300) || null,
    taskId: text(taskId, 120) || null,
    artifact: text(artifact, 1000) || null,
    findings: list(findings),
    verification: list(verification),
    status: text(status, 40) || 'used',
    at: iso(at || Date.now())
  }];
  next.updatedAt = iso(at || Date.now());
  return { ok: true, plan: next };
}

export function submitPlan(plan, { now = Date.now() } = {}) {
  const next = clone(normalizePlan(plan, { now }));
  if (next.state === 'cancelled') return { ok: false, error: 'plan-cancelled', plan: next };
  if (next.state === 'accepted') return { ok: false, error: 'plan-accepted', plan: next };
  next.state = 'validating';
  next.authorization = null;
  next.findings = [];
  next.updatedAt = iso(now);
  return { ok: true, plan: next };
}

export function applyValidation(plan, validation = {}, { now = Date.now() } = {}) {
  const next = clone(normalizePlan(plan, { now }));
  const findings = (validation.findings || []).map((f) => normalizeFinding({ ...f, revision: next.revision }, next.revision));
  next.findings = findings;
  const assignments = validation.assignments && typeof validation.assignments === 'object' ? validation.assignments : {};
  next.tasks = next.tasks.map((task) => {
    const assignment = assignments[task.id];
    return assignment ? { ...task, assignment } : task;
  });
  next.state = PLAN_STATES.includes(validation.state) ? validation.state : (validation.ok ? 'ready' : 'needs-revision');
  next.updatedAt = iso(now);
  return next;
}

export function recordDecisionReview(plan, assessment = {}, { now = Date.now() } = {}) {
  const next = clone(normalizePlan(plan, { now }));
  const row = normalizeAssessment({ ...assessment, taskId: assessment.taskId ?? null, revision: next.revision, at: assessment.at || now }, next.revision);
  next.assessments = [...next.assessments.filter((a) => !(a.taskId == null && a.source === row.source)), row];
  next.updatedAt = iso(now);
  if (next.state === 'decision-review' || next.state === 'validating') {
    const review = decisionReviewState(next);
    next.state = review.satisfied ? 'ready' : next.state;
  }
  return next;
}

export function planNeedsHumanApproval(plan = {}) {
  const p = plan || {};
  if (p.authorization && p.authorization.revision === p.revision) return { required: false, reason: 'existing authorization covers this revision' };
  if (p.humanApprovalRequired === true) return { required: true, reason: 'the plan is marked as requiring human approval' };
  if (p.scope && p.scope.newScope === true) return { required: true, reason: 'the plan needs new scope beyond the authorized objective' };
  if (p.scope && p.scope.authorizedBy) return { required: false, reason: `existing authorization: ${p.scope.authorizedBy}` };
  return { required: false, reason: 'bounded work within the existing objective' };
}

export function authorizePlan(plan, {
  by = 'claude', authority = 'orchestrator', revision = null, scope = null, humanApproval = false, at = null
} = {}) {
  const next = clone(normalizePlan(plan, { now: at || Date.now() }));
  if (!PLAN_STATES.includes(next.state)) return { ok: false, error: 'invalid-plan-state', plan: next };
  if (next.state === 'cancelled') return { ok: false, error: 'plan-cancelled', plan: next };
  const requested = revision == null ? next.revision : Math.max(1, Math.floor(number(revision, next.revision)));
  if (requested !== next.revision) return { ok: false, error: 'stale-revision', detail: `requested revision ${requested}, current revision ${next.revision}`, plan: next };
  if (next.state === 'draft' || next.state === 'validating') return { ok: false, error: 'plan-not-validated', detail: 'submit the plan to Hermes validation before authorizing execution', plan: next };
  if (next.state === 'needs-revision' || next.state === 'blocked') return { ok: false, error: 'plan-not-ready', detail: 'resolve blocking findings before authorizing execution', plan: next };
  if (next.state === 'decision-review') return { ok: false, error: 'decision-review-required', detail: 'required JEV decision review is not complete', plan: next };
  if (next.authorization && next.authorization.revision === next.revision) {
    return { ok: true, duplicate: true, plan: next, authorization: next.authorization, detail: 'this revision is already authorized; no second execution is created' };
  }
  const human = planNeedsHumanApproval(next);
  if (human.required && humanApproval !== true) {
    return { ok: false, error: 'human-approval-required', detail: human.reason, requires: ['human-approval'], plan: next };
  }
  next.authorization = {
    by: text(by, 80) || 'claude',
    authority: text(authority, 160) || 'orchestrator',
    revision: next.revision,
    at: iso(at || Date.now()),
    scope: list(scope).length ? list(scope) : next.scope.in,
    humanApproval: humanApproval === true
  };
  next.state = 'authorized';
  next.updatedAt = iso(at || Date.now());
  return { ok: true, duplicate: false, plan: next, authorization: next.authorization };
}

export function finalizePlan(plan, validation = null, { authorization = null, by = 'claude', authority = 'orchestrator', humanApproval = false, at = null } = {}) {
  let next = clone(normalizePlan(plan, { now: at || Date.now() }));
  if (validation) next = applyValidation(next, validation, { now: at || Date.now() });
  const review = decisionReviewState(next);
  if (next.state === 'needs-revision' || next.state === 'blocked') {
    return { ok: false, ready: false, plan: next, reasons: ['blocking findings remain'], requires: ['revision'] };
  }
  if (review.required && !review.satisfied) {
    next.state = 'decision-review';
    return { ok: true, ready: false, plan: next, reasons: review.reasons, requires: ['jev-decision-review'] };
  }
  next.state = 'ready';
  const human = planNeedsHumanApproval(next);
  if (human.required && humanApproval !== true && !(authorization && authorization.humanApproval === true)) {
    return { ok: true, ready: false, plan: next, reasons: [human.reason], requires: ['human-approval'] };
  }
  if (authorization || (next.authorization && next.authorization.revision === next.revision)) {
    const authorized = authorizePlan(next, {
      by: (authorization && authorization.by) || by,
      authority: (authorization && authorization.authority) || authority,
      revision: next.revision,
      scope: authorization && authorization.scope,
      humanApproval: humanApproval === true || !!(authorization && authorization.humanApproval)
    });
    if (!authorized.ok) return { ok: false, ready: false, plan: authorized.plan || next, reasons: [authorized.detail || authorized.error], requires: authorized.requires || [] };
    next = authorized.plan;
  }
  return {
    ok: true,
    ready: true,
    authorized: !!(next.authorization && next.authorization.revision === next.revision),
    plan: next,
    requires: next.authorization ? [] : ['execution-authorization']
  };
}

/* ---------- dispatch gate ------------------------------------------------------------------- */

function blockedGate(plan, code, detail, extra = {}) {
  return {
    ok: false,
    dispatch: false,
    duplicate: false,
    planId: plan ? plan.id : null,
    revision: plan ? plan.revision : null,
    taskId: extra.taskId == null ? null : extra.taskId,
    blockers: [{ code, detail, ...(extra.blocker || {}) }],
    advisory: extra.advisory || [],
    requires: extra.requires || ['orchestrator-decision']
  };
}

// The single gate every dispatch path must call. A draft never dispatches, an
// obsolete revision never launches a task, cancellation wins over everything,
// and an already-dispatched task is a no-op rather than a second execution.
export function dispatchGate(plan, {
  taskId = null, revision = null, workers = null, at = null, policy = {}
} = {}) {
  const now = at || Date.now();
  if (!plan) return blockedGate(null, 'plan-missing', 'no plan record; a compact task needs no plan, but a plan dispatch does', { taskId });
  const p = clone(normalizePlan(plan, { now: at || Date.now() }));
  if (p.state === 'cancelled') return blockedGate(p, 'plan-cancelled', 'the plan is cancelled; cancellation prevents further dispatch', { taskId, requires: ['operator-restart'] });
  const requested = revision == null ? p.revision : Math.max(1, Math.floor(number(revision, p.revision)));
  if (requested !== p.revision) return blockedGate(p, 'stale-revision', `requested revision ${requested}, current revision ${p.revision}; drafts and obsolete revisions cannot launch tasks`, { taskId });
  if (p.state === 'draft' || p.state === 'clarifying' || p.state === 'planning') return blockedGate(p, 'plan-draft', `plans in ${p.state} cannot dispatch; finish preparation and submit the plan for Hermes validation`, { taskId });
  if (p.state === 'validating') return blockedGate(p, 'plan-validating', 'the plan is still under Hermes validation', { taskId, requires: ['plan-validation'] });
  if (p.state === 'needs-revision' || p.state === 'blocked') return blockedGate(p, 'plan-needs-revision', 'the plan has unresolved blocking findings', { taskId, requires: ['revision'] });
  if (p.state === 'decision-review') return blockedGate(p, 'decision-review-required', 'required JEV decision review is not complete', { taskId, requires: ['jev-decision-review'] });
  if (p.state === 'accepted') return blockedGate(p, 'plan-accepted', 'the plan is accepted; start a new plan for new work', { taskId });
  if (!['ready', 'authorized', 'executing', 'verifying'].includes(p.state)) return blockedGate(p, 'plan-not-ready', `plan state ${p.state} cannot dispatch`, { taskId });
  if (!p.authorization || p.authorization.revision !== p.revision) return blockedGate(p, 'authorization-missing', 'the current revision has no recorded execution authorization', { taskId, requires: ['execution-authorization'] });
  const unresolved = (p.findings || []).filter((f) => f.revision === p.revision && f.severity === 'blocking' && !f.resolved);
  if (unresolved.length) return blockedGate(p, 'blocking-findings', `${unresolved.length} blocking finding(s) remain unresolved`, { taskId, blocker: { findings: unresolved.map((f) => f.code) }, requires: ['revision'] });

  const task = p.tasks.find((row) => row.id === taskId);
  if (!task) return blockedGate(p, 'task-unknown', `task ${taskId || '(missing)'} is not in plan revision ${p.revision}`, { taskId });
  if (task.state === 'cancelled') return blockedGate(p, 'task-cancelled', `task ${task.id} is cancelled`, { taskId });
  if (['dispatched', 'running', 'verifying', 'accepted'].includes(task.state)) {
    return {
      ...blockedGate(p, 'already-dispatched', `task ${task.id} is already ${task.state}; duplicate authorization does not create a second execution`, { taskId, requires: [] }),
      duplicate: true,
      attempt: task.attempt
    };
  }
  if (task.state === 'needs-revision') return blockedGate(p, 'task-needs-revision', `task ${task.id} is paused for a plan amendment`, { taskId, requires: ['revision'] });
  if (task.state === 'awaiting-orchestrator' || task.state === 'awaiting-human') return blockedGate(p, 'task-awaiting-decision', `task ${task.id} is awaiting a decision; Hermes cannot retry or replace it on its own`, { taskId });
  if (task.state === 'blocked') return blockedGate(p, 'task-blocked', `task ${task.id} is blocked`, { taskId });
  if (task.revalidationRequired) return blockedGate(p, 'revalidation-pending', `task ${task.id} needs Hermes revalidation after the recovery decision`, { taskId });
  if (!task.files.length || !task.acceptance.length || !task.verify) return blockedGate(p, 'task-brief-incomplete', `task ${task.id} has no executable brief (Files, acceptance, verify)`, { taskId, requires: ['revision'] });

  const byId = new Map(p.tasks.map((row) => [row.id, row]));
  const pending = (task.dependsOn || []).filter((dep) => {
    const row = byId.get(dep);
    return !row || (row.state !== 'accepted' && !(task.origin === 'reviewer-gate' && row.state === 'verifying'));
  });
  if (pending.length) return blockedGate(p, 'dependency-pending', `task ${task.id} waits for ${pending.join(', ')}`, { taskId, requires: ['dependency'] });

  const activeConflicts = p.tasks.filter((row) =>
    row.id !== task.id
    && ['dispatched', 'running', 'verifying'].includes(row.state)
    && !dependsTransitively(task, row.id, byId)
    && !dependsTransitively(row, task.id, byId)
    && fileOverlap(task.files, row.files)
  );
  if (activeConflicts.length) {
    return blockedGate(p, 'workspace-conflict', `task ${task.id} overlaps active task(s) ${activeConflicts.map((row) => row.id).join(', ')}`, { taskId, requires: ['wait-for-workspace'] });
  }

  if (taskAssessmentRequired(task, p)) {
    const assessment = validTaskAssessment(task, p);
    if (!assessment.ok) return blockedGate(p, 'assessment-required', `task ${task.id}: ${assessment.reason}`, { taskId, requires: ['jev-assessment'] });
  }

  let assignment = task.assignment || null;
  const { coordinators, error: coordinatorError } = resolveCoordinators(policy);
  if (coordinatorError || nonWorkerLanes(workers)) return blockedGate(p, 'invalid-coordinators', coordinatorError || 'hermes and jev cannot have worker lanes', { taskId });
  if (Array.isArray(workers)) {
    assignment = assignmentForTask(task, workers, { now, coordinators, policy, freshnessDays: policy?.freshnessDays });
    if (assignment.status === 'unassigned') return blockedGate(p, 'no-eligible-lane', `task ${task.id} has no eligible lane: ${workers.map((w) => 'lane ' + (w.lane || w.id) + ': ' + laneFreshness(w, { now, liveModel: w.liveModel ?? w.capacity?.liveModel, freshnessDays: policy.freshnessDays ?? w.freshnessDays }).reasons.join('; ')).join('; ')}`, { taskId, requires: ['worker'] });
    if (assignment.status === 'queued') {
      return {
        ...blockedGate(p, 'assignment-queued', `task ${task.id} is qualified but ${assignment.agent} is busy; queued`, { taskId, requires: ['wait-for-capacity'] }),
        queue: true,
        assignment
      };
    }
  }

  if (assignment?.agent && (NON_WORKER_COORDINATORS.includes(assignment.agent) || coordinators.has(assignment.agent))) {
    return blockedGate(p, 'no-eligible-lane', `task ${task.id} is assigned to excluded coordinator ${assignment.agent}`, { taskId, requires: ['worker'] });
  }

  return {
    ok: true,
    dispatch: true,
    duplicate: false,
    planId: p.id,
    revision: p.revision,
    taskId: task.id,
    task,
    assignment,
    authorization: p.authorization,
    advisory: [
      ...(p.findings || []).filter((f) => f.revision === p.revision && f.severity === 'advisory' && !f.resolved),
      ...(Array.isArray(workers) ? workers.filter((w) => w.id === assignment?.agent && w.lane === assignment?.lane)
        .flatMap((w) => {
          const freshness = laneFreshness(w, { now, liveModel: w.liveModel ?? w.capacity?.liveModel, freshnessDays: policy.freshnessDays ?? w.freshnessDays });
          return freshness.stale ? [finding('lane-stale', `lane "${w.lane || w.id}": ${freshness.reasons.join('; ')}`, { severity: 'advisory', taskId })] : [];
        }) : [])
    ]
  };
}

export function markDispatched(plan, {
  taskId, agent = null, model = null, attemptId = null, at = null, reviewerPolicy = 'automatic'
} = {}) {
  const next = clone(normalizePlan(plan, { now: at || Date.now() }));
  if (next.state === 'cancelled') return { ok: false, error: 'plan-cancelled', plan: next };
  const task = next.tasks.find((row) => row.id === taskId);
  if (!task) return { ok: false, error: 'task-unknown', plan: next };
  if (['dispatched', 'running', 'verifying', 'accepted'].includes(task.state)) {
    return { ok: true, duplicate: true, changed: false, plan: next, task };
  }
  if (!next.authorization || next.authorization.revision !== next.revision) return { ok: false, error: 'authorization-missing', plan: next };
  if (next.findings.some((f) => f.revision === next.revision && f.severity === 'blocking' && !f.resolved)) return { ok: false, error: 'blocking-findings', plan: next };
  const dispatchedAt = iso(at || Date.now());
  task.state = 'dispatched';
  task.attempt += 1;
  task.dispatch = {
    agent: agent || (task.assignment && task.assignment.agent) || null,
    model: model || (task.assignment && task.assignment.model) || null,
    attemptId: attemptId || null,
    revision: next.revision,
    at: dispatchedAt
  };
  // A review belongs to the previous attempt.
  task.reviewer = null;
  if (requiresReview(task, reviewerPolicy)) {
    const reviewerId = `review:${task.id}`;
    const reviewTask = next.tasks.find((row) => row.id === reviewerId);
    if (!reviewTask) {
      next.tasks.push(normalizeTask({
        id: reviewerId, objective: `Independently review ${task.id}: ${task.objective}`,
        taskType: 'review', capabilities: ['review'], impact: 'routine',
        dependsOn: [task.id], origin: 'reviewer-gate', files: task.files,
        acceptance: ['Record an independent review outcome and findings for ' + task.id],
        verify: task.verify
      }, next.tasks.length));
    } else if (reviewTask.origin === 'reviewer-gate') {
      reviewTask.state = 'queued';
      reviewTask.dispatch = null;
      reviewTask.result = null;
      reviewTask.reviewer = null;
      reviewTask.failure = null;
      reviewTask.revalidationRequired = false;
      reviewTask.previousState = null;
    }
  }
  next.state = ['ready', 'authorized'].includes(next.state) ? 'executing' : next.state;
  next.execution = { ...(next.execution || {}), startedAt: (next.execution && next.execution.startedAt) || dispatchedAt };
  next.updatedAt = dispatchedAt;
  return { ok: true, duplicate: false, changed: true, plan: next, task };
}

export function markRunning(plan, { taskId, at = null } = {}) {
  return updateTask(plan, taskId, (task) => ({
    ...task,
    state: ['dispatched', 'running'].includes(task.state) ? 'running' : task.state
  }), at);
}

export function markVerifying(plan, { taskId, at = null } = {}) {
  const result = updateTask(plan, taskId, (task) => ({
    ...task,
    state: ['dispatched', 'running', 'verifying'].includes(task.state) ? 'verifying' : task.state
  }), at);
  if (result.plan) result.plan.state = 'verifying';
  return result;
}

export function markTaskAccepted(plan, { taskId, result = null, reviewerPolicy = 'automatic', at = null } = {}) {
  const next = clone(normalizePlan(plan, { now: at || Date.now() }));
  const task = next.tasks.find((row) => row.id === taskId);
  if (!task) return { ok: false, error: 'task-unknown', plan: next };
  const review = reviewError(task, reviewerPolicy);
  if (review) return { ok: false, error: review, plan: next };
  task.state = 'accepted';
  task.result = result == null ? task.result : clone(result);
  task.paused = false;
  task.revalidationRequired = false;
  next.updatedAt = iso(at || Date.now());
  if (next.tasks.length && next.tasks.every((row) => row.state === 'accepted')) next.state = 'verifying';
  return { ok: true, plan: next, task };
}

export function acceptPlan(plan, { by = 'claude', result = null, at = null } = {}) {
  const next = clone(normalizePlan(plan, { now: at || Date.now() }));
  if (next.state === 'cancelled') return { ok: false, error: 'plan-cancelled', plan: next };
  if (next.tasks.some((task) => task.state !== 'accepted')) {
    return { ok: false, error: 'tasks-not-accepted', detail: 'every task must be accepted before the plan is accepted', plan: next };
  }
  next.state = 'accepted';
  next.accepted = { by: text(by, 80) || 'claude', at: iso(at || Date.now()), result: result == null ? null : clone(result) };
  next.updatedAt = iso(at || Date.now());
  return { ok: true, plan: next };
}

function updateTask(plan, taskId, fn, at) {
  const next = clone(normalizePlan(plan, { now: at || Date.now() }));
  const task = next.tasks.find((row) => row.id === taskId);
  if (!task) return { ok: false, error: 'task-unknown', plan: next };
  next.tasks = next.tasks.map((row) => (row.id === taskId ? fn(row) : row));
  next.updatedAt = iso(at || Date.now());
  return { ok: true, plan: next, task: next.tasks.find((row) => row.id === taskId) };
}

/* ---------- failure, recovery and amendment ------------------------------------------------- */

export function recordFailure(plan, {
  taskId, summary = '', evidence = [], agent = null, stopped = false, at = null
} = {}) {
  const next = clone(normalizePlan(plan, { now: at || Date.now() }));
  if (next.state === 'cancelled') return { ok: false, error: 'plan-cancelled', plan: next };
  if (!stopped) return { ok: false, error: 'execution_not_confirmed_stopped', detail: 'confirm the attempt stopped or is isolated before reporting a failure', plan: next };
  const task = next.tasks.find((row) => row.id === taskId);
  if (!task) return { ok: false, error: 'task-unknown', plan: next };
  if (!['dispatched', 'running', 'verifying'].includes(task.state)) return { ok: false, error: 'task-not-active', plan: next };
  task.state = 'awaiting-orchestrator';
  task.failure = {
    at: iso(at || Date.now()),
    agent: agent || (task.dispatch && task.dispatch.agent) || null,
    summary: text(summary, 2000),
    evidence: list(evidence),
    attempt: task.attempt
  };
  task.recovery = null;
  next.failure = clone(task.failure);
  next.updatedAt = iso(at || Date.now());
  return {
    ok: true,
    plan: next,
    task,
    decisionRequired: true,
    authority: 'orchestrator',
    requires: ['orchestrator-decision'],
    detail: 'failure preserved; Hermes must not retry or replace the worker until the Orchestrator decides'
  };
}

export function authorizeRecovery(plan, {
  taskId, decision = null, by = 'claude', note = '', excludeAgents = [], revalidate = true, at = null
} = {}) {
  const next = clone(normalizePlan(plan, { now: at || Date.now() }));
  const task = next.tasks.find((row) => row.id === taskId);
  if (!task) return { ok: false, error: 'task-unknown', plan: next };
  if (next.state === 'cancelled') return { ok: false, error: 'plan-cancelled', plan: next };
  if (!RECOVERY_DECISIONS.has(decision)) return { ok: false, error: 'invalid-recovery-decision', allowed: [...RECOVERY_DECISIONS], plan: next };
  // Authorization may have persisted before the replacement job was saved.
  // Resume that same decision without resetting an active or completed task.
  if (task.state === 'ready' && task.recovery?.failedAttempt === task.attempt
    && task.recovery.decision === decision && task.recovery.by === (text(by, 80) || 'claude')
    && JSON.stringify(task.recovery.excludeAgents) === JSON.stringify(list(excludeAgents))) {
    return { ok: true, duplicate: true, plan: next, task, revalidationRequired: task.revalidationRequired,
      requires: task.revalidationRequired ? ['hermes-revalidation'] : [] };
  }
  if (task.state !== 'awaiting-orchestrator' || !task.failure || task.failure.attempt !== task.attempt) {
    return { ok: false, error: 'task-not-awaiting-recovery', plan: next };
  }
  const record = {
    at: iso(at || Date.now()),
    by: text(by, 80) || 'claude',
    decision,
    note: text(note, 1000),
    excludeAgents: list(excludeAgents),
    failedAttempt: task.failure ? task.failure.attempt : null
  };
  task.recovery = record;
  if (decision === 'cancel') task.state = 'cancelled';
  else if (decision === 'defer') task.state = 'blocked';
  else if (decision === 'escalate') task.state = 'awaiting-human';
  else {
    task.state = 'ready';
    task.revalidationRequired = revalidate !== false;
    task.previousState = task.failure ? 'awaiting-orchestrator' : task.previousState;
  }
  next.updatedAt = iso(at || Date.now());
  return {
    ok: true,
    plan: next,
    task,
    decisionRequired: false,
    revalidationRequired: task.revalidationRequired,
    requires: task.revalidationRequired ? ['hermes-revalidation'] : []
  };
}

export function recordRevalidation(plan, { taskId, assessment = null, at = null } = {}) {
  const next = clone(normalizePlan(plan, { now: at || Date.now() }));
  const task = next.tasks.find((row) => row.id === taskId);
  if (!task) return { ok: false, error: 'task-unknown', plan: next };
  if (!assessment || (assessment.revision != null && Number(assessment.revision) !== next.revision)) {
    return { ok: false, error: 'revalidation-assessment-required', plan: next };
  }
  const recorded = recordTaskAssessment(next, { taskId, assessment, at });
  if (!validTaskAssessment(recorded.task, recorded.plan).ok) return { ok: false, error: 'revalidation-assessment-invalid', plan: next };
  recorded.task.revalidationRequired = false;
  return recorded;
}

// Hermes records the assessment it actually obtained on the plan task. This is
// evidence, not permission: the dispatch gate still checks revision, state and
// authorization.
export function recordTaskAssessment(plan, { taskId, assessment = null, at = null } = {}) {
  const next = clone(normalizePlan(plan, { now: at || Date.now() }));
  const task = next.tasks.find((row) => row.id === taskId);
  if (!task) return { ok: false, error: 'task-unknown', plan: next };
  if (assessment) {
    task.assessment = normalizeAssessment({ ...assessment, taskId, revision: next.revision, at: at || Date.now() }, next.revision);
    next.assessments = [...next.assessments.filter((row) => !(row.taskId === taskId && row.revision === next.revision)), task.assessment];
  }
  next.updatedAt = iso(at || Date.now());
  return { ok: true, plan: next, task };
}

// A plan may evolve as evidence arrives. A revision bump preserves completed
// tasks and isolates the tasks whose assumptions changed; dependants of an
// affected task are blocked until the Orchestrator revises them.
export function amendPlan(plan, patch = {}, {
  reason = '', affectedTaskIds = [], at = null
} = {}) {
  const base = normalizePlan(plan, { now: at || Date.now() });
  if (base.state === 'cancelled') return { ok: false, error: 'plan-cancelled', plan: base };
  const affected = new Set(list(affectedTaskIds));
  if (!affected.size) return { ok: false, error: 'affected-tasks-required', detail: 'an amendment must name the tasks whose assumption changed', plan: base };
  const known = new Set(base.tasks.map((task) => task.id));
  const unknown = [...affected].filter((id) => !known.has(id));
  if (unknown.length) return { ok: false, error: 'affected-tasks-unknown', detail: `unknown task(s): ${unknown.join(', ')}`, plan: base };
  const source = { ...base, ...(patch && typeof patch === 'object' ? patch : {}) };
  source.id = base.id;
  source.revision = base.revision + 1;
  source.state = 'draft';
  source.authorization = null;
  source.findings = [];
  source.assessments = [];
  source.createdAt = base.createdAt;
  source.amendments = [
    ...base.amendments,
    {
      at: iso(at || Date.now()),
      reason: text(reason) || 'evidence changed',
      fromRevision: base.revision,
      toRevision: base.revision + 1,
      affectedTaskIds: [...affected],
      preservedCompleted: base.tasks.filter((task) => task.state === 'accepted').map((task) => task.id)
    }
  ];
  const affectedInNew = new Set();
  const byId = new Map((source.tasks || []).map((task) => [task.id, task]));
  source.tasks = (source.tasks || []).map((task) => {
    const prior = base.tasks.find((row) => row.id === task.id);
    if (!prior) return task;
    if (prior.state === 'accepted') {
      return { ...task, state: 'accepted', result: prior.result, dispatch: prior.dispatch, attempt: prior.attempt, failure: prior.failure, recovery: prior.recovery };
    }
    if (affected.has(task.id)) {
      affectedInNew.add(task.id);
      return {
        ...task,
        state: 'needs-revision',
        paused: true,
        previousState: prior.state,
        dispatch: prior.dispatch,
        attempt: prior.attempt,
        failure: prior.failure,
        recovery: prior.recovery
      };
    }
    return { ...task, state: prior.state, dispatch: prior.dispatch, attempt: prior.attempt, failure: prior.failure, recovery: prior.recovery };
  });
  // A task that depends on an affected task cannot proceed on the old assumption.
  let changed = true;
  while (changed) {
    changed = false;
    for (const task of source.tasks) {
      if (task.state === 'accepted' || task.state === 'needs-revision' || task.state === 'blocked') continue;
      if ((task.dependsOn || []).some((dep) => affectedInNew.has(dep) || byId.get(dep)?.state === 'needs-revision')) {
        task.state = 'blocked';
        task.paused = true;
        task.previousState = task.previousState || 'queued';
        affectedInNew.add(task.id);
        changed = true;
      }
    }
  }
  const next = normalizePlan(source, { now: at || Date.now() });
  next.state = 'needs-revision';
  next.updatedAt = iso(at || Date.now());
  return { ok: true, plan: next, revision: next.revision, affectedTaskIds: [...affected], paused: source.tasks.filter((task) => task.paused).map((task) => task.id) };
}

export function cancelPlan(plan, { by = 'claude', reason = '', at = null } = {}) {
  const next = clone(normalizePlan(plan, { now: at || Date.now() }));
  next.state = 'cancelled';
  next.cancelled = { by: text(by, 80) || 'claude', at: iso(at || Date.now()), reason: text(reason, 1000) || null };
  next.tasks = next.tasks.map((task) => (task.state === 'accepted' ? task : { ...task, state: 'cancelled', paused: false }));
  next.updatedAt = iso(at || Date.now());
  return { ok: true, plan: next };
}

/* ---------- summaries and persistence ------------------------------------------------------- */

export function planSummary(plan = {}) {
  const p = normalizePlan(plan);
  const blocking = p.findings.filter((f) => f.severity === 'blocking' && !f.resolved);
  const advisory = p.findings.filter((f) => f.severity === 'advisory' && !f.resolved);
  const tasks = p.tasks.map((task) => ({
    id: task.id,
    state: task.state,
    agent: (task.dispatch && task.dispatch.agent) || (task.assignment && task.assignment.agent) || null,
    attempt: task.attempt,
    dependsOn: task.dependsOn
  }));
  const count = (state) => tasks.filter((task) => task.state === state).length;
  return {
    id: p.id,
    revision: p.revision,
    state: p.state,
    stateLabel: PLAN_STATE_LABELS[p.state] || p.state,
    tone: PLAN_TONES[p.state] || 'idle',
    objective: p.objective,
    project: p.project,
    blocking,
    advisory,
    authorization: p.authorization,
    decisionReview: decisionReviewState(p),
    jev: jevAssessmentState(p),
    skillUses: p.skillUses.map((s) => ({ skill: s.skill, source: s.source, taskId: s.taskId, artifact: s.artifact, status: s.status, findings: s.findings, verification: s.verification })),
    tasks,
    counts: {
      tasks: tasks.length,
      queued: count('queued') + count('ready'),
      dispatched: count('dispatched'),
      running: count('running'),
      verifying: count('verifying'),
      accepted: count('accepted'),
      paused: count('needs-revision') + count('blocked'),
      awaitingDecision: count('awaiting-orchestrator') + count('awaiting-human'),
      cancelled: count('cancelled')
    },
    orchestratorLabel: ORCHESTRATOR_PLAN_LABELS[p.state] || p.state,
    hermesLabel: HERMES_PLAN_LABELS[p.state] || p.state
  };
}

export function defaultPlanStore() {
  return process.env.AGENT2MIND_PLANS || path.join(P.STATE_DIR, 'plans.jsonl');
}

function withLock(file, fn) {
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  for (let i = 0; i < 100; i += 1) {
    let fd;
    try { fd = fs.openSync(lock, 'wx', 0o600); }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 30000) fs.unlinkSync(lock); } catch {}
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      continue;
    }
    try { return fn(); } finally { try { fs.closeSync(fd); } catch {} try { fs.unlinkSync(lock); } catch {} }
  }
  throw new Error(`plan store is locked: ${lock}`);
}

export function createPlanStore({ file = defaultPlanStore() } = {}) {
  const readAll = () => {
    let raw = '';
    try { raw = fs.readFileSync(file, 'utf8'); } catch { return new Map(); }
    const plans = new Map();
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const plan = JSON.parse(line);
        if (!plan || !plan.id) continue;
        const current = plans.get(plan.id);
        if (!current || number(plan.revision, 0) >= number(current.revision, 0)) plans.set(plan.id, plan);
      } catch { /* a torn tail is ignored */ }
    }
    return plans;
  };
  const append = (plan) => {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.appendFileSync(file, JSON.stringify(plan) + '\n', { mode: 0o600 });
    try { fs.chmodSync(file, 0o600); } catch {}
    return plan;
  };
  const store = {
    file,
    list() { return [...readAll().values()]; },
    get(id) { return readAll().get(text(id, 160)) || null; },
    put(plan) {
      const normalized = normalizePlan(plan);
      return withLock(file, () => append(normalized));
    },
    draft(input = {}, options = {}) {
      const plan = draftPlan(input, options);
      return withLock(file, () => {
        const existing = readAll().get(plan.id);
        // Re-saving a plan is a new draft revision, never an edit under the
        // revision that was already validated or authorized.
        if (existing && plan.revision <= number(existing.revision, 0)) {
          plan.revision = number(existing.revision, 0) + 1;
          plan.authorization = null;
          plan.state = 'draft';
          plan.findings = [];
        }
        return append(plan);
      });
    },
    update(id, fn) {
      return withLock(file, () => {
        const current = readAll().get(text(id, 160));
        if (!current) return null;
        const result = fn(clone(current));
        if (!result) return null;
        const next = result.plan || result;
        return append(normalizePlan(next));
      });
    }
  };
  return store;
}
