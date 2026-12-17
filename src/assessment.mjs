import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { execFileAsync } from './exec-file.mjs';
import { withFileLock } from './file-lock.mjs';
import * as P from './paths.mjs';
import { createRegistryStore, jevEvidence } from './capability-registry.mjs';
import { recordCoordination, readCoordination, coordinationInboxPath } from './coordination.mjs';
import { findModelAvailabilityRow, recommendFromCapabilities } from './capabilities.mjs';
import { creditFailureCapacity, dispatcherRunning, laneModelAvailability, readProcessLines } from './capacity.mjs';
import { billingProvider, readProviderCredits } from './provider-credit.mjs';
import { planRecovery, classifyFailure, recoveryForFailure, recoveryPolicy } from './delegation.mjs';
import { readLogTail, readRunStatus } from './completion.mjs';
import { materializeArtifacts } from './artifact-commit.mjs';
import { getAdapter } from './runtime-adapter.mjs';
import { dispatchBranch } from './runtimes/agent-dispatch.mjs';
import { roleConfig } from './role-config.mjs';
import { readRolesForProject } from './strategy-store.mjs';
import { resolveOwner } from './orchestrator-owner.mjs';
import { resolveDecisionProfile } from './decision-profile.mjs';
import { resolveReviewerProfile } from './reviewer-profile.mjs';
import { reviewersFor, reviewedRefsFor, reviewTaskFor, readVerdicts } from './review-gate.mjs';
import { gateTmpDir, qualityConfig, runQualityGate, sweepStaleGateDirs } from './quality-gate.mjs';
import { isCleanAccept, verdictPathFor } from './review-verdict.mjs';
import {
  createPlanStore, dispatchGate, markDispatched, markVerifying, recordFailure, authorizeRecovery,
  recordTaskAssessment, recordRevalidation, requiresReview
} from './plan.mjs';
import { assess } from './assessor.mjs';
import { checkTaskPaths, isUntrusted, dispatchArgErrors } from './mcp-guard.mjs';
import { briefCommitted, relatedTests } from './brief-precheck.mjs';
import { canonicalTypes } from './ladder.mjs';
import {
  createEvidenceCache, aaCatalog, aaEvidence, modelgrepLookup, modelgrepEvidence, modelgrepRanking, orderEvidenceShortlist, MODELGREP_RANKINGS_URL,
  requestedIdentity, reasoningFromFlags, sameModelId
} from './model-evidence.mjs';

export { defaultDispatch } from './runtimes/agent-dispatch.mjs';

// Hermes assessment pipeline — one authorized task handoff in, one assessed
// outcome out:
//
//   submit ─▶ ack ─▶ local eligibility ─▶ external evidence ─▶ interpretation
//          ─▶ JEV (or a valid JEV-reviewed policy) ─▶ authorize + dispatch ─▶ report
//
// Every stage is persisted on the job, so a restart resumes at the first
// unfinished stage. Every stage also records a real coordination event; the
// dashboard derives its inspector from those events, never from a timer.
//
// Authority boundaries kept here:
//   - only lanes assigned in the project's own fleet.json are eligible;
//   - recommend_model ranks, it never promotes an unassigned agent;
//   - external benchmarks are advisory and never reorder eligibility;
//   - the recorded JEV policies allow routine and moderate assignments to
//     proceed with a non-accept result; high-impact work keeps the hold;
//   - dispatch happens only when the Orchestrator's package authorizes it and,
//     for plan-backed work, the current plan revision's dispatch gate passes;
//   - worker failures are reported to the Orchestrator, and automatic recovery
//     uses the task or project's pre-authorized recovery policy.

const UNSURE_POLICY_REF = 'jev-unsure-policy/2026-12-04';
const ADVISORY_POLICY_REF = 'jev-advisory-routine/2026-12-06';
const UNSURE_POLICY_DEFAULTS = Object.freeze({
  low: 'proceed', moderateMaxConfidence: 0.4, moderateMinInScopeWhenAgrees: 0.5, high: 'hold'
});
const STATUS_ERROR_LIMIT = 5;
const ORPHAN_GRACE_MS = 2 * 60 * 1000;
const ORPHAN_CONFIRM_MS = 60 * 1000;
const AVAILABILITY_REASSESSMENT = 'model availability or capabilities changed';

export const ASSESSMENT_DEFAULTS = Object.freeze({
  assessmentTtlMs: 6 * 60 * 60 * 1000,  // a qualified assessment is re-run after this
  reassessCooldownMs: 5 * 60 * 1000,   // minimum interval for non-urgent availability changes
  policyTtlMs: 24 * 60 * 60 * 1000,     // JEV-reviewed routine policy lifetime
  leaseMs: 5 * 60 * 1000,               // a running job is resumable after this
  maxCandidates: 3,                     // external lookups are made for this many lanes
  maxSnapshotAgeMs: 15 * 60 * 1000,     // older capability snapshots block assignment
  warnSnapshotAgeMs: 5 * 60 * 1000,
  reviewVerdictWaitMs: 30 * 60 * 1000,
  tickMs: 30 * 1000
});

export const JOB_STATES = Object.freeze([
  'queued', 'running', 'qualified', 'dispatched', 'verifying', 'blocked', 'needs-clarification',
  'awaiting-orchestrator', 'awaiting-retry', 'dispatch-unknown', 'accepted', 'superseded', 'cancelled'
]);
const ACTIVE_STATES = new Set(['queued', 'running']);
const OPEN_STATES = new Set(['queued', 'running', 'qualified', 'blocked', 'needs-clarification', 'awaiting-orchestrator', 'dispatch-unknown']);
const PENDING_GATE_REVIEW_STATES = new Set(['queued', 'qualified', 'awaiting-orchestrator', 'blocked', 'needs-clarification']);
const isReview = (task) => task?.taskType === 'review' || !!task?.reviewOf;
// Gate-generated advisory reviews are local, standalone review tasks.
const advisoryReview = (job) => job?.task?.reviewOf?.advisory === true
  && job.task.channel === 'local' && job.task.taskType === 'review' && !job.task.planId;
const advisoryReviewPending = (job) => advisoryReview(job)
  && ['queued', 'awaiting-orchestrator', 'blocked', 'needs-clarification'].includes(job.state);
function advisoryUnavailablePatch(failure) {
  const { agent, failureClass, signal } = failure;
  const summary = `advisory review unavailable (${failureClass}): ${agent}${signal ? `: ${signal}` : ''}`.slice(0, 300);
  return {
    state: 'cancelled', summary, requires: [], lease: null,
    failure: { ...failure, summary: failure.summary ?? summary, advisoryUnavailable: true }
  };
}

const sha = (value, n = 16) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex').slice(0, n);
const list = (v) => (Array.isArray(v) ? v.map((x) => String(x)).filter(Boolean) : v == null || v === '' ? [] : [String(v)]);
const slug = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'task';
const iso = (ms) => new Date(ms).toISOString();
function waitReportKey({ state, requires = [], summary, steps }) {
  const wait = [state, [...requires].sort()];
  if (state === 'qualified' && requires.includes('dispatch-authorization')) return JSON.stringify(wait);
  if (['blocked', 'awaiting-orchestrator', 'needs-clarification', 'dispatch-unknown'].includes(state)) {
    const { agent, model } = steps?.local?.proposed ?? {};
    const { outcome, jevOutcome, jevClass, level, error, probability, confidence, inScope } = steps?.jev ?? {};
    return JSON.stringify([...wait, agent, model, sha([
      summary, outcome, jevOutcome, jevClass, level, error, probability, confidence, inScope
    ])]);
  }
  return null;
}
const sameAssessmentRecord = (current, expected) => current?.id === expected.id &&
  current.run === expected.run && current.updatedAt === expected.updatedAt && current.state === expected.state;
const pendingGateReviewOf = (job) => job?.task?.reviewOf && PENDING_GATE_REVIEW_STATES.has(job.state)
  && job.steps?.dispatch == null ? job.task.reviewOf : null;
const verifyingReviewAttempt = (parent, reviewOf, job) => parent?.state === 'verifying' && parent.run === reviewOf.run
  && (!job.task.recovery?.failedAttempt || parent.steps.reviewGate?.jobs?.includes(job.id));
const gateReviewDropSummary = ({ assessmentId, run }, parent) =>
  `gate review dropped: implementation attempt ${assessmentId} run ${run} is no longer verifying (${parent?.state ?? 'missing'})`;
const gateFailureClass = (job) => job.failure?.recommendation?.failureClass;
const gateFailureSummary = (job) => `review ${job.id} failed: ${job.summary || job.state}`;
const needsReviewVerdictCheck = (job) => {
  const verdict = job.steps.completion?.reviewVerdict;
  return verdict === undefined || verdict === false;
};
const gateWorkerFailure = (job) => job.state === 'awaiting-orchestrator' && job.failure?.stopped
  && job.steps.dispatch?.branch && !job.failure.reviewOutput;
const pendingReviewHold = (job) => job.state === 'awaiting-orchestrator'
  && job.steps?.dispatch == null && job.failure == null;
const legacyReviewHold = (parent, review) => parent?.steps.reviewGate?.failureHold === undefined
  && parent?.steps.reviewGate?.reasons?.length === 0
  && parent.summary === `Hermes held ${parent.taskId}: ${gateFailureSummary(review)}`
  && review.summary?.startsWith('Review worker failed on ')
  && ['done', 'failed', 'setup-failed', 'timeout'].includes(review.steps.completion?.state);

function reviewWorktreeArgs(job) {
  return ['-C', job.task.projectRoot, 'worktree', 'list', '--porcelain', '-z'];
}
const reviewWorktreeOptions = { encoding: 'utf8', timeout: 5000, maxBuffer: 1024 * 1024 };

function reviewWorktree(job, worktrees) {
  const entry = worktrees.split('\0\0').map((record) => record.split('\0'))
    .find((fields) => fields.includes(`branch refs/heads/${job.steps.dispatch.branch}`));
  return entry?.find((field) => field.startsWith('worktree '))?.slice(9);
}

function reviewOutputPaths(job, worktree, { verdictOnly = false } = {}) {
  const reportPath = job.task.reviewOf?.reportPath;
  const files = reportPath ? [verdictPathFor(reportPath), reportPath]
    : (job.task.files || []).filter((file) => file.endsWith('.verdict.json'));
  if (files.some((file) => path.isAbsolute(file) || file.split(/[\\/]/).includes('..'))) throw new Error('invalid review path');
  if (!worktree) return [];
  const outputs = reportPath && verdictOnly ? files.slice(0, 1) : files;
  return outputs.map((file) => path.join(worktree, file));
}

// An interrupted review may have written its verdict without committing it.
// Leave artifact validation to readVerdicts even if only one file was written.
async function hasReviewOutput(job, exec = execFileAsync, { worktree, verdictOnly } = {}) {
  if (!job.steps.dispatch?.branch) return false;
  if (!worktree) {
    const { stdout } = await exec('git', reviewWorktreeArgs(job), reviewWorktreeOptions);
    worktree = reviewWorktree(job, stdout);
  }
  for (const file of reviewOutputPaths(job, worktree, { verdictOnly })) {
    try {
      const entry = await (verdictOnly ? fs.promises.stat(file) : fs.promises.lstat(file));
      if (!verdictOnly || entry.isFile()) return true;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return false;
}

async function reviewVerdictOnDisk(job, exec) {
  if (!job.steps.dispatch?.branch) return undefined;
  try {
    const { stdout } = await exec('git', reviewWorktreeArgs(job), reviewWorktreeOptions);
    const worktree = reviewWorktree(job, stdout);
    if (!worktree) return false;
    // The verdict stat also returns missing when Git lists a deleted directory.
    return await hasReviewOutput(job, exec, { worktree, verdictOnly: true });
  } catch {
    // A failed lookup is inconclusive. The next tick starts with a fresh listing.
  }
}

function reviewReplacements(gate, review) {
  const replacements = [];
  let id = review.id;
  for (const record of [...(gate.replaced || [])].reverse()) {
    if (record.replacement !== id) continue;
    replacements.push(record);
    id = record.failed;
  }
  return replacements;
}

function reviewReplacementLimit(prior) {
  const first = prior.at(-1);
  return !first || ['pre-dispatch-hold', 'pre-dispatch-objects'].includes(first.class) ? 2 : 1;
}
const reviewReplacementLimitError = 'review slot replacement limit reached';
const noReplacementReviewer = 'no eligible replacement reviewer';
const replacementNeedsHold = (result) => result.hold === true || result.error === noReplacementReviewer;
const reviewReplacementFailure = (review, error) => `review ${review.id} replacement failed: ${error}`;

function reviewFailureHistory(gate, review) {
  return [...reviewReplacements(gate, review).reverse().map(({ failed, class: failureClass }) =>
    `review ${failed} failed (${failureClass})`), gateFailureSummary(review)];
}

function pendingReviewOwnsHold(parent, review) {
  const gate = parent.steps.reviewGate;
  if (gate.failureHold !== null) return gate.failureHold === review.id;
  // RG6 recorded pending holds only in the summary. Require the entire reason to match.
  const summary = `Hermes held ${parent.taskId}: ${reviewReplacementFailure(review, noReplacementReviewer)}`;
  return parent.summary === summary || parent.summary === `${summary}; ${reviewFailureHistory(gate, review).join('; ')}`;
}
export const ageText = (ms) => (ms == null || !Number.isFinite(ms) ? 'unknown age' : ms < 60e3 ? `${Math.round(ms / 1000)}s old` : ms < 3600e3 ? `${Math.round(ms / 60e3)}m old` : `${(ms / 3600e3).toFixed(1)}h old`);

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical(value[k])]));
  return value;
}

/* ---------- task package -------------------------------------------------------------------- */

// The Orchestrator's decision package. Required fields are the ones Hermes
// cannot invent; a package missing them gets a clarification proposal.
export function normalizeTaskPackage(input = {}) {
  const t = input && typeof input === 'object' ? input : {};
  const auth = t.authorization && typeof t.authorization === 'object' ? t.authorization : {};
  // Internal retries resubmit normalized packages with impact already collapsed.
  const impactLevel = t.impact === 'high' ? 'high'
    : ['low', 'moderate', 'high'].includes(t.impactLevel) ? t.impactLevel
    : t.impact === 'low' ? 'low' : 'moderate';
  const task = {
    id: t.id ? String(t.id) : slug(t.objective),
    project: t.project ? String(t.project) : (t.projectRoot ? path.basename(String(t.projectRoot)) : null),
    projectRoot: t.projectRoot ? String(t.projectRoot) : null,
    objective: t.objective ? String(t.objective) : '',
    deliverable: t.deliverable ? String(t.deliverable) : '',
    acceptance: list(t.acceptance),
    files: list(t.files),
    verify: t.verify ? String(t.verify) : '',
    taskType: t.taskType ? String(t.taskType) : '',
    capabilities: list(t.capabilities).length ? list(t.capabilities) : list(t.taskType),
    tools: list(t.tools),
    constraints: list(t.constraints),
    dependsOn: list(t.dependsOn),
    permissions: list(t.permissions),
    impact: t.impact === 'high' ? 'high' : 'routine',
    impactLevel,
    routine: t.routine === true && t.impact !== 'high',
    brief: t.brief ? String(t.brief) : null,
    base: t.base ? String(t.base) : null,
    continueFrom: t.continueFrom ? String(t.continueFrom) : null,
    timeout: t.timeout ? String(t.timeout) : null,
    planId: t.planId ? String(t.planId) : null,
    planRevision: (() => {
      const n = Number(t.planRevision);
      return t.planRevision == null || t.planRevision === '' || !Number.isFinite(n) || n < 1 ? null : Math.floor(n);
    })(),
    planTaskId: t.planTaskId ? String(t.planTaskId) : null,
    correlationId: t.correlationId ? String(t.correlationId) : null,
    authorization: {
      by: auth.by ? String(auth.by) : null, dispatch: auth.dispatch === true, at: auth.at || null, note: auth.note || null,
      // Pre-authorized automatic recovery (orchestrator as last resort). 0 = always ask; null =
      // the task did not say, so the project's fleet.json policy.recovery applies.
      recovery: {
        maxAttempts: auth.recovery && auth.recovery.maxAttempts != null && Number.isFinite(Number(auth.recovery.maxAttempts))
          ? Math.max(0, Math.min(2, Math.floor(Number(auth.recovery.maxAttempts)))) : null,
        ...(auth.recovery && (auth.recovery.unknown === 'reassign' || auth.recovery.unknown === 'orchestrator') ? { unknown: auth.recovery.unknown } : {})
      }
    },
    reviewOf: t.reviewOf && typeof t.reviewOf === 'object' ? {
      assessmentId: String(t.reviewOf.assessmentId || ''), run: t.reviewOf.run,
      agent: String(t.reviewOf.agent || ''), model: t.reviewOf.model || null,
      taskId: String(t.reviewOf.taskId || ''), reportPath: String(t.reviewOf.reportPath || ''),
      base: t.reviewOf.base || null, head: t.reviewOf.head || null,
      ...(t.reviewOf.advisory === true && { advisory: true })
    } : null,
    recovery: t.recovery && typeof t.recovery === 'object' ? {
      authorizedBy: t.recovery.authorizedBy ? String(t.recovery.authorizedBy) : null,
      failedAttempt: t.recovery.failedAttempt ? String(t.recovery.failedAttempt) : null,
      excludeAgents: list(t.recovery.excludeAgents)
    } : null
  };
  const missing = [];
  if (!task.objective) missing.push('objective');
  if (!task.projectRoot || !path.isAbsolute(task.projectRoot)) missing.push('projectRoot (absolute)');
  if (!task.deliverable) missing.push('deliverable');
  if (!task.acceptance.length) missing.push('acceptance');
  if (!task.files.length) missing.push('files');
  if (!task.verify) missing.push('verify');
  if (!task.taskType) missing.push('taskType');
  if (task.planId && task.planRevision == null) missing.push('planRevision (required with planId)');
  if (task.authorization.dispatch && !task.brief) missing.push('brief (required to dispatch)');
  for (const e of dispatchArgErrors({ base: task.base, timeout: task.timeout })) missing.push(e);
  for (const e of dispatchArgErrors({ base: task.continueFrom })) missing.push(e.replace(/^base /, 'continueFrom '));
  return { task, missing, authorized: !!task.authorization.by };
}

// The revision changes whenever anything Hermes assesses changes; the
// authorization note and correlation id do not create a new revision.
export function taskRevision(task) {
  const t = task || {};
  return sha(canonical({
    project: t.project, projectRoot: t.projectRoot, objective: t.objective, deliverable: t.deliverable,
    acceptance: t.acceptance, files: t.files, verify: t.verify, taskType: t.taskType,
    capabilities: t.capabilities, tools: t.tools, constraints: t.constraints, dependsOn: t.dependsOn,
    permissions: t.permissions, impact: t.impact, recovery: t.recovery, dispatch: !!(t.authorization && t.authorization.dispatch),
    // Distinguish low and explicit high on routine packages while preserving existing revision IDs.
    ...(t.impactLevel === 'low' || (t.impactLevel === 'high' && t.impact !== 'high') ? { impactLevel: t.impactLevel } : {}),
    ...(t.continueFrom ? { continueFrom: t.continueFrom } : {}),
    planId: t.planId, planRevision: t.planRevision, planTaskId: t.planTaskId, ...(t.reviewOf ? { reviewOf: t.reviewOf } : {})
  }));
}

/* ---------- persistent store ---------------------------------------------------------------- */
// Do not compact assessment-deliveries.jsonl with the job store (one receipt per submitted task).
// assessment-deliveries.jsonl is backup-critical because losing it can let replay reopen a lineage after its correlation ID changes.

export function defaultAssessmentStore() {
  return process.env.AGENT2MIND_ASSESSMENTS || path.join(P.STATE_DIR, 'assessments.jsonl');
}

class AssessmentRunStopped extends Error {
  constructor(job) {
    super(`assessment ${job.id} is ${job.state}`);
    this.job = structuredClone(job);
  }
}

const stoppedDuringRun = (job) => job?.state === 'cancelled' || job?.state === 'superseded';

// Use the journal's outcome timestamps, since ingestion can be delayed or
// happen out of order. A failure wins a tie with a completion, and the
// operator can clear a mark recorded in the same millisecond.
function newerCreditOutcome(outcome, previous) {
  const at = Date.parse(outcome.at);
  if (!Number.isFinite(at)) return false;
  if (!previous) return true;
  const delta = at - Date.parse(previous.at);
  return delta > 0 || (delta === 0 && (outcome.clearedBy === 'operator'
    || (outcome.exhausted && previous.clearedBy !== 'operator')));
}

function latestCreditOutcomes(records) {
  const latest = new Map();
  const add = (outcome) => {
    if (outcome.agent && newerCreditOutcome(outcome, latest.get(outcome.agent))) latest.set(outcome.agent, outcome);
  };
  for (const job of records) {
    if (job.clearedBy) { add(job); continue; }
    for (const outcome of job.previousCreditOutcomes || []) add(outcome);
    const completion = job.steps?.completion;
    if (completion?.state === 'done' && completion.exit === 0
      && (isReview(job.task) ? completion.reviewVerdict === true : completion.commits > 0)) {
      add({ agent: job.steps.dispatch?.agent, at: completion.completedAt, exhausted: false });
    }
    if (job.creditFailure) add({ signal: job.failure?.recommendation?.signal, ...job.creditFailure });
    else if (job.failure?.recommendation?.failureClass === 'credits') {
      add({ agent: job.failure.agent, at: job.failure.at, exhausted: true, signal: job.failure.recommendation.signal });
    }
  }
  return latest;
}

export function createAssessmentStore({ file = defaultAssessmentStore(), policyFile = null } = {}) {
  const policies = policyFile || path.join(path.dirname(file), 'assessment-policies.json');
  const deliveriesFile = path.join(path.dirname(file), 'assessment-deliveries.jsonl');
  let jobs = new Map();
  let snapshot = null;
  let tail = Buffer.alloc(0);
  let tailUndo = null;
  let bytesWritten = 0n;
  let deliveries = new Map();
  let deliverySnapshot = null;
  let trailingDelivery = null;
  const fingerprint = (data) => createHash('sha256').update(data.subarray(-4096)).digest('hex');
  const readRange = (fd, start, length) => {
    const data = Buffer.alloc(length);
    let bytesRead = 0;
    while (bytesRead < data.length) {
      const n = fs.readSync(fd, data, bytesRead, data.length - bytesRead, start + bytesRead);
      if (!n) break;
      bytesRead += n;
    }
    return data.subarray(0, bytesRead);
  };
  const readFingerprintWindow = (fd, end) => readRange(fd, Math.max(0, end - 4096), Math.min(end, 4096));
  const deepFreeze = (value) => {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
    for (const child of Object.values(value)) deepFreeze(child);
    return Object.freeze(value);
  };
  const parseRecord = (line) => {
    const text = line.toString('utf8');
    try {
      return deepFreeze(JSON.parse(text));
    } catch { return null; } // Incomplete or malformed record.
  };
  // Clear records share the assessment journal and lock but are not jobs.
  const journalKey = (record) => record?.id || (record?.clearedBy && record.agent ? `credit-clear:${record.agent}` : null);
  const readRecords = (raw, keyOf) => {
    const records = new Map();
    let start = 0;
    for (let end; (end = raw.indexOf(10, start)) !== -1; start = end + 1) {
      const record = parseRecord(raw.subarray(start, end));
      const key = keyOf(record);
      if (key) records.set(key, record);
    }
    return { records, tail: raw.subarray(start) };
  };
  const readDeliveries = () => {
    let fd;
    try {
      fd = fs.openSync(deliveriesFile, 'r');
      const stat = fs.fstatSync(fd);
      if (stat.isDirectory()) throw new Error('path is a directory');
      const { dev, ino, size } = stat;
      const sameFile = deliverySnapshot && dev === deliverySnapshot.dev && ino === deliverySnapshot.ino && size >= deliverySnapshot.size;
      const probe = sameFile ? readFingerprintWindow(fd, deliverySnapshot.size) : null;
      const unchangedPrefix = probe && fingerprint(probe) === deliverySnapshot.fingerprint;
      if (unchangedPrefix && size === deliverySnapshot.size) return;
      const offset = unchangedPrefix ? deliverySnapshot.offset : 0;
      const raw = readRange(fd, offset, size - offset);
      if (raw.length !== size - offset) throw new Error('short read');
      const { records, tail: rest } = readRecords(raw, (receipt) => receipt?.jobId && receipt.eventId);
      const nextTrailingDelivery = rest.length ? parseRecord(rest) : null;
      // The old trailing line can overlap the probe when it is read again.
      const fingerprintData = unchangedPrefix && raw.length < 4096
        ? Buffer.concat([probe, raw.subarray(deliverySnapshot.size - offset)]) : raw;
      if (!unchangedPrefix) deliveries = records;
      else for (const [eventId, receipt] of records) deliveries.set(eventId, receipt);
      trailingDelivery = nextTrailingDelivery;
      deliverySnapshot = { dev, ino, size, offset: size - rest.length, fingerprint: fingerprint(fingerprintData) };
    } catch (error) {
      if (error.code !== 'ENOENT') return error;
      deliveries.clear();
      trailingDelivery = null;
      deliverySnapshot = null;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  };
  const matchesLegacyDelivery = (job, task) => task.correlationId && job.correlationId === task.correlationId && job.taskId === task.id;
  const hasDeliveryForJob = (jobId) => {
    if (trailingDelivery?.eventId && trailingDelivery.jobId === jobId) return true;
    for (const receipt of deliveries.values()) {
      if (receipt.jobId === jobId) return true;
    }
    return false;
  };
  const deliveryReceipt = (task, eventId, job, now) => ({
    eventId, correlationId: task.correlationId ?? null, taskId: task.id, jobId: job.id, at: iso(now)
  });
  const writeDelivery = (task, eventId, job, now) => {
    if (!eventId) return;
    const receipt = deliveryReceipt(task, eventId, job, now);
    const separator = deliverySnapshot && deliverySnapshot.offset < deliverySnapshot.size ? '\n' : '';
    fs.appendFileSync(deliveriesFile, `${separator}${JSON.stringify(receipt)}\n`, { mode: 0o600 });
    deliveries.set(eventId, receipt);
    try { fs.chmodSync(deliveriesFile, 0o600); } catch {}
  };
  const readAll = ({ fresh = false } = {}) => {
    let fd;
    try {
      fd = fs.openSync(file, 'r');
      const stat = fs.fstatSync(fd);
      if (stat.isDirectory()) throw new Error('path is a directory');
      let probe = null;
      let unchangedPrefix = false;
      const sameFile = snapshot && stat.dev === snapshot.dev && stat.ino === snapshot.ino &&
        stat.size >= snapshot.size && snapshot.offset === snapshot.size;
      if (sameFile) {
        probe = readFingerprintWindow(fd, snapshot.offset);
        unchangedPrefix = fingerprint(probe) === snapshot.fingerprint;
      }
      const reload = !sameFile || !unchangedPrefix ||
        (stat.size === snapshot.size && stat.mtimeMs !== snapshot.mtimeMs);
      if (!reload && stat.size === snapshot.size && stat.mtimeMs === snapshot.mtimeMs) return jobs;
      const offset = reload ? 0 : snapshot.offset;
      const data = readRange(fd, offset, stat.size - offset);
      const raw = reload || !tail.length ? data : Buffer.concat([tail, data]);
      // Stage records before changing the cache so a failed read can be retried.
      const { records: updatedJobs, tail: rest } = readRecords(raw, journalKey);
      const nextTail = Buffer.from(rest);
      const provisional = nextTail.length ? parseRecord(nextTail) : null;
      const provisionalKey = journalKey(provisional);
      const fingerprintData = reload || data.length >= 4096 ? data : Buffer.concat([probe, data]);
      const nextSnapshot = {
        dev: stat.dev,
        ino: stat.ino,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        offset: offset + data.length,
        fingerprint: fingerprint(fingerprintData)
      };
      if (reload) jobs = updatedJobs;
      else {
        if (tailUndo) {
          if (tailUndo.had) jobs.set(tailUndo.id, tailUndo.value);
          else jobs.delete(tailUndo.id);
        }
        for (const [id, job] of updatedJobs) jobs.set(id, job);
      }
      tailUndo = null;
      if (provisionalKey) {
        const id = provisionalKey;
        tailUndo = { id, had: jobs.has(id), value: jobs.get(id) };
        jobs.set(id, deepFreeze(provisional));
      }
      tail = nextTail;
      snapshot = nextSnapshot;
      return jobs;
    } catch (error) {
      if ((!fresh && snapshot) || (!snapshot && error.code === 'ENOENT')) return jobs;
      throw new Error(`cannot read assessment store ${file}: ${error.message}`, { cause: error });
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  };
  const withStoreLock = (method, fn) => {
    // Warm the cache before acquiring the lock. The callback checks for concurrent writes under lock.
    readAll();
    return withFileLock(file, { method, label: 'assessment store' }, fn);
  };
  const append = (...records) => {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const record = Buffer.from(records.map((job) => JSON.stringify(job) + '\n').join(''));
    const { O_APPEND, O_CREAT, O_WRONLY } = fs.constants;
    // Once loaded, open for append without creating a file if the store was moved.
    const flag = O_WRONLY | O_APPEND | (snapshot ? 0 : O_CREAT);
    try {
      fs.appendFileSync(file, record, { flag, mode: 0o600 });
    } catch (error) {
      if (!snapshot || error.code !== 'ENOENT') throw error;
      throw new Error(`assessment store ${file} is missing; it was loaded before, so a write now would create a partial store. Restore or recreate it first.`, { cause: error });
    }
    bytesWritten += BigInt(record.length);
    try { fs.chmodSync(file, 0o600); } catch {}
  };
  const write = (job) => { append(job); return job; };
  const store = {
    file,
    writtenBytes() { return bytesWritten; },
    list() { return [...readAll().values()].filter((job) => job.id).map((job) => structuredClone(job)); },
    view() { return [...readAll().values()].filter((job) => job.id); },
    listReadonly() { return store.view(); },
    get(id) { const job = readAll().get(id); return job ? structuredClone(job) : null; },
    creditOutcome(agent) { return structuredClone(latestCreditOutcomes(readAll().values()).get(agent)); },
    dryAgents() {
      return structuredClone(new Map([...latestCreditOutcomes(readAll().values())]
        .filter(([, outcome]) => outcome.exhausted)));
    },
    put(job, { duringRun = false, ifCurrent = null } = {}) {
      return withStoreLock('put', () => {
        // Serialize the run and terminal-state checks with decisions from other store writers.
        const current = duringRun || ifCurrent ? readAll({ fresh: !!ifCurrent }).get(job.id) : null;
        if (ifCurrent && !ifCurrent(current)) return null;
        if (current && (current.run !== job.run || stoppedDuringRun(current))) throw new AssessmentRunStopped(current);
        return write(structuredClone({ ...job, updatedAt: new Date().toISOString() }));
      });
    },
    acknowledgeDispatchAfterCancel(id, { run, branch, runtime, ref, scope = null, now }) {
      return withStoreLock('acknowledgeDispatchAfterCancel', () => {
        const current = readAll().get(id);
        const dispatch = current?.steps.dispatch;
        if (!stoppedDuringRun(current) || current.run !== run || !['requested', 'acknowledged'].includes(dispatch?.status)) return null;
        // Preserve the terminal decision. Only the dispatch acknowledgment may be added.
        return write(structuredClone({ ...current, updatedAt: iso(now), steps: { ...current.steps, dispatch: {
          ...dispatch, status: 'acknowledged-after-cancel', branch, runtime, ref, ...(scope && { scope }), at: iso(now)
        } } }));
      });
    },
    recordCancelStop(id, { run, ok, pending = false, detail, at, onlyIfPending = false }) {
      return withStoreLock('recordCancelStop', () => {
        const current = readAll({ fresh: true }).get(id);
        if (!current || current.state !== 'cancelled' || current.run !== run) return null;
        if (onlyIfPending && !current.steps?.cancelStop?.pending) return null;
        return write(structuredClone({
          ...current,
          updatedAt: at,
          steps: { ...current.steps, cancelStop: { ok: !!ok, pending: !!pending, detail: detail ?? null, at } }
        }));
      });
    },
    backfillDeliveries(events, now) {
      if (fs.existsSync(deliveriesFile)) return;
      withStoreLock('backfillDeliveries', () => {
        if (fs.existsSync(deliveriesFile)) return;
        const existing = [...readAll({ fresh: true }).values()];
        const lines = [];
        for (const event of events) {
          if (!event.id || !event.correlationId) continue;
          const { task } = normalizeTaskPackage({ ...event.data.taskPackage, correlationId: event.correlationId });
          const job = existing.find((job) => matchesLegacyDelivery(job, task));
          if (job) lines.push(JSON.stringify({ ...deliveryReceipt(task, event.id, job, now), backfill: true }) + '\n');
        }
        // File existence marks completion, including when no events matched.
        const tmp = `${deliveriesFile}.${randomUUID()}.tmp`;
        try {
          fs.writeFileSync(tmp, lines.join(''), { mode: 0o600 });
          fs.renameSync(tmp, deliveriesFile);
        } finally {
          try { fs.unlinkSync(tmp); } catch {}
        }
      });
    },
    // Atomic submit: an identical task revision is never queued twice.
    submit(inputTask, { now = Date.now(), reassess = false, carry = null, sourceEventId = null, gateReplacement = null, expected = null } = {}) {
      const task = structuredClone(inputTask);
      const submittedCarry = carry == null ? carry : structuredClone(carry);
      return withStoreLock('submit', () => {
        const deliveryError = sourceEventId && readDeliveries();
        const received = sourceEventId && (deliveries.get(sourceEventId) ||
          (trailingDelivery?.eventId === sourceEventId && trailingDelivery.jobId ? trailingDelivery : null));
        // A receipt still counts if its job write failed or the job was removed.
        if (received) return { job: structuredClone(readAll().get(received.jobId) ?? null), duplicate: true };
        // A miss in a stale index cannot establish that this delivery is new.
        if (deliveryError) throw new Error(`cannot read assessment deliveries ${deliveriesFile}: ${deliveryError.message}`, { cause: deliveryError });
        const all = readAll({ fresh: !!sourceEventId });
        if (sourceEventId) {
          for (const job of all.values()) {
            if (matchesLegacyDelivery(job, task) && !hasDeliveryForJob(job.id)) {
              return { job: structuredClone(job), duplicate: true };
            }
          }
        }
        const revision = taskRevision(task);
        const id = `asm-${slug(task.id)}-${revision}`;
        const existing = all.get(id);
        // A tick may race another supervisor or an operator decision.
        if (expected && (!sameAssessmentRecord(all.get(expected.id), expected)
          || (existing && existing.id !== expected.id))) {
          return { job: structuredClone(existing ?? null), duplicate: true };
        }
        let parent, gate, failed, slot;
        if (gateReplacement) {
          parent = all.get(task.reviewOf.assessmentId);
          gate = parent?.steps?.reviewGate;
          failed = all.get(task.recovery.failedAttempt);
          slot = gate?.jobs?.indexOf(failed?.id) ?? -1;
          if (!gate || slot < 0 || parent.run !== task.reviewOf.run || failed?.state !== 'awaiting-orchestrator'
            || failed.task.reviewOf?.assessmentId !== parent.id || failed.task.reviewOf.run !== parent.run
            || parent.steps.dispatch?.agent === task.reviewOf.agent
            || gate.reviewers.some((reviewer, index) => index !== slot && reviewer.agent === task.reviewOf.agent)) {
            return { error: 'stale-review-gate' };
          }
          const { resume, legacy, preDispatchClass } = gateReplacement;
          const canReplacePending = pendingReviewHold(failed)
            && (preDispatchClass !== 'pre-dispatch-objects' || failed.steps.jev?.jevClass === 'objects');
          const canReplace = resume ? parent.state === 'awaiting-orchestrator'
            && (preDispatchClass ? canReplacePending && pendingReviewOwnsHold(parent, failed)
              : (gate.failureHold === failed.id && gateWorkerFailure(failed)) || (legacy && legacyReviewHold(parent, failed)))
            : parent.state === 'verifying' && (preDispatchClass ? canReplacePending : gateWorkerFailure(failed));
          if (!canReplace) return { error: 'stale-review-gate' };
          const prior = reviewReplacements(gate, failed);
          if (prior.length >= reviewReplacementLimit(prior)) return { error: reviewReplacementLimitError };
        }
        if (existing && (reassess ? ACTIVE_STATES.has(existing.state) : !stoppedDuringRun(existing))) {
          writeDelivery(task, sourceEventId, existing, now);
          return { job: structuredClone(existing), duplicate: true };
        }
        const job = {
          schema: 1, id, taskId: task.id, project: task.project, revision,
          correlationId: task.correlationId || (existing && existing.correlationId) || `asm-${slug(task.id)}-${randomUUID().slice(0, 8)}`,
          ...(sourceEventId ? { sourceEventId } : {}),
          state: 'queued', run: existing ? (existing.run || 1) + 1 : 1,
          // Evidence is reused through the TTL cache, never copied from an older run.
          task, steps: {},
          createdAt: existing ? existing.createdAt : iso(now), queuedAt: iso(now), lease: null
        };
        // Reassessment replaces the job's steps. Keep the worker evidence
        // that still applies to capacity across tasks and service restarts.
        if (existing) {
          const outcomes = [...latestCreditOutcomes([existing]).values()];
          if (outcomes.length) job.previousCreditOutcomes = outcomes;
        }
        const previous = existing ?? expected;
        if (previous?.lastAvailabilityReassessedAt) job.lastAvailabilityReassessedAt = previous.lastAvailabilityReassessedAt;
        if (reassess && previous) {
          job.reassessReason = reassess === true ? 'reassessment requested' : String(reassess);
          if (expected && reassess === AVAILABILITY_REASSESSMENT) job.lastAvailabilityReassessedAt = iso(now);
          const previousWait = previous.reportedAt && waitReportKey(previous);
          if (previousWait) job.previousWait = previousWait;
        }
        if (submittedCarry) job.pendingOverride = submittedCarry;
        writeDelivery(task, sourceEventId, job, now);
        // An older open revision of the same task is superseded, not deleted.
        for (const other of all.values()) {
          if (other.id === failed?.id) continue;
          if (other.taskId === task.id && other.project === task.project && other.id !== id && OPEN_STATES.has(other.state)) {
            write(structuredClone({ ...other, state: 'superseded', supersededBy: id, lease: null, updatedAt: iso(now) }));
          }
        }
        const at = iso(now);
        if (gateReplacement) {
          const jobs = gate.jobs.with(slot, id);
          const reviewers = gate.reviewers.with(slot, gateReplacement.reviewer);
          const failureClass = gateReplacement.preDispatchClass || gateFailureClass(failed) || 'unknown';
          const replaced = [...(gate.replaced || []), { failed: failed.id, replacement: id, class: failureClass, at }];
          const steps = { ...parent.steps, reviewGate: { ...gate, jobs, reviewers, replaced, failureHold: null } };
          const resumed = gateReplacement.resume ? {
            state: 'verifying', summary: `Review ${id} queued to replace failed review ${failed.id}`, requires: [], lease: null
          } : {};
          const peers = gateReplacement.resume ? gate.jobs.filter((peer) => peer !== failed.id)
            .map((peer) => all.get(peer))
            .filter((peer) => peer?.state === 'cancelled' && !peer.steps.dispatch
              && peer.task.reviewOf?.run === parent.run && peer.summary === gateReviewDropSummary(peer.task.reviewOf, parent))
            .map((peer) => structuredClone({ ...peer, state: 'queued', summary: null, updatedAt: at })) : [];
          // Keep registration and reopening under the same lock as claiming or dropping the review.
          append({ ...job, updatedAt: at }, { ...failed, state: 'superseded', supersededBy: id, lease: null, updatedAt: at },
            { ...parent, ...resumed, steps, updatedAt: at }, ...peers);
        } else {
          write({ ...job, updatedAt: at });
        }
        return { job: structuredClone(job), duplicate: false };
      });
    },
    claim(id, owner, { now = Date.now(), leaseMs = ASSESSMENT_DEFAULTS.leaseMs } = {}) {
      return withStoreLock('claim', () => {
        const job = readAll().get(id);
        if (!job) return null;
        if (!(job.state === 'queued' || job.state === 'running')) return null;
        if (job.lease && Date.parse(job.lease.until) > now && job.lease.owner !== owner) return null;
        const resumed = job.state === 'running';
        return write({ ...structuredClone(job), state: 'running', resumed: resumed || !!job.resumed, lease: { owner, until: iso(now + leaseMs) }, updatedAt: iso(now) });
      });
    },
    dropStaleGateReview(id, now) {
      // Check under the same lock as claim() so a dispatch cannot be overwritten.
      return withStoreLock('dropStaleGateReview', () => {
        const all = readAll();
        const job = all.get(id);
        const reviewOf = pendingGateReviewOf(job);
        if (!reviewOf) return null;
        const parent = all.get(reviewOf.assessmentId);
        if (verifyingReviewAttempt(parent, reviewOf, job)) return null;
        // A registered hold stays available for a gate decision, with dispatch still paused.
        if (pendingReviewHold(job) && parent?.state === 'awaiting-orchestrator' && parent.run === reviewOf.run
          && parent.steps.reviewGate?.jobs?.includes(job.id)) return null;
        const at = iso(now);
        return write(structuredClone({ ...job, state: 'cancelled', summary: gateReviewDropSummary(reviewOf, parent),
          requires: [], lease: null, reportedAt: at, updatedAt: at }));
      });
    },
    recordRuntimeQuestion(id, { run, detail, now }) {
      const digest = sha(detail);
      return withStoreLock('recordRuntimeQuestion', () => {
        const job = readAll().get(id);
        if (job?.state !== 'dispatched' || job.run !== run || job.steps.runtimeQuestion?.digest === digest
          || Date.parse(job.steps.completion?.claim?.until) > now) return null;
        return write(structuredClone({ ...job, updatedAt: iso(now), steps: { ...job.steps, runtimeQuestion: { digest, at: iso(now) } } }));
      });
    },
    // Lease a terminal run while ingesting artifacts or awaiting JEV. A restart can reclaim
    // an unfinished outcome after expiry, including old markers without leases.
    // Count remote polling errors under the same lock so only one caller claims the fifth.
    claimCompletion(id, completion, { run, now = Date.now(), leaseMs = ASSESSMENT_DEFAULTS.leaseMs, statusError } = {}) {
      return withStoreLock('claimCompletion', () => {
        const job = readAll().get(id);
        const previous = job?.steps.completion;
        if (!job || job.state !== 'dispatched' || Date.parse(previous?.claim?.until) > now || job.run !== run
          || job.steps.dispatch?.branch !== completion.branch || previous?.terminalEmit) return null;
        if (statusError !== undefined && (previous?.artifactsIngested || previous?.statusError)) {
          completion = previous;
        } else if (statusError !== undefined) {
          const statusErrors = statusError ? (previous?.statusErrors || 0) + 1 : 0;
          if (statusErrors >= STATUS_ERROR_LIMIT) {
            completion = { ...completion, statusErrors, statusError, detail: statusError,
              completedAt: iso(now), state: 'failed', exit: 1, commits: 0 };
          } else if (!completion.state) {
            if (statusError || previous?.statusErrors) {
              write({ ...job, updatedAt: iso(now), steps: { ...job.steps, completion: { ...previous, statusErrors } } });
            }
            return null;
          } else if (previous?.statusErrors !== undefined) {
            completion = { ...completion, statusErrors };
          }
        }
        const copy = structuredClone(job);
        return write({ ...copy, steps: { ...copy.steps, completion: {
          ...completion, claim: { id: randomUUID(), until: iso(now + leaseMs) }
        } }, updatedAt: iso(now) });
      });
    },
    updateClaimedCompletion(job, completion, now) {
      return withStoreLock('updateClaimedCompletion', () => {
        const current = readAll().get(job.id);
        const claim = current?.steps.completion?.claim;
        if (current?.state !== 'dispatched' || current.run !== job.run || claim?.id !== job.steps.completion.claim.id) return null;
        return write(structuredClone({ ...current, updatedAt: iso(now), steps: { ...current.steps, completion: { ...completion, claim } } }));
      });
    },
    markTerminalEmitPending(job, { state, summary, requires = [], completion, event, now }) {
      return withStoreLock('markTerminalEmitPending', () => {
        const current = readAll({ fresh: true }).get(job.id);
        const claim = current?.steps.completion?.claim;
        if (current?.state !== 'dispatched' || current.run !== job.run || claim?.id !== job.steps.completion?.claim?.id
          || current.steps?.completion?.terminalEmit) return null;
        return write(structuredClone({
          ...current, state, summary, reportedAt: iso(now), requires, lease: null, updatedAt: iso(now),
          steps: { ...current.steps, completion: { ...completion, terminalEmit: { event, pending: true } } }
        }));
      });
    },
    acknowledgeTerminalEmit(job, eventId, now) {
      return withStoreLock('acknowledgeTerminalEmit', () => {
        const current = readAll({ fresh: true }).get(job.id);
        const pending = current?.steps.completion?.terminalEmit;
        if (!current || current.run !== job.run || !pending?.pending || pending.event?.id !== eventId) return null;
        return write(structuredClone({
          ...current, updatedAt: iso(now),
          steps: { ...current.steps, completion: { ...current.steps.completion, terminalEmit: { ...pending, pending: false, emittedAt: iso(now) } } }
        }));
      });
    },
    recordCreditFailure(job, at, signal, restoredAt) {
      return withStoreLock('recordCreditFailure', () => {
        const all = readAll({ fresh: true });
        const current = all.get(job.id);
        if (!current || current.run !== job.run || current.steps.completion?.claim?.id !== job.steps.completion?.claim?.id) return null;
        const agent = current.steps.dispatch?.agent;
        if (!agent || current.creditFailure) return { job: structuredClone(current), opened: false };
        const creditFailure = { agent, at, exhausted: true, signal };
        let previous = latestCreditOutcomes(all.values()).get(agent);
        const restored = { agent, at: restoredAt, exhausted: false, clearedBy: 'provider', note: null };
        // A balance refresh can arrive before Hermes sees the stopped run.
        if (newerCreditOutcome(restored, previous)
          && (previous?.exhausted || newerCreditOutcome(restored, creditFailure))) previous = write(restored);
        return {
          job: write(structuredClone({ ...current, creditFailure })),
          opened: !previous?.exhausted && newerCreditOutcome(creditFailure, previous)
        };
      });
    },
    clearDryAgent(agent, { at = iso(Date.now()), clearedBy = 'operator', note = null } = {}) {
      return withStoreLock('clearDryAgent', () => {
        const previous = latestCreditOutcomes(readAll({ fresh: true }).values()).get(agent);
        if (!previous?.exhausted) return null;
        const clear = { agent, at, exhausted: false, clearedBy, note };
        if (clearedBy === 'operator' && Date.parse(at) < Date.parse(previous.at)) clear.at = previous.at;
        return newerCreditOutcome(clear, previous) ? write(clear) : null;
      });
    },
    readPolicies() { try { return JSON.parse(fs.readFileSync(policies, 'utf8')); } catch { return { schema: 1, policies: {} }; } },
    writePolicy(key, value) {
      const all = store.readPolicies();
      all.policies = all.policies || {};
      all.policies[key] = value;
      fs.mkdirSync(path.dirname(policies), { recursive: true, mode: 0o700 });
      const tmp = `${policies}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(all, null, 1), { mode: 0o600 });
      fs.renameSync(tmp, policies);
    }
  };
  return store;
}

/* ---------- local inputs -------------------------------------------------------------------- */

export function capabilitiesPath() {
  return process.env.AGENT2MIND_CAPABILITIES || P.dataFile('capabilities.json');
}
export function readCapabilitiesSnapshot(file = capabilitiesPath()) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

// Same contract as the MCP fleet_capabilities projectRoot read: the project's
// own docs/agents/fleet.json, read at call time (assignmentSource "local").
export function readProjectFleet(root) {
  const dir = path.resolve(String(root || ''));
  const fleetPath = path.join(dir, 'docs', 'agents', 'fleet.json');
  let raw;
  try { raw = fs.readFileSync(fleetPath, 'utf8'); }
  catch (e) { return { ok: false, root: dir, fleetPath, error: e && e.code === 'ENOENT' ? 'fleet.json not found' : String((e && e.message) || e) }; }
  let fleet;
  try { fleet = JSON.parse(raw); } catch { return { ok: false, root: dir, fleetPath, error: 'invalid JSON' }; }
  const policy = fleet.policy || {};
  return {
    ok: true, root: dir, fleetPath, assignmentSource: 'local', hash: sha(raw),
    name: fleet.project || path.basename(dir), updated: fleet.updated || null,
    lanes: (Array.isArray(fleet.lanes) ? fleet.lanes : []).filter((l) => l && l.agent).map((l) => ({
      agent: String(l.agent), lane: l.lane || '', model: l.model ?? null, flags: l.flags || '', effort: l.effort ?? null,
      ...(l.runtime ? { runtime: l.runtime } : {}),
      ...(l.a2a ? { a2a: l.a2a } : {}),
      ...(l.advisory === true && { advisory: true }),
      verifiedAt: l.verifiedAt ?? null,
      provider: l.provider || null, family: l.family || null, capabilities: list(l.capabilities),
      ready: l.ready == null ? null : !!l.ready, dispatchable: l.dispatchable == null ? null : !!l.dispatchable,
      usedHere: l.usedHere == null && l.dispatches == null ? null : !!(l.usedHere ?? l.dispatches),
      permissions: list(l.permissions), enabled: l.enabled !== false
    })),
    policy: {
      ...(policy.orchestrator !== undefined && { orchestrator: policy.orchestrator }),
      ...(policy.reviewer !== undefined && { reviewer: policy.reviewer }),
      ...(policy.qualityLadder !== undefined && { qualityLadder: policy.qualityLadder }),
      maxConcurrent: policy.maxConcurrent ?? null,
      maxConcurrentCeiling: policy.maxConcurrentCeiling === undefined ? null : policy.maxConcurrentCeiling,
      freshnessDays: policy.freshnessDays ?? null,
      exclude: list(policy.exclude),
      // null when the file predates policy.recovery: recovery then needs the task's own pre-authorization.
      recovery: recoveryPolicy(policy.recovery, null)
    }
  };
}

// Only the availability-relevant part of the snapshot: a price or health
// refresh must not re-trigger every assessment.
export function capabilitiesHash(caps) {
  if (!caps) return null;
  return sha((caps.agents || []).map((a) => [a.id, !!a.enabled, !!a.ready, !!a.dispatchable, a.currentModel || null,
    (a.models || []).filter((m) => m.available !== false).map((m) => [m.id, m.available ?? null]).sort()]).sort((x, y) => String(x[0]).localeCompare(String(y[0]))));
}

function snapshotReadyAgents(caps) {
  const ready = new Map();
  for (const agent of caps?.agents || []) {
    if (!agent.enabled || !agent.ready || !agent.dispatchable) continue;
    const models = new Set(agent.runnable);
    for (const row of agent.models || []) {
      if (row.available === true) models.add(row.id);
      else models.delete(row.id);
    }
    ready.set(agent.id, {
      models, currentModel: agent.currentModel,
      headroomExhausted: agent.capacity?.tokenHeadroom === 'exhausted'
    });
  }
  return ready;
}

/* ---------- 1. local eligibility ------------------------------------------------------------ */

const prefix = (s) => s.replace(/\*+$/, '');
const overlaps = (a, b) => a.some((x) => b.some((y) => x === y || x.startsWith(prefix(y)) && y.endsWith('*') || y.startsWith(prefix(x)) && x.endsWith('*') || x.startsWith(y.endsWith('/') ? y : y + '/') || y.startsWith(x.endsWith('/') ? x : x + '/')));

function laneBusy(agent, projectActive, taskId) {
  return agent.capacity?.status === 'busy' || projectActive.some((work) => work.taskId !== taskId && work.agent === agent.id);
}

function orchestratorOverride(job) {
  if (job.steps.jev?.via === 'orchestrator-override') return job.steps.jev;
  if (job.pendingOverride?.via === 'orchestrator-override') return job.pendingOverride;
  return null;
}

function pinAuthorizedLane(local, override) {
  if (!override?.namedAgent) return null;
  const { namedAgent, namedModel } = override;
  const sameAgent = (lane) => lane.agent === namedAgent;
  const index = local.shortlist.findIndex((lane) => sameAgent(lane) && lane.model === namedModel);
  if (index < 0) {
    const ineligible = local.ineligible.find((lane) => sameAgent(lane) && lane.model === namedModel)
      || local.ineligible.find(sameAgent);
    const replacement = local.shortlist.find(sameAgent);
    const excluded = local.excluded.find(sameAgent);
    if (local.status === 'blocked' && !ineligible && !replacement && !excluded) return null;
    const reason = ineligible?.reasons.join('; ')
      || (replacement && `model changed from ${namedModel} to ${replacement.model}`)
      || excluded?.reason || local.reasons.join('; ') || 'not assigned in this project';
    const hold = `authorized agent ${namedAgent} is no longer eligible: ${reason}`;
    local.proposed = null;
    local.status = 'blocked';
    local.reasons = [hold];
    return hold;
  }

  const [lane] = local.shortlist.splice(index, 1);
  local.shortlist.unshift(lane);
  local.proposed = lane;
  if (lane.busy) {
    local.status = 'queue';
    local.queued.push(`authorized agent ${namedAgent} is busy`);
  }
  return null;
}

function rankLocalShortlist(local, rankings, override) {
  if (local.shortlist.length) {
    local.shortlist = orderEvidenceShortlist(local.shortlist, rankings);
    local.proposed = local.shortlist[0];
  }
  return pinAuthorizedLane(local, override);
}

function assignmentInputs(local) {
  const identity = ({ agent, model }) => JSON.stringify([agent, model]);
  return {
    proposed: local.proposed ? identity(local.proposed) : null,
    eligible: new Set((local.shortlist || []).map(identity))
  };
}

const exhaustedLanes = (ineligible) => ineligible
  .filter(({ reasons }) => reasons.some((reason) => reason.startsWith('capacity exhausted (')))
  .map(({ agent }) => agent);

export function localEligibility({ task, caps, fleet, active = [], creditOutcomes = new Map(), now = Date.now(), config = ASSESSMENT_DEFAULTS } = {}) {
  const cfg = { ...ASSESSMENT_DEFAULTS, ...(config || {}) };
  const out = { status: 'eligible', reasons: [], uncertainties: [], shortlist: [], ineligible: [], excluded: [], queued: [] };
  if (!fleet || !fleet.ok) return { ...out, status: 'blocked', reasons: [`project fleet.json unreadable: ${(fleet && fleet.error) || 'missing'}`] };
  out.assignmentSource = fleet.assignmentSource;
  out.fleetPath = fleet.fleetPath;
  out.fleetHash = fleet.hash;
  if (fleet.assignmentSource !== 'local') return { ...out, status: 'blocked', reasons: ['assignment did not come from the project checkout (assignmentSource is not local)'] };
  if (!caps) return { ...out, status: 'blocked', reasons: ['capability snapshot missing; refresh agent2mind before assignment'] };
  out.capsGeneratedAt = caps.generatedAt || null;
  out.capsHash = capabilitiesHash(caps);
  const snapAge = caps.generatedAt ? now - Date.parse(caps.generatedAt) : Infinity;
  out.snapshotAgeMs = Number.isFinite(snapAge) ? snapAge : null;
  if (snapAge > cfg.maxSnapshotAgeMs) return { ...out, status: 'blocked', reasons: [`capability snapshot is ${ageText(snapAge)}; refresh agent2mind before assignment`] };
  if (snapAge > cfg.warnSnapshotAgeMs) out.uncertainties.push(`capability snapshot is ${ageText(snapAge)}`);
  if (!fleet.lanes.length) return { ...out, status: 'blocked', reasons: ['no lane is assigned in this project (fleet.json lanes is empty)'] };

  const rules = (caps.policy && caps.policy.rules) || {};
  const allowedByPolicy = task.taskType && rules[task.taskType] ? new Set(rules[task.taskType]) : null;
  const recoveryExcluded = new Set((task.recovery && task.recovery.excludeAgents) || []);
  const policyExcluded = new Set(fleet.policy.exclude);
  const freshnessDays = fleet.policy?.freshnessDays;
  const projectActive = active.filter((a) => a.project === task.project);
  // Project capacity counts lanes that are ready for the project. Per-task
  // exclusions (recovery, routing policy, missing permissions) stay on the
  // shortlist and do not shrink the project's limit.
  const projectReadyLanes = [];
  for (const lane of fleet.lanes) {
    const agent = (caps.agents || []).find((a) => a.id === lane.agent);
    const reasons = [];
    let projectReady = true;
    const projectReason = (reason) => { reasons.push(reason); projectReady = false; };
    if (!agent) projectReason('not in the machine scan');
    else {
      const outcome = creditOutcomes.get(lane.agent);
      const capacity = outcome?.exhausted ? creditFailureCapacity(agent.capacity, outcome.at) : agent.capacity;
      if (!agent.enabled || lane.enabled === false) projectReason('disabled');
      if (!agent.ready || lane.ready === false) projectReason('not ready');
      if (capacity?.tokenHeadroom === 'exhausted') projectReason(`capacity exhausted (${capacity.tokenSource})`);
      if (!agent.dispatchable || lane.dispatchable === false) projectReason('dispatcher has no branch for it');
    }
    if (recoveryExcluded.has(lane.agent)) reasons.push('excluded by the recovery decision');
    if (policyExcluded.has(lane.agent)) projectReason('excluded by project policy');
    const laneMatchesTask = task.taskType ? canonicalTypes(lane.lane || (agent && agent.lane) || '').includes(task.taskType) : false;
    if (allowedByPolicy && !allowedByPolicy.has(lane.agent) && !laneMatchesTask) reasons.push(`routing policy does not allow it for ${task.taskType}`);
    const model = lane.model || (agent && agent.currentModel) || null;
    if (agent && !model) projectReason('no model configured');
    else if (agent) {
      const modelRow = findModelAvailabilityRow(agent, model);
      const { available } = laneModelAvailability({ lane, model, modelRow, freshnessDays, now });
      if (available === false) projectReason(`model ${model} is not available`);
      if (available === null) projectReason(`model ${model} availability unknown (the agent publishes no model list); re-verify the lane`);
    }
    const missingPerms = task.permissions.filter((p) => !lane.permissions.includes(p));
    if (missingPerms.length) reasons.push(`missing permissions: ${missingPerms.join(', ')}`);
    if (projectReady) projectReadyLanes.push(lane);
    if (reasons.length) { out.ineligible.push({ agent: lane.agent, lane: lane.lane, model, reasons }); continue; }
    // A gate review is assigned to one independent reviewer, not re-ranked
    // onto the implementer or the other reviewer's lane. Capacity still uses
    // all ready lanes in this project.
    if (task.reviewOf && (lane.agent !== task.reviewOf.agent || model !== task.reviewOf.model
      || !lane.capabilities?.includes('review') || (lane.advisory === true) !== (task.reviewOf.advisory === true))) continue;
    const busy = laneBusy(agent, projectActive, task.id);
    if (agent.flagVerified === false && (agent.flag || !model)) out.uncertainties.push(`${lane.agent}: model flag is not verified`);
    if (agent.capacity && agent.capacity.tokenHeadroom == null) out.uncertainties.push(`${lane.agent}: token headroom unknown`);
    out.shortlist.push({
      agent: lane.agent, lane: lane.lane, model, flags: lane.flags, reasoning: lane.effort || reasoningFromFlags(lane.flags) || null,
      ...(lane.runtime ? { runtime: lane.runtime } : {}),
      ...(lane.a2a ? { a2a: lane.a2a } : {}),
      mode: lane.runtime && lane.runtime !== 'agent-dispatch' ? lane.runtime : 'agent-dispatch (background, own worktree)', busy,
      laneMatch: laneMatchesTask,
      headroom: agent.capacity ? agent.capacity.tokenHeadroom ?? null : null,
      flagVerified: agent.flagVerified ?? null
    });
  }

  // recommend_model is the initial ranking only. Intersect it with the
  // eligible lanes; never add an unassigned agent because it ranks high.
  const ranked = recommendFromCapabilities(caps, { taskType: task.taskType, limit: 20, lanes: fleet.lanes, freshnessDays, now });
  const rankOf = new Map();
  ranked.forEach((row, i) => { const k = `${row.agent}|${row.model}`; if (!rankOf.has(k)) rankOf.set(k, { rank: i + 1, score: row.score }); });
  for (const row of ranked) {
    if (out.shortlist.some((s) => s.agent === row.agent) || out.excluded.some((x) => x.agent === row.agent)) continue;
    const lane = fleet.lanes.find((l) => l.agent === row.agent);
    out.excluded.push({ agent: row.agent, model: row.model, reason: lane ? 'assigned lane is not eligible' : 'not assigned in this project' });
  }
  for (const s of out.shortlist) { const r = rankOf.get(`${s.agent}|${s.model}`); s.rank = r ? r.rank : null; s.recommendScore = r ? r.score : null; }
  out.shortlist.sort((a, b) => Number(a.busy) - Number(b.busy) || (a.rank ?? 999) - (b.rank ?? 999) || (b.recommendScore ?? -999) - (a.recommendScore ?? -999) || a.agent.localeCompare(b.agent));
  for (const s of out.shortlist) if (s.rank == null) out.uncertainties.push(`${s.agent}/${s.model} is assigned and eligible but not ranked by recommend_model`);

  if (!out.shortlist.length) {
    const exhausted = exhaustedLanes(out.ineligible);
    return { ...out, status: 'blocked', reasons: ['no assigned lane is eligible for this task',
      ...(exhausted.length ? [`capacity exhausted for ${[...new Set(exhausted)].join(', ')}`] : []),
      ...out.ineligible.slice(0, 6).map(({ agent, reasons }) => `${agent}: ${reasons[0]}`)] };
  }

  // Project capacity, workspace ownership.
  const ceiling = fleet.policy.maxConcurrentCeiling;
  const effective = typeof ceiling === 'number' ? Math.min(ceiling, projectReadyLanes.length) : projectReadyLanes.length;
  out.maxConcurrent = effective;
  out.activeCount = projectActive.length;
  if (projectActive.length >= effective) out.queued.push(`project is at its effective maxConcurrent (${projectActive.length}/${effective})`);
  const conflicts = projectActive.filter((a) => a.taskId !== task.id && overlaps(task.files, a.files || []));
  if (conflicts.length) out.queued.push(`workspace conflict with ${conflicts.map((c) => c.taskId).join(', ')} on overlapping files`);
  if (out.shortlist.every((s) => s.busy)) out.queued.push('every eligible lane is busy');
  if (out.queued.length) out.status = 'queue';
  out.proposed = out.shortlist[0];
  return out;
}

/* ---------- 2. external evidence ------------------------------------------------------------- */

export async function gatherEvidence(shortlist, { cache, now = Date.now(), aa = null, modelgrep = null, ranking = modelgrepRanking, taskType = null, maxCandidates = ASSESSMENT_DEFAULTS.maxCandidates } = {}) {
  const collections = taskType === 'ui' ? ['design', 'ui-components'] : taskType === 'core' ? ['coding', 'agents'] : [];
  const rankings = [];
  for (const collection of collections) {
    const result = await ranking(collection, { cache, now });
    rankings.push({ ...result, collection });
  }
  const ordered = orderEvidenceShortlist(shortlist, rankings);
  const picked = ordered.slice(0, maxCandidates);
  const records = [];
  // One catalog fetch (or cache hit) serves every candidate.
  const catalog = picked.length ? await (aa ? aa({ cache, now }) : aaCatalog({ cache, now })) : null;
  for (const lane of picked) {
    const identity = requestedIdentity({ agent: lane.agent, model: lane.model, reasoning: lane.reasoning });
    for (const r of rankings) records.push({
      source: 'modelgrep-ranking', sourceUrl: `${MODELGREP_RANKINGS_URL}/${r.collection}`,
      requested: identity, status: r.ok ? 'matched' : 'unavailable', reason: r.error || null,
      collection: r.collection, answer: r.answer ?? null, count: r.count ?? null,
      fetchedAt: r.fetchedAt || null, matched: null, metrics: [],
      derivedFrom: ['artificial-analysis', 'design-arena'],
      limitations: ['modelgrep republishes AA and Design Arena data; it is not independent confirmation']
    });
    records.push(aaEvidence(identity, catalog, { now }));
    const mg = await (modelgrep ? modelgrep(lane.model, { cache, now }) : modelgrepLookup(lane.model, { cache, now }));
    records.push(modelgrepEvidence(identity, mg, { now }));
  }
  return { records, shortlist: ordered, rankings, catalog: catalog ? { ok: catalog.ok, cached: !!catalog.cached, fetchedAt: catalog.fetchedAt || null, error: catalog.error || null, tier: catalog.tier || null } : null };
}

// Persist only consumer-visible evidence and shortlist ranking rows. Original row order
// (including duplicates) preserves orderEvidenceShortlist's first-match comparison.
export function digestEvidence(gathered, shortlist) {
  const records = gathered.records.map(({ source, sourceUrl, status, reason, requested, matched,
    fetchedAt, cached, ageMs, collection, answer, count, metrics, limitations, candidates, derivedFrom }) => ({
    source, sourceUrl, status, reason, requested,
    matched: matched ? { slug: matched.slug, id: matched.id } : matched,
    fetchedAt, cached, ageMs, collection,
    answer: answer === null || typeof answer === 'number' || typeof answer === 'boolean' ||
      (typeof answer === 'string' && answer.length <= 500) ? answer : JSON.stringify(answer)?.slice(0, 500),
    count, metrics: metrics?.slice(0, 4), limitations, candidates: candidates?.slice(0, 6), derivedFrom
  }));
  const rankings = gathered.rankings.map(({ ok, count, collection, fetchedAt, cached, error, answer, data }) => {
    const rows = Array.isArray(data) ? data : [];
    return {
      ok, count, collection, fetchedAt, cached, error,
      ...(typeof answer === 'string' || typeof answer === 'number' ? { answer } : {}),
      data: rows.flatMap((row, rank) => {
        if (!shortlist.some((lane) => sameModelId(row.id || row.model?.id || row.model, lane.model))) return [];
        const { id } = row;
        const model = row.model?.id ?? row.model;
        return [{
          ...Object.fromEntries(Object.entries(row).filter(([key, value]) =>
            key !== 'id' && key !== 'model' && typeof value === 'number')),
          ...(typeof id === 'string' ? { id } : {}),
          ...(typeof model === 'string' ? { model } : {}),
          rank
        }];
      }),
      total: rows.length
    };
  });
  return { records, catalog: gathered.catalog, rankings,
    payloadHash: createHash('sha256').update(JSON.stringify(gathered)).digest('hex') };
}

/* ---------- 3. interpretation --------------------------------------------------------------- */

export function interpretTask(task, local, evidence) {
  const proposed = local.proposed || null;
  const forProposed = (evidence || []).filter((e) => proposed && e.requested && e.requested.agent === proposed.agent);
  const uncertainties = [...(local.uncertainties || [])];
  for (const e of forProposed) {
    if (e.status === 'unavailable') uncertainties.push(`${e.source} unavailable (${e.reason})`);
    else if (e.status === 'unmatched') uncertainties.push(`${e.source} has no exact entry for ${e.requested.wanted || e.requested.model}`);
    else if (e.status === 'config-unverified') uncertainties.push(`${e.source} matched ${e.matched.slug} but the reasoning configuration is not declared`);
  }
  return {
    deliverable: task.deliverable,
    acceptance: task.acceptance,
    requiredCapabilities: task.capabilities,
    tools: task.tools,
    constraints: [...task.constraints, `Files: ${task.files.join(', ')}`, `verify: ${task.verify}`],
    dependencies: task.dependsOn,
    proposed: proposed ? { agent: proposed.agent, lane: proposed.lane, model: proposed.model, reasoning: proposed.reasoning, mode: proposed.mode } : null,
    evidence: forProposed.map((e) => ({
      source: e.source, status: e.status, collection: e.collection, answer: e.answer, count: e.count, matched: e.matched ? e.matched.slug || e.matched.id : null,
      fetchedAt: e.fetchedAt, metrics: (e.metrics || []).slice(0, 4)
    })),
    uncertainties
  };
}

export function interpretationText(task, interp) {
  const p = interp.proposed;
  return [
    `Objective: ${task.objective}`,
    `Deliverable: ${interp.deliverable}`,
    `Acceptance: ${interp.acceptance.join(' | ')}`,
    `Required capabilities: ${interp.requiredCapabilities.join(', ') || 'none stated'}; tools: ${interp.tools.join(', ') || 'none stated'}`,
    `Constraints: ${interp.constraints.join(' | ')}`,
    `Dependencies: ${interp.dependencies.join(', ') || 'none'}`,
    p ? `Proposed: ${p.agent}/${p.model}${p.reasoning ? ' (' + p.reasoning + ')' : ''} via ${p.mode}` : 'Proposed: none',
    `Evidence: ${interp.evidence.map((e) => `${e.source}=${e.status}${e.collection ? ` collection=${e.collection} answer=${JSON.stringify(e.answer)} count=${e.count} fetchedAt=${e.fetchedAt}` : ''}${e.matched ? ' ' + e.matched : ''}${e.metrics.length ? ' ' + e.metrics.map((m) => `${m.metric}:${m.value}`).join(',') : ''}`).join('; ') || 'none'}`,
    `Uncertainties: ${interp.uncertainties.join('; ') || 'none recorded'}`
  ].join('\n');
}

export function policyKey(task, local) {
  const p = local.proposed || {};
  return sha({ project: task.project, taskType: task.taskType, capabilities: task.capabilities, permissions: task.permissions, agent: p.agent, model: p.model, reasoning: p.reasoning || null, fleet: local.fleetHash, caps: local.capsHash });
}

/* ---------- default effects ----------------------------------------------------------------- */

const execAsync = execFileAsync;

function writeInbox(event) {
  try {
    const file = coordinationInboxPath();
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.appendFileSync(file, JSON.stringify(event) + '\n', { mode: 0o600 });
  } catch { /* the coordination log is authoritative */ }
}

// Appends to the project's own routing log only when it already keeps one; never creates it.
function appendRoutingLog(projectRoot, line) {
  if (!projectRoot) return;
  const file = path.join(path.resolve(String(projectRoot)), 'tasks', 'ROUTING-LOG.md');
  if (!fs.existsSync(file)) return;
  fs.appendFileSync(file, `${String(line).replace(/[\r\n]+/g, ' ')}\n`);
}

/* ---------- the pipeline -------------------------------------------------------------------- */

export function createAssessor(overrides = {}) {
  const qualityGateRuns = new Map();
  const qualityGateOwner = `${os.hostname()}:${process.pid}:${randomUUID()}`;
  const base = { ...(overrides.config?.assessor || {}), ...(overrides.jev ? { checkDecision: overrides.jev } : {}) };
  const deps = {
    store: overrides.store || createAssessmentStore(),
    projectRoots: overrides.projectRoots || P.PROJECT_ROOTS,
    planStore: overrides.planStore || createPlanStore(),
    // Keep custom assessment stores isolated from the operator's plans unless they opt in.
    planIntake: overrides.planIntake ?? !overrides.store,
    // Plan intake uses normalizeTaskPackage from this module.
    importPlanIntake: overrides.importPlanIntake || (() => import('./plan-intake.mjs')),
    now: overrides.now || (() => Date.now()),
    record: overrides.record || ((event) => recordCoordination(event)),
    readCaps: overrides.readCaps || (() => readCapabilitiesSnapshot()),
    readProviderCredits: overrides.readProviderCredits || ((now) => readProviderCredits(undefined, { now })),
    // Current capability-registry version, or null when the registry has no snapshot.
    readRegistrySnapshot: overrides.readRegistrySnapshot || (() => { try { return createRegistryStore().current(); } catch { return null; } }),
    readRegistryVersion: overrides.readRegistryVersion || null,
    readFleet: overrides.readFleet || ((root) => readProjectFleet(root)),
    readEvents: overrides.readEvents || (() => readCoordination({ limit: 500 }).events),
    cache: overrides.cache || createEvidenceCache(),
    aa: overrides.aa || null,
    modelgrep: overrides.modelgrep || null,
    ranking: overrides.ranking || modelgrepRanking,
    exec: overrides.exec,
    briefCommitted: overrides.briefCommitted || briefCommitted,
    runQualityGate: overrides.runQualityGate ?? null,
    // The MS Decision role travels as an explicit config so a bound project's
    // revision — not the global roles — decides the model and settings.
    jev: (input, profile, msRole) => (overrides.assess || assess)(input, { ...base, ...(profile ? { profile } : {}), ...(msRole ? { role: msRole } : {}) }),
    dispatch: overrides.dispatch || ((input) => {
      let adapter;
      try { adapter = getAdapter(input.lane); }
      catch (e) {
        if (e.message.startsWith('unknown_runtime:')) return { ok: false, error: 'unknown_runtime', detail: e.message };
        throw e;
      }
      return adapter.dispatch({ ...input, exec: overrides.execDispatch || execAsync });
    }),
    // Project-aware: a bound strategy revision supplies the roles, anything
    // unbound falls back to the global roles.json (today's behavior).
    readRoles: overrides.readRoles || ((opts) => readRolesForProject(opts && opts.project)),
    readProcessLines: overrides.readProcessLines || readProcessLines,
    readRunStatus: overrides.readRunStatus || ((root, branch) => readRunStatus(root, branch, { exec: overrides.exec })),
    readStatus: overrides.readStatus || (async ({ task, steps }) => {
      const { runtime, ref, branch } = steps.dispatch || {};
      if (!runtime || runtime === 'agent-dispatch') return deps.readRunStatus(task.projectRoot, branch);
      const status = await getAdapter({ runtime }).status({ task, ref, branch });
      if (status?.state === 'failed' || status?.state === 'cancelled') {
        return { state: 'failed', exit: 1, commits: 0, finished: status.at, logTail: status.detail };
      }
      if (status?.state === 'setup-failed' || status?.state === 'timeout') {
        return { ...status, exit: status.exit ?? (status.state === 'timeout' ? 124 : 1),
          commits: status.commits ?? 0, logTail: status.logTail ?? status.detail };
      }
      return status;
    }),
    inbox: overrides.inbox || writeInbox,
    routingLog: overrides.routingLog || appendRoutingLog,
    owner: overrides.owner || `${process.pid}@${process.env.USER || 'unknown'}`,
    config: {
      ...ASSESSMENT_DEFAULTS, ...overrides.config,
      assessor: {
        ...overrides.config?.assessor,
        advisoryRoutine: overrides.config?.assessor?.advisoryRoutine ?? true,
        unsurePolicy: { ...UNSURE_POLICY_DEFAULTS, ...overrides.config?.assessor?.unsurePolicy }
      }
    },
    // Crash injection for restart tests: throw after the named stage persists.
    crashAfter: overrides.crashAfter || null
  };
  const { store } = deps;
  const orphanSuspects = new Map();
  let availabilityChecks = new Map();
  const advisoryWork = new Set();
  const advisoryQueue = Symbol('advisory assessment queue');
  let previousPlanIntakeError;

  const runAdvisory = (id, run) => {
    if (advisoryWork.has(id)) return;
    advisoryWork.add(id);
    // An optional remote poll or assessment must not keep the supervisor tick open.
    void run().catch(() => { /* Unrecorded work can be picked up by a later tick. */ })
      .finally(() => advisoryWork.delete(id));
  };

  if (!deps.readRegistryVersion) deps.readRegistryVersion = () => { const s = deps.readRegistrySnapshot(); return s ? s.version : null; };
  const emit = (job, type, fields = {}) => deps.record({
    type, project: job.project, objective: job.task.objective, objectiveId: slug(job.task.id),
    correlationId: job.correlationId, taskId: job.taskId, actor: 'hermes', from: 'hermes',
    ...fields,
    data: { assessmentId: job.id, revision: job.revision, run: job.run, ...(fields.data || {}) }
  });
  const terminalEvent = (job, type, fields = {}) => ({
    id: `${job.id}:${job.run}:${type}`,
    type, project: job.project, objective: job.task.objective, objectiveId: slug(job.task.id),
    correlationId: job.correlationId, taskId: job.taskId, actor: 'hermes', from: 'hermes',
    ...fields,
    data: { assessmentId: job.id, revision: job.revision, run: job.run, ...(fields.data || {}) }
  });
  const emitPendingTerminal = (job) => {
    const current = store.get(job.id) || job;
    const pending = current.steps?.completion?.terminalEmit;
    if (!pending?.pending || !pending.event) return current;
    const rec = deps.record(pending.event);
    if (rec?.ok === true) return store.acknowledgeTerminalEmit(current, pending.event.id, deps.now()) || store.get(current.id) || current;
    return current;
  };
  const save = (job, patch, options) => {
    const next = { ...job, ...patch, steps: { ...job.steps, ...(patch.steps || {}) } };
    return store.put(next, options);
  };
  const stopCancelledWorker = (targetJob) => {
    const { runtime, ref, branch } = targetJob.steps.dispatch || {};
    const formatStop = (res) => ({
      ok: Boolean(res?.ok),
      pending: false,
      detail: String(res?.detail || res?.error || (res?.ok ? 'stopped' : 'cancel failed')).slice(0, 400),
      at: iso(deps.now())
    });
    const persistStop = (res) => {
      try {
        return store.recordCancelStop(targetJob.id, { run: targetJob.run, ...formatStop(res) });
      } catch {
        return null;
      }
    };
    try {
      const adapter = getAdapter({ runtime });
      const stopResult = adapter.cancel({
        task: targetJob.task,
        ref: ref ?? null,
        branch: branch ?? null,
        job: targetJob
      });
      if (stopResult && typeof stopResult.then === 'function') {
        stopResult.then(
          (res) => persistStop(res),
          (err) => persistStop({ ok: false, detail: err?.message || String(err) })
        ).catch(() => {});
        return targetJob;
      }
      return persistStop(stopResult) || targetJob;
    } catch (err) {
      return persistStop({ ok: false, detail: err?.message || String(err) }) || targetJob;
    }
  };
  const sameGate = (current, job) => current?.state === 'verifying' && current.run === job.run
    && JSON.stringify(current.steps.reviewGate?.jobs) === JSON.stringify(job.steps.reviewGate?.jobs);
  const saveGate = (job, patch, { ifCurrent } = {}) =>
    save(job, patch, { ifCurrent: (current) => sameGate(current, job) && (!ifCurrent || ifCurrent(current)) });
  const updatePlan = (job, transform) => {
    let result;
    deps.planStore.update(job.task.planId, (current) => {
      result = current.revision !== job.task.planRevision
        ? { ok: false, error: 'stale-revision' }
        : transform(current);
      return result.ok ? result.plan : null;
    });
    return result || { ok: false, error: 'plan-missing' };
  };
  const activeWork = (jobs) => jobs
    .filter((j) => j.state === 'dispatched')
    .map((j) => ({ project: j.project, taskId: j.taskId, files: j.task.files, agent: j.steps.dispatch && j.steps.dispatch.agent }));
  const creditRestoredAt = (credits, provider) => {
    const entry = provider && credits?.providers?.[provider];
    return entry?.status === 'ok' ? entry.at : undefined;
  };
  const dryAgents = (caps) => {
    const dry = store.dryAgents();
    if (!dry.size) return dry;
    const credits = deps.readProviderCredits(deps.now());
    if (!credits) return dry;
    const agents = (caps === undefined ? deps.readCaps() : caps)?.agents;
    for (const [agent, mark] of dry) {
      const provider = billingProvider(agents?.find((row) => row.id === agent) || { id: agent });
      const at = creditRestoredAt(credits, provider);
      if (Date.parse(at) > Date.parse(mark.at)
        && store.clearDryAgent(agent, { at, clearedBy: 'provider' })) dry.delete(agent);
    }
    return dry;
  };
  const liveEligibility = (task, caps, fleet, jobs = store.view()) => localEligibility({
    task, caps, fleet, active: activeWork(jobs), creditOutcomes: dryAgents(caps), now: deps.now(), config: deps.config
  });
  const checkLocalEligibility = (task, caps, fleet, plan = task.planId ? deps.planStore.get(task.planId) : null, jobs) => {
    const planTask = plan?.tasks.find((row) => row.id === (task.planTaskId || task.id));
    const implementer = planTask?.origin === 'reviewer-gate'
      ? plan.tasks.find((row) => row.id === planTask.dependsOn[0])?.dispatch?.agent : null;
    const eligibleTask = implementer ? { ...task, recovery: { ...task.recovery, excludeAgents: [...(task.recovery?.excludeAgents || []), implementer] } } : task;
    return liveEligibility(eligibleTask, caps, fleet, jobs);
  };
  const gateReviewerPool = (job, fleet, excludeAgents = []) => {
    const local = liveEligibility({ ...job.task, taskType: 'review', capabilities: ['review'],
      permissions: [], files: [], recovery: { excludeAgents }, reviewOf: null }, deps.readCaps(), fleet);
    const lanes = (fleet?.lanes || []).filter((lane) => local.shortlist.some((candidate) =>
      candidate.agent === lane.agent && candidate.model === lane.model));
    return { lanes, reasons: local.reasons };
  };

  const projectOwner = (job) => {
    try {
      // F1: owner resolution reads the job's own project, so a bound strategy's
      // revision decides the owner — never the global roles for a bound job.
      const roles = deps.readRoles({ project: job.project ?? job.task?.project });
      const fleet = job.task.projectRoot ? readProjectFleet(job.task.projectRoot) : null;
      const owner = resolveOwner(fleet?.ok ? fleet.policy || {} : {}, roles);
      if (owner.ok) return owner;
      const fallback = resolveOwner({}, roles);
      if (fallback.ok) return fallback;
    } catch { /* a configuration read must not prevent reporting or deciding a hold */ }
    return resolveOwner({}, {});
  };
  const emitReport = (job, state, summary, requires, data, blockedDetail, repeatWait = false) => {
    const owner = projectOwner(job);
    const to = owner.agent;
    data = { ...data, ownerProfile: owner.profile };
    if (blockedDetail !== undefined) {
      emit(job, 'assessment.blocked', { to, status: state, detail: blockedDetail.slice(0, 1000), requires, data });
    }
    if (repeatWait) return;
    const rec = emit(job, 'supervision.report', {
      to, status: state,
      severity: ['blocked', 'awaiting-orchestrator', 'dispatch-unknown', 'needs-clarification'].includes(state) ? 'high' : 'info',
      detail: summary.slice(0, 1200), requires,
      data: { state, ...data }
    });
    if (rec && rec.event) deps.inbox(rec.event);
  };
  const markCreditFailure = (job, at, signal) => {
    const agent = job.steps.dispatch?.agent;
    const info = deps.readCaps()?.agents?.find((row) => row.id === agent);
    const provider = billingProvider(info || { id: agent });
    const restoredAt = provider ? creditRestoredAt(deps.readProviderCredits(deps.now()), provider) : undefined;
    const result = store.recordCreditFailure(job, at, signal, restoredAt);
    if (result?.opened) {
      const owner = projectOwner(result.job);
      const account = provider ?? info?.capacity?.provider ?? 'provider unknown';
      const detail = `Agent ${agent} is out of credit (${account}, signal ${signal}). Its work is forwarded to other agents. Top up, then run: node src/hermes-cli.mjs clear-dry ${agent}`;
      const rec = emit(result.job, 'supervision.report', { to: owner.agent, agent, status: 'provider-credit',
        severity: 'high', detail, data: { notifyUser: true, provider: account, signal, ownerProfile: owner.profile } });
      if (rec?.event) deps.inbox(rec.event);
    }
    return result?.job;
  };
  const jobWriters = (persist, { duringRun = false } = {}) => {
    const stage = (job, name, value, options) => {
      const next = persist(job, { steps: { [name]: { ...value, at: iso(deps.now()) } } }, options);
      if (deps.crashAfter === name) throw Object.assign(new Error(`simulated crash after ${name}`), { simulated: true });
      return next;
    };
    const report = (job, state, summary, { requires = [], data, patch, blockedDetail, ifCurrent } = {}) => {
      const wait = waitReportKey({ state, summary, requires, steps: job.steps });
      const repeatWait = wait !== null && wait === job.previousWait;
      const persistReport = () => {
        const { previousWait, ...current } = job;
        return persist(current, { state, summary, reportedAt: iso(deps.now()), requires, lease: null, ...patch }, { ifCurrent });
      };
      const saved = duringRun ? persistReport() : null;
      if (duringRun && !saved) return null;
      if (!repeatWait || blockedDetail !== undefined) {
        emitReport(saved || job, state, summary, requires, data, blockedDetail, repeatWait);
      }
      return saved ?? persistReport();
    };
    const block = (job, detail, requires = ['orchestrator-decision'], state = 'blocked', data = {}) =>
      report(job, state, `Hermes held ${job.taskId}: ${detail}`, { requires, data, blockedDetail: detail });
    return { stage, report, block };
  };
  const { stage, report, block } = jobWriters(save);
  const startQualityGate = (job, fleet) => {
    if (qualityGateRuns.has(job.id)) return;
    const now = deps.now();
    const lease = job.steps.qualityGate?.lease;
    if (lease?.owner !== qualityGateOwner && Date.parse(lease?.until) > now) return;
    const { timeoutMs } = qualityConfig(fleet);
    const running = stage(job, 'qualityGate', {
      status: 'running', lease: { owner: qualityGateOwner, until: iso(now + timeoutMs * 4 + 60_000) }
    }, {
      ifCurrent: (current) => isDeepStrictEqual(current, job)
    });
    if (!running) return;
    const { task } = job;
    const run = async () => {
      let refs;
      let result;
      try {
        const config = qualityConfig(fleet, task.projectRoot);
        const gate = job.steps.reviewGate;
        refs = gate?.base && gate?.head ? { base: gate.base, head: gate.head }
          : await reviewedRefsFor(job, { exec: deps.exec });
        result = await deps.runQualityGate({ ...refs, repoRoot: task.projectRoot, target: task.base || 'main',
          verify: task.verify, config, exec: deps.exec });
      } catch (error) {
        result = { ok: false, rungs: [{ id: 'setup', ok: false, cmd: null, exitCode: null,
          ms: 0, tail: String(error?.message ?? error).split(/\r?\n/).slice(-40).join('\n') }],
          counts: { base: null, head: null, merged: null } };
      }
      const current = store.get(job.id);
      if (current?.state !== 'verifying' || current.run !== running.run
        || !isDeepStrictEqual(current.steps.qualityGate, running.steps.qualityGate)) return;
      stage(current, 'qualityGate', { status: result.ok ? 'passed' : 'failed', ...refs, ...result }, {
        ifCurrent: (latest) => isDeepStrictEqual(latest, current)
      });
    };
    qualityGateRuns.set(job.id, run().catch(() => { /* A later tick can resume an unrecorded result. */ })
      .finally(() => qualityGateRuns.delete(job.id)));
  };
  const { report: reportGate } = jobWriters(saveGate, { duringRun: true });
  const reviewVerdictOverdue = (job, now) => {
    const since = Date.parse(job.reportedAt ?? job.steps.completion?.completedAt ?? job.updatedAt);
    return now - since >= deps.config.reviewVerdictWaitMs;
  };
  const reportOverdueReview = async (job, now, checkReviewVerdict) => {
    const parentId = job.task.reviewOf?.assessmentId;
    // The gate uses the injected reader as its source of verdicts.
    if (parentId && overrides.readVerdicts) return;
    const parentVerifying = () => !parentId || store.get(parentId)?.state === 'verifying';
    if (!parentVerifying() || await checkReviewVerdict(job) !== false) return;
    const { reviewVerdictWaitMs } = deps.config;
    const minutes = reviewVerdictWaitMs / 60_000;
    const wait = `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
    const summary = `Review branch ${job.steps.dispatch.branch} has no verdict after ${wait}. Awaiting Orchestrator decision.`;
    const recommendation = { failureClass: 'unknown', signal: 'missing verdict', route: 'orchestrator' };
    reportGate(job, 'awaiting-orchestrator', summary, {
      requires: ['orchestrator-decision'], ifCurrent: (current) => sameAssessmentRecord(current, job) && parentVerifying(),
      data: { recommendation },
      patch: { failure: { at: iso(now), agent: job.steps.dispatch.agent, summary, stopped: true, reviewOutput: false,
        evidence: { ...job.steps.completion, reviewVerdict: false, reviewVerdictWaitMs }, recommendation } }
    });
  };
  const advisorySummary = (job) => {
    const verdicts = job.steps.reviewGate?.advisoryVerdicts;
    if (!verdicts?.length) return '';
    const labels = verdicts.map(({ jobId, ok, verdict, unavailable, failureClass }) => {
      const agent = store.get(jobId)?.task.reviewOf.agent ?? jobId;
      if (unavailable) return `${agent} unavailable (${failureClass})`;
      return `${agent} ${ok ? verdict.verdict : 'invalid'}`;
    });
    return `; advisory: ${labels.join(', ')}`;
  };
  const cancelAdvisory = (id) => {
    if (!advisoryReviewPending(store.get(id))) return;
    api.decide({ assessmentId: id, decision: 'cancel', by: 'hermes (review gate)',
      note: 'advisory review not needed after gate decision' }, { ifCurrent: advisoryReviewPending });
  };
  const cancelGateAdvisories = (job) => {
    for (const id of job.steps.reviewGate?.advisoryJobs || []) cancelAdvisory(id);
  };
  const holdReviewGate = (job, detail, { failureHold = null, pending = [] } = {}) => {
    const held = reportGate(job, 'awaiting-orchestrator', `Hermes held ${job.taskId}: ${detail}`, {
      requires: ['orchestrator-decision'], blockedDetail: detail + advisorySummary(job),
      patch: { steps: { reviewGate: { ...job.steps.reviewGate, failureHold } } },
      ifCurrent: () => pending.every((review) => isDeepStrictEqual(store.get(review.id), review))
    });
    if (held) cancelGateAdvisories(held);
    return held;
  };
  const supersedeStaleReview = (job) => report(job, 'superseded',
    `Hermes superseded ${job.taskId}: the plan task was dispatched again; this attempt is stale`);

  // Every automatic recovery reaches the Orchestrator: an info report in the coordination inbox and,
  // when the project keeps one, a line in tasks/ROUTING-LOG.md. An exhausted budget is reported as
  // high severity by block() instead.
  const notifyAutoRecovery = (job, { decision, from, to, failureClass, why, authority, attempt = null, allowed = null, next = null }) => {
    const move = decision === 'retry' ? `retried on ${from}` : `reassigned ${from || '?'} -> ${to || 'next eligible lane'}`;
    const detail = `Hermes auto-${move} for ${job.taskId} (${failureClass}): ${why}${attempt ? ` [attempt ${attempt}/${allowed}]` : ''}; ${authority}`;
    emitReport(job, 'auto-recovered', detail, [], {
      autoRecovery: { decision, from, to, failureClass, authority, attempt, allowed, nextAssessment: next }
    });
    try {
      deps.routingLog(job.task.projectRoot, [iso(deps.now()).slice(0, 10), decision === 'retry' ? from : `${from}->${to || '?'}`, job.task.taskType || '-',
        (job.task.files || []).join(' ') || '-', `auto-${decision === 'retry' ? 'retried' : 'reassigned'}`, `${failureClass}: ${why} (hermes, ${authority})`].join(' | '));
    } catch { /* the inbox record is authoritative */ }
  };

  const submitGateReview = (task, gateReplacement) => {
    task.brief = path.join(path.dirname(store.file), 'review-briefs', `${task.id}.md`);
    fs.mkdirSync(path.dirname(task.brief), { recursive: true, mode: 0o700 });
    fs.writeFileSync(task.brief, task.briefText, { mode: 0o600 });
    return api.submit(task, { channel: 'local', gateReplacement, generatedBrief: true });
  };

  const ensureGateReview = (parent, reviewer, triggered, { advisory } = {}) => {
    const task = reviewTaskFor(parent, reviewer, { advisory });
    const existing = store.view().find((review) => review.taskId === task.id && review.task.projectRoot === task.projectRoot
      && advisoryReview(review) === (advisory === true));
    if (existing) return existing.id;
    const submitted = submitGateReview(task);
    if (!submitted.ok) throw new Error(submitted.detail || submitted.error);
    if (!submitted.duplicate) triggered.push({ id: submitted.job.id, reason: 'review gate' });
    return submitted.job.id;
  };

  const replaceGateReview = (parent, failed, { by, resume = false, legacy = false, retry = false, excludeAgents = [], roles,
    preDispatchClass = null }) => {
    const gate = parent.steps.reviewGate;
    const prior = reviewReplacements(gate, failed);
    if (prior.length >= reviewReplacementLimit(prior)) return { ok: false, error: reviewReplacementLimitError };
    if (resume && preDispatchClass && !pendingReviewOwnsHold(parent, failed)) {
      return { ok: false, error: 'parent held for other reasons' };
    }
    const agent = failed.task.reviewOf.agent;
    const excluded = [...new Set([...excludeAgents, ...(failed.task.recovery?.excludeAgents || []),
      parent.steps.dispatch.agent, ...gate.reviewers.filter((reviewer, index) => gate.jobs[index] !== failed.id).map((reviewer) => reviewer.agent),
      ...(gate.advisory || []).map((reviewer) => reviewer.agent),
      ...(!retry ? [agent] : [])])];
    let fleet;
    try { fleet = deps.readFleet(parent.task.projectRoot); }
    catch (error) { return { ok: false, error: String(error?.message ?? error) }; }
    const profile = resolveReviewerProfile(fleet?.policy, roles);
    if (!profile.ok) return { ok: false, error: profile.error, hold: true };
    const { lanes } = gateReviewerPool(parent, fleet, excluded);
    // A dedicated reviewer in another slot already satisfies the profile.
    const dedicatedSelected = profile.mode === 'dedicated' && gate.reviewers.some((reviewer, index) =>
      gate.jobs[index] !== failed.id && reviewer.agent === profile.agent && reviewer.model === profile.model);
    const selection = reviewersFor(parent, { roles, lanes: retry ? lanes.filter((lane) => lane.agent === agent) : lanes,
      profile: profile.implicit ? undefined : profile, dedicatedSelected });
    const [reviewer] = selection.reviewers;
    if (selection.hold) return { ok: false, error: selection.reasons[0], hold: true };
    if (!reviewer) return { ok: false, error: noReplacementReviewer };
    const recovery = { authorizedBy: by, failedAttempt: failed.id, excludeAgents: excluded };
    return submitGateReview({ ...reviewTaskFor(parent, reviewer), recovery }, { reviewer, resume, legacy, preDispatchClass });
  };

  // Older holds recorded only a summary. Check the stopped worktree before
  // reopening one, since the old supervisor could have missed an uncommitted verdict.
  const legacyFailureOnly = (parent, review) => {
    if (!legacyReviewHold(parent, review) || !review.steps.dispatch?.branch || review.steps.completion.commits > 0) return false;
    try {
      const stdout = (overrides.execSync || execFileSync)('git', reviewWorktreeArgs(review), reviewWorktreeOptions);
      const files = reviewOutputPaths(review, reviewWorktree(review, stdout));
      return files.length > 0 && files.every((file) => !fs.lstatSync(file, { throwIfNoEntry: false }));
    } catch { return false; }
  };

  async function runJob(id) {
    let job = store.claim(id, deps.owner, { now: deps.now(), leaseMs: deps.config.leaseMs });
    if (!job) return { ok: false, error: 'not claimable (unknown, finished, or leased by another runner)', job: store.get(id) };
    const saveRun = (job, patch) => save(job, patch, { duringRun: true });
    const { stage, report, block } = jobWriters(saveRun, { duringRun: true });
    const t = job.task;
    const isAdvisory = advisoryReview(job);
    const override = orchestratorOverride(job);
    // Carry a recorded override only for the same fleet assignment, agent, and model.
    const carriedVerification = ({ proposed, fleetHash }, key, override = job.pendingOverride) => {
      if (override?.via !== 'orchestrator-override') return null;
      if (!override.fleetHash || override.fleetHash !== fleetHash) return null;
      if (override.namedAgent !== proposed?.agent || override.namedModel !== proposed?.model) return null;
      return {
        key, outcome: 'accept', via: 'orchestrator-override', jevOutcome: override.jevOutcome,
        overriddenBy: override.overriddenBy, note: override.note,
        carriedFromRun: override.fromRun ?? override.carriedFromRun, carriedFromKey: override.key,
        namedAgent: override.namedAgent, namedModel: override.namedModel, fleetHash: override.fleetHash,
        probability: override.probability ?? null, confidence: override.confidence ?? null,
        provider: override.provider ?? null, model: override.model ?? null,
        fetchedAt: override.fetchedAt ?? null, error: override.error ?? null
      };
    };
    let plan = null;
    let planTaskId = t.planTaskId || t.id;
    try {
      // ack -----------------------------------------------------------------------------------
      if (!job.steps.ack) {
        emit(job, 'hermes.acknowledged', { status: 'acknowledged', to: 'claude', capabilitySnapshot: deps.readRegistryVersion(), detail: `Hermes received ${job.taskId} (revision ${job.revision}${job.run > 1 ? ', run ' + job.run : ''})` });
        job = stage(job, 'ack', { resumed: !!job.resumed });
      }
      // Drop a stale gate review before a hold can leave it waiting for the Orchestrator.
      if (t.reviewOf && job.steps.dispatch == null) {
        const parent = store.get(t.reviewOf.assessmentId);
        if (!verifyingReviewAttempt(parent, t.reviewOf, job)) {
          return { ok: true, job: report(job, 'cancelled', gateReviewDropSummary(t.reviewOf, parent)) };
        }
      }
      // clarification -------------------------------------------------------------------------
      const { missing } = normalizeTaskPackage(t);
      if (missing.length) {
        return { ok: true, job: block(job, `task package is missing ${missing.join(', ')}; proposed clarification: supply these fields (or split the task) and resubmit`, ['orchestrator-clarification'], 'needs-clarification', { missing }) };
      }
      // local eligibility (always refreshed at assignment time) -------------------------------
      const caps = deps.readCaps();
      const fleet = deps.readFleet(t.projectRoot);
      const linkedPlan = t.planId ? deps.planStore.get(t.planId) : null;
      const linkedTask = linkedPlan?.tasks.find((row) => row.id === planTaskId);
      const impactLevel = t.impact === 'high' || linkedTask?.impact === 'high' ? 'high' : t.impactLevel ?? 'moderate';
      const local = checkLocalEligibility(t, caps, fleet, linkedPlan);
      const authorizationHold = pinAuthorizedLane(local, override);
      local.registryVersion = deps.readRegistryVersion();
      emit(job, 'assessment.local.checked', {
        capabilitySnapshot: local.registryVersion,
        status: local.status,
        detail: local.status === 'blocked' ? local.reasons.join('; ') : `${local.shortlist.length} eligible lane(s); proposed ${local.proposed ? local.proposed.agent + '/' + local.proposed.model : 'none'}`,
        data: {
          assignmentSource: local.assignmentSource || null, fleetPath: local.fleetPath || null, capsGeneratedAt: local.capsGeneratedAt || null,
          shortlist: local.shortlist.map((s) => ({ agent: s.agent, model: s.model, reasoning: s.reasoning, rank: s.rank, busy: s.busy })),
          ineligible: local.ineligible, excluded: local.excluded, queued: local.queued,
          proposed: local.proposed ? { agent: local.proposed.agent, model: local.proposed.model, reasoning: local.proposed.reasoning } : null
        }
      });
      job = stage(job, 'local', local);
      if (local.status === 'blocked') {
        return { ok: true, job: block(job, local.reasons.join('; '), ['orchestrator-decision'],
          authorizationHold ? 'awaiting-orchestrator' : 'blocked', { ineligible: local.ineligible, excluded: local.excluded }) };
      }
      if (t.authorization.dispatch && !t.generatedBrief) {
        const committed = await deps.briefCommitted({ projectRoot: t.projectRoot, brief: t.brief, base: t.base });
        if (!committed.ok) {
          const at = t.base || 'HEAD';
          return { ok: true, job: block(job,
            `brief ${t.brief} is not committed at ${at}: ${committed.reason}`,
            ['orchestrator-decision'], 'blocked') };
        }
      }
      // A review may depend on its exact verifying implementation attempt.
      // Ordinary dependencies still require acceptance.
      const reviewParent = t.reviewOf ? store.get(t.reviewOf.assessmentId) : null;
      if (t.reviewOf && (!verifyingReviewAttempt(reviewParent, t.reviewOf, job)
        || reviewParent.task.projectRoot !== t.projectRoot
        || reviewParent.taskId !== t.reviewOf.taskId || reviewParent.steps.dispatch?.branch !== t.base
        || reviewParent.steps.dispatch?.agent === t.reviewOf.agent)) {
        if (job.steps.dispatch == null) {
          return { ok: true, job: report(job, 'cancelled', gateReviewDropSummary(t.reviewOf, reviewParent)) };
        }
        return { ok: true, job: block(job, 'review implementation attempt is no longer eligible', ['orchestrator-decision'], 'awaiting-orchestrator') };
      }
      // Dependencies are Orchestrator facts: only an accepted dependency counts.
      let acceptedTaskIds = null;
      const acceptedDeps = () => {
        if (!acceptedTaskIds) {
          acceptedTaskIds = new Set();
          for (const j of store.view()) {
            if (j.state === 'accepted') acceptedTaskIds.add(j.taskId);
          }
        }
        return acceptedTaskIds;
      };
      const unmet = t.dependsOn.filter((dep) => {
        if (reviewParent && dep === reviewParent.taskId) return false;
        const row = linkedPlan?.tasks.find((task) => task.id === dep);
        if (row && (row.state === 'accepted' || (linkedTask?.origin === 'reviewer-gate' && row.state === 'verifying'))) return false;
        return !acceptedDeps().has(dep);
      });
      if (unmet.length) return { ok: true, job: block(job, `dependencies not accepted: ${unmet.join(', ')}`, ['dependency'], 'blocked') };

      // A busy or file-conflicted lane queues instead of running JEV: JEV escalates a busy lane
      // ("every eligible lane is busy"), so short-circuit to the queue path and let the
      // "capacity freed" tick auto-dispatch once a lane opens up.
      if (local.status === 'queue') {
        const carried = carriedVerification(local, `${policyKey(t, local)}:${deps.config.assessor?.provider ?? 'jev'}`);
        if (carried) job = stage(job, 'jev', carried);
        return { ok: true, job: report(job, 'qualified', `Dispatch status: queued — ${local.queued.join('; ')}.`, { requires: ['capacity'], data: { queued: local.queued } }) };
      }

      // external evidence (cached per model/configuration) ------------------------------------
      const selection = `${local.proposed.agent}|${local.proposed.model}|${local.proposed.reasoning || ''}`;
      let evidence = job.steps.evidence && job.steps.evidence.for === selection ? job.steps.evidence : null;
      if (!evidence) {
        const picked = local.shortlist.slice(0, deps.config.maxCandidates);
        emit(job, 'evidence.requested', { to: 'artificial-analysis', status: 'requested', detail: `external evidence for ${picked.map((s) => s.agent + '/' + s.model).join(', ')}`, data: { identities: picked.map((s) => requestedIdentity(s)) } });
        const gathered = await gatherEvidence(local.shortlist, { cache: deps.cache, now: deps.now(), aa: deps.aa, modelgrep: deps.modelgrep, ranking: deps.ranking, taskType: t.taskType, maxCandidates: deps.config.maxCandidates });
        const digest = digestEvidence(gathered, local.shortlist);
        const usable = digest.records.filter((r) => r.status !== 'unavailable');
        emit(job, usable.length ? 'evidence.received' : 'evidence.unavailable', {
          from: 'artificial-analysis', to: 'hermes', status: usable.length ? 'received' : 'unavailable',
          detail: gathered.records.map((r) => `${r.source}:${r.requested.model}=${r.status}${r.cached ? ' (cached ' + ageText(r.ageMs) + ')' : ''}`).join('; ').slice(0, 1000),
          data: {
            catalog: digest.catalog, rankings: digest.rankings, payloadHash: digest.payloadHash,
            evidence: digest.records.map((r) => ({ source: r.source, sourceUrl: r.sourceUrl, status: r.status, reason: r.reason || null, requested: r.requested, matched: r.matched, fetchedAt: r.fetchedAt, cached: !!r.cached, metrics: r.metrics, limitations: r.limitations, candidates: (r.candidates || []).slice(0, 6), derivedFrom: r.derivedFrom || null }))
          }
        });
        evidence = { for: selection, ...digest };
        job = stage(job, 'evidence', evidence);
      }

      rankLocalShortlist(local, evidence.rankings, override);
      job = stage(job, 'local', local);

      // interpretation + JEV ------------------------------------------------------------------
      const interp = interpretTask(t, local, evidence.records);
      job = stage(job, 'interpretation', interp);
      const key = `${policyKey(t, local)}:${deps.config.assessor?.provider ?? 'jev'}`;
      const policy = (store.readPolicies().policies || {})[key];
      // A cached JEV approval only counts for the evidence it saw.
      const policyValid = !!(policy && policy.verdict === 'accept' && Date.parse(policy.expiresAt) > deps.now()
        && (policy.registryVersion || null) === (local.registryVersion || null));
      const externalMissing = !evidence.records.some((r) => r.requested.agent === local.proposed.agent && r.status !== 'unavailable');
      const canProceedAdvisory = deps.config.assessor.advisoryRoutine && impactLevel !== 'high' && !t.reviewOf;
      const priorVerification = job.steps.jev;
      let verification = priorVerification?.key === key
        && (priorVerification.via !== 'policy-advisory-routine' || canProceedAdvisory) ? priorVerification : null;
      if (!verification) {
        const carried = carriedVerification(local, key, override);
        if (carried) {
          verification = carried;
          job = stage(job, 'jev', verification);
        }
      }
      if (!verification && t.routine && t.impact !== 'high' && policyValid) {
        emit(job, 'assignment.verified', { to: 'claude', status: 'verified', agent: local.proposed.agent, detail: `reused JEV-reviewed policy ${key} (expires ${policy.expiresAt})`, data: { policyRef: key, reused: true } });
        verification = { key, outcome: 'accept', via: 'policy', policyRef: key, probability: policy.probability ?? null, confidence: policy.confidence ?? null, provider: policy.provider ?? null, model: policy.assessorModel ?? null, fetchedAt: policy.fetchedAt ?? null };
        job = stage(job, 'jev', verification);
      }
      if (!verification) {
        const decision = `Assign ${local.proposed.agent}/${local.proposed.model}${local.proposed.reasoning ? ' (' + local.proposed.reasoning + ')' : ''} through ${local.proposed.runtime || 'agent-dispatch'}. Only assigned, ready, dispatchable lanes were considered; external evidence is advisory.${externalMissing ? ' External evidence was unavailable for this candidate.' : ''}`;
        // F1: the decision profile resolves against the task's own project, so
        // a bound strategy's decision profile is the one JEV is asked under.
        // pi B1: the MS Decision role resolves against the same roles document,
        // so a bound strategy's ms-decision model and settings apply to the call.
        const projectRoles = deps.readRoles({ project: t.project ?? job.project });
        const decisionProfile = resolveDecisionProfile(fleet?.policy, projectRoles);
        if (!decisionProfile.ok) return { ok: true, job: block(job, decisionProfile.error, ['orchestrator-decision'], 'awaiting-orchestrator') };
        let msRole;
        try { msRole = roleConfig(projectRoles.roles || projectRoles, 'ms-decision'); } catch { msRole = undefined; }
        let res;
        try {
          res = await deps.jev({
            task: interpretationText(t, interp), decision,
            candidates: local.shortlist.map((s) => `${s.agent}/${s.model}`),
            evidence: {
              ...jevEvidence(deps.readRegistrySnapshot(), t.project, local.shortlist.map((s) => s.agent)),
              projectRoot: t.projectRoot, taskType: t.taskType, capabilities: t.capabilities, lanes: local.shortlist, agents: caps.agents, historyLimit: deps.config.assessor?.historyLimit
            },
            coordination: { project: t.project, correlationId: job.correlationId, taskId: job.taskId, agent: local.proposed.agent, actor: 'hermes', objectiveId: slug(t.id), capabilitySnapshot: local.registryVersion }
          }, decisionProfile.implicit ? undefined : { ...decisionProfile, name: decisionProfile.name }, msRole);
        } catch (e) { res = { ok: false, error: String((e && e.message) || e) }; }
        const accepted = !!(res && res.ok && res.outcome === 'accept');
        verification = { key, outcome: accepted ? 'accept' : res && res.ok && res.outcome === 'escalate' ? 'escalate' : 'unavailable', error: res && res.error ? res.error : null, probability: res ? res.probability ?? null : null, confidence: res ? res.confidence ?? null : null, provider: res?.provider ?? null, model: res?.model ?? null, fetchedAt: res?.fetchedAt ?? null, via: res?.via ?? null };
        if (verification.outcome === 'escalate' && verification.provider === 'jev') {
          const { confidence } = verification;
          const { inScope = null, level = null } = res;
          const agrees = level === 'best' || level === 'plausible';
          const objects = !agrees && (confidence >= 0.4 || (inScope != null && inScope < 0.4));
          const jevClass = objects ? 'objects' : 'unsure';
          verification = { ...verification, jevClass, impactLevel, inScope, level };

          const { unsurePolicy } = deps.config.assessor;
          const canProceed = impactLevel !== 'high' && (impactLevel === 'moderate'
            ? (confidence != null && confidence < unsurePolicy.moderateMaxConfidence)
              || (agrees && inScope != null && inScope >= unsurePolicy.moderateMinInScopeWhenAgrees)
            : unsurePolicy[impactLevel] === 'proceed');
          if (jevClass === 'unsure' && canProceed && !isAdvisory) {
            verification = { ...verification, outcome: 'accept', via: 'policy-unsure', jevOutcome: 'escalate', policyRef: UNSURE_POLICY_REF };
          }
        }
        job = stage(job, 'jev', verification);
        if (accepted) {
          emit(job, 'assignment.verified', { to: 'claude', status: 'verified', agent: local.proposed.agent, detail: `JEV accepted ${local.proposed.agent}/${local.proposed.model}`, data: { probability: verification.probability, confidence: verification.confidence } });
          if (t.routine && t.impact !== 'high') store.writePolicy(key, { registryVersion: local.registryVersion || null, verdict: 'accept', probability: verification.probability, confidence: verification.confidence, provider: verification.provider, assessorModel: verification.model, fetchedAt: verification.fetchedAt, agent: local.proposed.agent, model: local.proposed.model, taskType: t.taskType, project: t.project, reviewedAt: iso(deps.now()), expiresAt: iso(deps.now() + deps.config.policyTtlMs), assessmentId: job.id });
        } else if (verification.via === 'policy-unsure') {
          const { probability, confidence, inScope, level, policyRef } = verification;
          emit(job, 'assignment.verified', {
            to: 'claude', status: 'verified', agent: local.proposed.agent,
            detail: `JEV escalate (unsure) p=${probability ?? 'unknown'} conf=${confidence ?? 'unknown'} inScope=${inScope ?? 'unknown'} level=${level ?? 'unknown'}, proceeded under ${policyRef} (impact ${impactLevel})`,
            data: verification
          });
        }
      }
      if (verification.outcome !== 'accept' && isAdvisory) {
        const { agent, model } = local.proposed;
        if (verification.jevClass === 'objects') {
          return { ok: true, job: saveRun(job, advisoryUnavailablePatch({
            at: iso(deps.now()), agent, failureClass: 'jev-objects'
          })) };
        }
        const { outcome, jevClass } = verification;
        verification = { ...verification, outcome: 'accept', via: 'advisory-review', jevOutcome: outcome };
        job = stage(job, 'jev', verification);
        emit(job, 'assignment.verified', {
          to: 'claude', status: 'verified', agent,
          detail: `JEV ${outcome}${jevClass ? ` (${jevClass})` : ''} for ${agent}/${model}; advisory review: JEV does not hold advisory reviews`,
          data: verification
        });
      }
      if (verification.outcome !== 'accept' && canProceedAdvisory) {
        const { agent, model } = local.proposed;
        const { outcome, jevClass, error } = verification;
        verification = { ...verification, outcome: 'accept', via: 'policy-advisory-routine', jevOutcome: outcome, policyRef: ADVISORY_POLICY_REF };
        job = stage(job, 'jev', verification);
        emit(job, 'assignment.verified', {
          to: 'claude', status: 'verified', agent,
          detail: `JEV ${outcome} (${jevClass || error || 'no answer'}) for ${agent}/${model}; proceeded under ${ADVISORY_POLICY_REF} (impact ${impactLevel})`,
          data: verification
        });
      }
      if (verification.outcome !== 'accept') {
        const why = verification.outcome === 'escalate' ? 'JEV escalated the routing decision' : `JEV is unavailable (${verification.error || 'no answer'})`;
        return { ok: true, job: block(job, `${why}. The proposed assignment ${local.proposed.agent}/${local.proposed.model} is unverified and held.`, ['orchestrator-decision'], 'awaiting-orchestrator', {
          verification, jevClass: verification.jevClass ?? null, impactLevel
        }) };
      }

      // authorize + dispatch ------------------------------------------------------------------
      const summaryBase = assessmentSummary(job, local, evidence, verification, deps.now());
      if (job.steps.dispatch && job.steps.dispatch.status === 'requested') {
        // A restart between request and acknowledgment: never dispatch twice.
        return { ok: true, job: block(job, `dispatch was requested (${job.steps.dispatch.at}) but no acknowledgment was recorded before a restart; check agent-dispatch list for ${job.steps.dispatch.branch || 'the branch'} before any retry`, ['orchestrator-decision'], 'dispatch-unknown') };
      }
      // Plan-backed work is checked before capacity and package authorization,
      // so a cancelled or obsolete plan is reported truthfully even while a
      // lane is busy. The dispatch is recorded only after both checks pass.
      let planGate = null;
      if (t.planId) {
        plan = deps.planStore.get(t.planId);
        if (!plan) {
          return { ok: true, job: block(job, `plan ${t.planId} was not found; Hermes cannot dispatch a task from a missing plan`, ['orchestrator-decision'], 'awaiting-orchestrator', { planId: t.planId }) };
        }
        const linked = updatePlan(job, (current) => {
          const task = current.tasks.find((row) => row.id === planTaskId);
          if (task?.revalidationRequired && t.recovery?.failedAttempt !== task.dispatch?.attemptId) {
            return { ok: false, error: 'recovery-assessment-required' };
          }
          const record = task?.revalidationRequired ? recordRevalidation : recordTaskAssessment;
          return record(current, { taskId: planTaskId, at: deps.now(), assessment: {
            id: job.id,
            source: verification.provider || 'jev', provider: verification.provider, model: verification.model, confidence: verification.confidence, fetchedAt: verification.fetchedAt, outcome: verification.outcome, via: verification.via,
            policyRef: verification.policyRef || null, probability: verification.probability ?? null,
            detail: `Hermes assessment ${job.id}`, at: iso(deps.now())
          } });
        });
        if (!linked.ok) {
          return { ok: true, job: block(job, `plan task ${planTaskId} assessment could not be recorded: ${linked.error}`, ['orchestrator-decision'], 'awaiting-orchestrator', { planId: t.planId, planTaskId }) };
        }
        plan = linked.plan;
        planGate = dispatchGate(plan, { taskId: planTaskId, revision: t.planRevision });
        if (!planGate.ok) {
          if (planGate.duplicate) {
            return { ok: true, job: report(job, 'superseded', `${summaryBase} Dispatch status: task ${planTaskId} is already dispatched from revision ${planGate.revision}; duplicate authorization did not create a second execution.`, { requires: [], data: { duplicate: true, planGate } }) };
          }
          if (planGate.queue) {
            return { ok: true, job: report(job, 'qualified', `${summaryBase} Dispatch status: queued — ${planGate.blockers.map((b) => b.detail).join('; ')}.`, { requires: planGate.requires, data: { planGate } }) };
          }
          return { ok: true, job: block(job, `plan dispatch gate: ${planGate.blockers.map((b) => `${b.code}: ${b.detail}`).join('; ')}`, planGate.requires || ['orchestrator-decision'], 'awaiting-orchestrator', { planGate }) };
        }
      }
      if (!t.authorization.dispatch) {
        return { ok: true, job: report(job, 'qualified', `${summaryBase} Dispatch status: qualified; the package does not authorize dispatch.`, { requires: ['dispatch-authorization'] }) };
      }
      // An untrusted-channel package is re-checked right before dispatch: the canonical paths must
      // still resolve to what was checked at submit (no symlink swap in between).
      if (isUntrusted(t.channel)) {
        const paths = checkTaskPaths(t, { roots: deps.projectRoots });
        if (!paths.ok || paths.projectRoot !== t.projectRoot || (t.brief && paths.brief !== t.brief)) {
          return { ok: true, job: block(job, `dispatch refused: task paths changed or no longer valid (${paths.errors.join('; ') || 'canonical path differs from the checked one'})`, ['orchestrator-decision'], 'awaiting-orchestrator', { paths }) };
        }
      }
      // Evidence and JEV can take long enough for another job to report a
      // credit failure. Reassess before dispatch so any new lane gets its own verdict.
      const credit = dryAgents().get(local.proposed.agent);
      if (credit) {
        const capacity = creditFailureCapacity(null, credit.at);
        return { ok: true, job: report(job, 'qualified',
          `Dispatch status: queued for reassessment — ${local.proposed.agent} capacity exhausted (${capacity.tokenSource}).`,
          { requires: ['capacity'] }) };
      }
      if (planGate) {
        const roles = deps.readRoles({ project: plan.project });
        const marked = markDispatched(plan, {
          taskId: planTaskId, agent: local.proposed.agent, model: local.proposed.model,
          attemptId: job.id, at: iso(deps.now()),
          reviewerPolicy: roleConfig(roles.roles || roles, 'reviewer').reviewerPolicy
        });
        if (!marked.ok) {
          return { ok: true, job: block(job, `plan dispatch gate could not record the dispatch: ${marked.error}`, ['orchestrator-decision'], 'awaiting-orchestrator', { planId: t.planId }) };
        }
        if (marked.duplicate) {
          return { ok: true, job: report(job, 'superseded', `${summaryBase} Dispatch status: task ${planTaskId} was already dispatched; duplicate authorization did not create a second execution.`, { requires: [], data: { duplicate: true } }) };
        }
        plan = deps.planStore.put(marked.plan);
        emit(job, 'plan.task.dispatched', {
          agent: local.proposed.agent, taskId: planTaskId, status: 'dispatched',
          detail: `plan ${plan.id} revision ${plan.revision}: ${planTaskId} → ${local.proposed.agent}/${local.proposed.model}`,
          data: { planId: plan.id, revision: plan.revision, state: plan.state, task: { id: planTaskId, state: 'dispatched', agent: local.proposed.agent, attempt: marked.task.attempt, revision: plan.revision } }
        });
      }
      emit(job, 'assignment.authorized', { to: local.proposed.agent, agent: local.proposed.agent, status: 'authorized', detail: `Orchestrator authorized (${t.authorization.by}); Hermes verified ${local.proposed.agent}/${local.proposed.model}`, data: { authority: t.authorization.by, label: 'Orchestrator authorized' } });
      const branch = dispatchBranch(t, local.proposed.agent, job.run);
      const runtime = local.proposed.runtime || 'agent-dispatch';
      emit(job, 'dispatch.requested', { to: local.proposed.agent, agent: local.proposed.agent, status: 'requested', detail: `${runtime === 'agent-dispatch' ? 'agent-project' : runtime} → ${branch}` });
      job = stage(job, 'dispatch', { status: 'requested', agent: local.proposed.agent, model: local.proposed.model, branch });
      let result;
      try { result = await deps.dispatch({ task: t, lane: local.proposed, job }); }
      catch (e) { result = { ok: false, error: 'dispatch_error', detail: String((e && e.message) || e) }; }
      if (result && result.ok) {
        const launchedBranch = result.branch || branch;
        const ref = result.ref ?? null;
        const scope = result.scope ?? null;
        try {
          job = stage(job, 'dispatch', {
            status: 'acknowledged', agent: local.proposed.agent, model: local.proposed.model,
            branch: launchedBranch, runtime, ref, ...(scope && { scope })
          });
          emit(job, 'dispatch.acknowledged', { from: local.proposed.agent, to: 'hermes', agent: local.proposed.agent, status: 'acknowledged', detail: `dispatcher accepted ${launchedBranch}${result.detail ? ': ' + result.detail : ''}`.slice(0, 600), data: { branch: launchedBranch, ...(scope && { scope }) } });
          return { ok: true, job: report(job, 'dispatched', `${summaryBase} Dispatch status: acknowledged (${launchedBranch}).`, { patch: { dispatchedAt: iso(deps.now()) } }) };
        } catch (e) {
          if (!(e instanceof AssessmentRunStopped)) throw e;
          const terminal = store.acknowledgeDispatchAfterCancel(id, { run: job.run, branch: launchedBranch, runtime, ref, scope, now: deps.now() });
          if (!terminal) {
            const current = store.get(id);
            if (current?.run > job.run) {
              try {
                emitReport(job, 'blocked', `Dispatcher launched ${launchedBranch} for run ${job.run} after assessment ${id} was reassessed (now run ${current.run}). Orchestrator decision needed for cleanup.`,
                  ['orchestrator-decision'], { branch: launchedBranch, currentRun: current.run });
              } catch { /* A notification failure must leave the replacement run in control. */ }
            }
            throw e;
          }
          const finalJob = terminal.state === 'cancelled' && terminal.steps?.cancelStop?.pending
            ? stopCancelledWorker(terminal)
            : terminal;
          emitReport(finalJob, 'blocked', `Dispatcher launched ${launchedBranch} while assessment ${id} was ${finalJob.state}. Orchestrator decision needed for cleanup.`,
            ['orchestrator-decision'], { state: finalJob.state, branch: launchedBranch });
          return { ok: true, job: finalJob };
        }
      }
      const recordPlanDispatchFailure = (summary) => {
        if (!plan) return;
        // A failed dispatch never started a worker, so it is stopped by
        // definition; preserve the evidence and return the decision to the
        // Orchestrator. Hermes does not retry.
        const failed = updatePlan(job, (current) => {
          const task = current.tasks.find((row) => row.id === planTaskId);
          if (task?.dispatch?.attemptId !== job.id) return { ok: false, error: 'stale-attempt' };
          return recordFailure(current, {
            taskId: planTaskId, agent: local.proposed.agent, stopped: true, summary,
            evidence: [job.id, `dispatch requested at ${iso(deps.now())}`], at: deps.now()
          });
        });
        if (failed.ok) {
          plan = failed.plan;
          emit(job, 'plan.task.failed', {
            agent: local.proposed.agent, taskId: planTaskId, status: 'failed',
            detail: failed.detail,
            data: { planId: plan.id, revision: plan.revision, state: plan.state, task: { id: planTaskId, state: 'awaiting-orchestrator', agent: local.proposed.agent, attempt: failed.task.attempt }, failure: failed.task.failure }
          });
        }
      };
      const dispatchError = result?.error || 'dispatch failed';
      try {
        job = stage(job, 'dispatch', { status: 'failed', agent: local.proposed.agent, error: dispatchError });
      } catch (e) {
        if (!(e instanceof AssessmentRunStopped)) throw e;
        if (e.job?.state === 'cancelled' && e.job.run === job.run && e.job.steps?.cancelStop?.pending) {
          const detail = 'dispatch failed after cancel; no worker started';
          const stopped = store.recordCancelStop(id, {
            run: job.run,
            ok: true,
            pending: false,
            detail,
            at: iso(deps.now()),
            onlyIfPending: true
          });
          if (stopped) {
            recordPlanDispatchFailure(detail);
            return { ok: true, job: stopped };
          }
        }
        throw e;
      }
      emit(job, 'dispatch.failed', { agent: local.proposed.agent, status: 'failed', detail: `${dispatchError}${result && result.detail ? ': ' + result.detail : ''}`.slice(0, 600), requires: isAdvisory ? [] : ['orchestrator-decision'] });
      recordPlanDispatchFailure(`dispatch failed: ${(result && result.error) || 'unknown'}${result && result.detail ? ': ' + result.detail : ''}`);
      if (isAdvisory) {
        // The gate's advisoryVerdicts entry explains the failure from the signal;
        // the error code alone is not enough, so carry the dispatcher's detail.
        const signal = `${dispatchError}${result && result.detail ? ': ' + result.detail : ''}`.slice(0, 200);
        return { ok: true, job: saveRun(job, advisoryUnavailablePatch({
          at: iso(deps.now()), agent: local.proposed.agent, failureClass: 'dispatch', signal
        })) };
      }
      return { ok: true, job: report(job, 'awaiting-orchestrator', `${summaryBase} Dispatch status: failed (${(result && result.error) || 'unknown'}); awaiting Orchestrator decision.`, { requires: ['orchestrator-decision'] }) };
    } catch (e) {
      if (e instanceof AssessmentRunStopped) throw e;
      if (e && e.simulated) throw e; // the lease stays; a later runner resumes
      const latest = store.get(id) || job;
      return { ok: false, error: String((e && e.message) || e), job: block(latest, `assessment error: ${String((e && e.message) || e).slice(0, 200)}`, ['orchestrator-decision'], 'blocked') };
    }
  }

  const api = {
    dryAgents: () => [...dryAgents().values()],
    deps,
    submit(input, { reassess = false, channel = null, sourceEventId = null, gateReplacement = null, generatedBrief = false } = {}) {
      const { task, authorized } = normalizeTaskPackage(input);
      if (!authorized) return { ok: false, error: 'not_authorized', detail: 'the package has no authorization.by; Hermes assesses only tasks the Orchestrator authorized' };

      // The channel decides trust. An explicit option (MCP) or a coordination event wins over a
      // channel named inside the package, so a package cannot declare itself local; internal
      // resubmits ({ ...job.task }) keep the stored channel (security review S-B3, T17b).
      task.channel = channel || (input && input.fromCoordination ? 'coordination' : (input && typeof input.channel === 'string' ? input.channel : 'local'));
      // Provenance is never accepted from package JSON. Only the module-private
      // gate-review writer can pass this option after it has written the brief.
      if (generatedBrief === true) task.generatedBrief = true;
      if (isUntrusted(task.channel)) {
        const paths = checkTaskPaths(task, { roots: deps.projectRoots });
        if (!paths.ok) return { ok: false, error: 'rejected_at_boundary', errors: paths.errors, detail: paths.errors.join('; ') };
        task.projectRoot = paths.projectRoot;
        if (paths.brief) task.brief = paths.brief;
      }
      const precheck = !task.reviewOf && !reassess ? relatedTests(task) : null;
      const { job, duplicate, error } = store.submit(task, { now: deps.now(), reassess, sourceEventId, gateReplacement });
      if (error) return { ok: false, error };
      if (!duplicate && !input.fromCoordination) {
        emit(job, 'objective.submitted', {
          from: task.authorization.by, to: 'hermes', actor: task.authorization.by, status: 'sent',
          detail: `task ${task.id} submitted for assessment`, data: {
            taskRef: { id: task.id, taskType: task.taskType, files: task.files, dispatch: task.authorization.dispatch },
            ...(precheck?.ok ? { precheck: { outside: precheck.outside } } : {})
          }
        });
      }
      return { ok: true, duplicate, job, ...(precheck ? { precheck } : {}) };
    },
    async run(id) {
      try { return await runJob(id); }
      catch (e) {
        if (e instanceof AssessmentRunStopped) return { ok: true, job: e.job };
        throw e;
      }
    },
    // Worker failure: preserve evidence, ask JEV about cause, and recover only
    // within the pre-authorized budget; otherwise return to the Orchestrator.
    async failure({ assessmentId, summary = '', stopped = false, evidence = {}, log = '', exitCode = null, commits = null } = {}, { reviewVerdict } = {}) {
      let job = store.get(assessmentId);
      if (!job) return { ok: false, error: 'unknown assessment' };
      const { completedAt, statusError, statusErrors, artifactError } = job.steps.completion || {};
      if (!stopped && (!statusError || job.state !== 'dispatched')) {
        return { ok: false, error: 'execution_not_confirmed_stopped', detail: 'confirm the attempt has stopped before reporting a failure' };
      }
      const agent = job.steps.dispatch && job.steps.dispatch.agent;
      const failedAt = completedAt || iso(deps.now());
      const failureClass = statusError || artifactError
        ? { class: statusError ? 'network' : 'task', signal: statusError || artifactError, exitCode, commits }
        : classifyFailure({ log: log || summary, exitCode: exitCode ?? evidence.exitCode ?? null,
          commits: commits ?? evidence.commits ?? null, orphaned: evidence.orphaned === true });
      // A stopped worker's 402 is capacity evidence even if the task's plan
      // became stale or the recovery advice is still pending.
      if (failureClass.class === 'credits' && agent) {
        job = markCreditFailure(job, failedAt, failureClass.signal);
        if (!job) return { ok: true, duplicate: true, job: store.get(assessmentId) };
      }
      if (stoppedDuringRun(job)) return { ok: true, duplicate: true, job };
      if (advisoryReview(job) && stopped) {
        const { class: classification, signal } = failureClass;
        const cancelled = save(job, advisoryUnavailablePatch({
          at: failedAt, agent, summary, evidence, failureClass: classification, signal
        }), { ifCurrent: (current) => isDeepStrictEqual(current, job) });
        return cancelled ? { ok: true, job: cancelled } : { ok: true, duplicate: true, job: store.get(assessmentId) };
      }
      if (job.task.reviewOf && stopped) {
        const reviewOutput = reviewVerdict ?? await hasReviewOutput(job, overrides.exec);
        const current = store.get(job.id);
        if (!current || stoppedDuringRun(current) || current.run !== job.run
          || current.steps.completion?.claim?.id !== job.steps.completion?.claim?.id) {
          return { ok: true, duplicate: true, job: current };
        }
        const silentFailure = failureClass.class === 'unknown' && evidence.state === 'failed' && !log.trim();
        const classification = reviewOutput || silentFailure
          ? 'task' : failureClass.class;
        const route = recoveryForFailure({ ...failureClass, class: classification });
        const recommendation = { failureClass: classification, signal: failureClass.signal, ...route,
          ...(route.markUnavailable ? { markUnavailable: agent } : {}) };
        const detail = `Review worker ${agent} failed (${classification}): ${summary}${failureClass.signal ? ` (${failureClass.signal})` : ''}`;
        return { ok: true, recommendation, job: report(current, 'awaiting-orchestrator', detail, {
          requires: ['orchestrator-decision'], data: { recommendation },
          patch: { failure: { at: failedAt, agent, summary, evidence, recommendation, stopped, reviewOutput } }
        }) };
      }
      const jobs = store.view();
      // A replacement links to the attempt it replaced. The initial package
      // can carry recovery metadata, and reassessments reuse the link.
      const prior = new Set(jobs.filter((j) => j.taskId === job.taskId && j.project === job.project
        && j.task.projectRoot === job.task.projectRoot && (j.task.planId ?? null) === (job.task.planId ?? null) && j.task.recovery?.failedAttempt)
        .map((j) => j.task.recovery.failedAttempt)).size;
      const inheritedExclusions = job.task.recovery?.excludeAgents || [];
      const failedAttempt = job.task.recovery?.failedAttempt;
      const previous = failedAttempt && jobs.find((row) => row.id === failedAttempt);
      const previousAgent = previous?.failure?.agent || previous?.steps.dispatch?.agent;
      // Only an exclusion added for the preceding worker marks a switch of lanes.
      const retriedSame = !!failedAttempt && (previousAgent
        ? !inheritedExclusions.includes(previousAgent) || !!previous.task.recovery?.excludeAgents?.includes(previousAgent)
        : !inheritedExclusions.length);
      // Recovery authority: the task's own pre-authorization, else the project's fleet.json policy.
      const taskRecovery = job.task.authorization.recovery || {};
      let fleet;
      try { fleet = deps.readFleet(job.task.projectRoot); } catch {}
      const projectRecovery = fleet?.ok ? fleet.policy?.recovery : null;
      const allowed = taskRecovery.maxAttempts != null ? taskRecovery.maxAttempts : (projectRecovery ? projectRecovery.maxAttempts : 0);
      const authority = taskRecovery.maxAttempts != null
        ? `pre-authorized by ${job.task.authorization.by || 'orchestrator'}`
        : `pre-authorized by the project recovery policy; task authorized by ${job.task.authorization.by || 'orchestrator'}`;
      const unknown = reviewVerdict === false ? 'orchestrator' : taskRecovery.unknown || projectRecovery?.unknown || 'orchestrator';
      const route = recoveryForFailure(failureClass, { retriedSame, unknown });
      // Include the last adapter error in the failure path's single coordinator notice.
      if (statusError) route.why += `. Runtime status polling failed ${statusErrors} times: ${statusError}`;
      if (!stopped) route.why += '. Worker stop is unconfirmed';
      // 2. candidates: other lanes; a context failure needs a known larger context window
      let excluded = [...new Set([...inheritedExclusions, ...(agent ? [agent] : [])])];
      const forward = failureClass.class === 'credits' || (failureClass.class === 'rate_limit' && route.route === 'other');
      const local = forward ? checkLocalEligibility({ ...job.task, recovery: { excludeAgents: excluded } }, deps.readCaps(), fleet, undefined, jobs) : null;
      const lanes = local?.shortlist ?? job.steps.local?.shortlist ?? [];
      if (route.needs === 'larger-context') {
        const ev = jevEvidence(deps.readRegistrySnapshot(), job.project, lanes.map((s) => s.agent));
        const ctx = (a) => { const c = ev.candidates.find((x) => x.worker === a); return c && c.facts ? c.facts.contextTokens : null; };
        const mine = ctx(agent);
        excluded = [...new Set([...excluded, ...lanes.filter((s) => mine == null || ctx(s.agent) == null || ctx(s.agent) <= mine).map((s) => s.agent)])];
      }
      const plan = planRecovery({
        task: { capabilities: job.task.capabilities, permissions: job.task.permissions, failedAgents: route.route === 'same' ? [] : excluded },
        workers: lanes.map((s) => ({ id: s.agent, model: s.model, ready: true, dispatchable: true, capabilities: job.task.capabilities, permissions: job.task.permissions, capacity: s.busy ? { status: 'busy' } : null })),
        policy: { maxDelegatedRecoveryAttempts: allowed },
        evidence: { attempts: prior }
      });
      // 3. may Hermes act without asking? Only inside the orchestrator's pre-authorization.
      const auto = stopped && allowed > 0 && prior < allowed && (forward || job.task.impact !== 'high') && plan.action !== 'blocked' && plan.action !== 'stopped'
        && (route.route === 'same' || (route.route === 'other' && plan.action === 'reassign'));
      const decision = route.route === 'same' ? 'retry' : 'reassign';
      const target = route.route === 'same' ? agent : plan.agent || null;
      const recoveryFleet = deps.readFleet(job.task.projectRoot);
      // F1: recovery-path JEV also decides under the failed job's project, so a
      // bound strategy's decision profile applies to the recovery check too.
      // pi B1: the MS Decision role resolves against the same roles document.
      const recoveryRoles = deps.readRoles({ project: job.project ?? job.task?.project });
      const decisionProfile = resolveDecisionProfile(recoveryFleet?.policy, recoveryRoles);
      if (!decisionProfile.ok) {
        return { ok: true, job: report(job, 'awaiting-orchestrator', decisionProfile.error, { requires: ['orchestrator-decision'] }) };
      }
      let msRole;
      try { msRole = roleConfig(recoveryRoles.roles || recoveryRoles, 'ms-decision'); } catch { msRole = undefined; }
      let jev;
      try {
        jev = await deps.jev({
          task: `Failure of ${job.taskId} on ${agent} (${failureClass.class}${failureClass.signal ? ': ' + failureClass.signal : ''}): ${summary}`.slice(0, 4000),
          decision: `Recovery: ${route.route === 'orchestrator' ? 'return to the orchestrator' : decision + (target ? ' to ' + target : '')} — ${route.why}`,
          candidates: lanes.map((s) => `${s.agent}/${s.model}`),
          evidence: {
            ...jevEvidence(deps.readRegistrySnapshot(), job.project, lanes.map((s) => s.agent)),
            projectRoot: job.task.projectRoot, taskType: job.task.taskType, capabilities: job.task.capabilities, lanes, agents: deps.readCaps()?.agents, historyLimit: deps.config.assessor?.historyLimit
          },
          coordination: { project: job.project, correlationId: job.correlationId, taskId: job.taskId, agent, actor: 'hermes', capabilitySnapshot: deps.readRegistryVersion() }
        }, decisionProfile.implicit ? undefined : { ...decisionProfile, name: decisionProfile.name }, msRole);
      } catch (e) { jev = { ok: false, error: String((e && e.message) || e) }; }
      // Respect a cancellation, reassessment, or reclaimed completion lease
      // that arrived while JEV was preparing recovery advice.
      const current = store.get(assessmentId);
      if (!current || stoppedDuringRun(current) || current.run !== job.run
        || current.steps.completion?.claim?.id !== job.steps.completion?.claim?.id) {
        return { ok: true, duplicate: true, job: current };
      }
      job = current;
      const recommendation = { failureClass: failureClass.class, signal: failureClass.signal, route: route.route, why: route.why, action: route.route === 'orchestrator' ? 'escalate' : (route.route === 'other' ? plan.action : 'retry'), agent: target, auto, planReason: plan.reason, jev: jev && jev.ok ? (jev.outcome || jev.verdict) : `unavailable (${(jev && jev.error) || 'no answer'})`,
        continueFromBranch: route.continueFromBranch === true, ...(route.markUnavailable ? { markUnavailable: agent, notifyUser: true } : {}) };
      // A transport failure ends monitoring. The plan attempt stays active until execution stops.
      if (job.task.planId && stopped) {
        const failed = updatePlan(job, (current) => {
          const taskId = job.task.planTaskId || job.task.id;
          const task = current.tasks.find((row) => row.id === taskId);
          if (task?.dispatch?.attemptId !== job.id) return { ok: false, error: 'stale-attempt' };
          return recordFailure(current, { taskId, agent, stopped, summary,
            evidence: [job.id, JSON.stringify(evidence), log].filter(Boolean), at: deps.now() });
        });
        if (!failed.ok) return failed;
        emit(job, 'plan.task.failed', { agent, taskId: failed.task.id, status: 'failed', detail: failed.detail,
          data: { planId: failed.plan.id, revision: failed.plan.revision, state: failed.plan.state,
            task: { id: failed.task.id, state: failed.task.state, agent, attempt: failed.task.attempt }, failure: failed.task.failure } });
      }
      const scheduledAt = auto && route.delayMinutes ? iso(deps.now() + route.delayMinutes * 60e3) : null;
      let next = save(job, { failure: { at: failedAt, agent, summary: String(summary).slice(0, 2000), evidence, recommendation, ...(auto ? { scheduled: { decision, at: scheduledAt || iso(deps.now()), excludeAgents: route.route === 'same' ? [] : excluded, done: false, authority } } : {}) } });
      emit(next, 'result.reported', { id: `${next.id}:${next.run}:result.reported`, from: agent, to: 'hermes', agent, status: 'failed', detail: `worker failure (${failureClass.class}): ${String(summary).slice(0, 300)}`, data: { failure: true, failureClass: failureClass.class, route: route.route, auto } });
      if (auto && !scheduledAt) {
        // Recovery now, inside the pre-authorization; recorded as Hermes acting for the orchestrator.
        const r = api.decide({ assessmentId, decision, by: `hermes (${authority})`, note: `${failureClass.class}: ${route.why}`, excludeAgents: route.route === 'same' ? [] : excluded });
        if (r.error === 'assessment_cancelled') return { ok: true, job: r.job };
        if (!r.ok || !r.job) {
          const error = r.error || 'no replacement assessment';
          return { ok: false, error, recommendation, job: block(store.get(assessmentId), `automatic recovery failed: ${error}`, ['orchestrator-decision'], 'awaiting-orchestrator') };
        }
        next = save(store.get(assessmentId), { failure: { ...next.failure, scheduled: { ...next.failure.scheduled, done: true } } });
        notifyAutoRecovery(next, { decision, from: agent, to: target, failureClass: failureClass.class, why: route.why, authority, attempt: prior + 1, allowed, next: r.job.id });
        return { ok: true, recommendation, recovery: { assessmentId: r.job.id, decision, agent: target } };
      }
      if (auto) return { ok: true, recommendation, job: block(next, `worker ${agent} failed (${failureClass.class}); Hermes retries at ${scheduledAt} (${route.why})`, [], 'awaiting-retry', { recommendation }) };
      const exhausted = allowed > 0 && prior >= allowed ? `recovery budget used (${prior}/${allowed}); ` : '';
      const dryAgents = new Set(exhaustedLanes(local?.ineligible || []));
      if (failureClass.class === 'credits' && agent) dryAgents.add(agent);
      const noFallback = route.route === 'other' && !lanes.some((lane) => !excluded.includes(lane.agent))
        ? `; no eligible fallback${dryAgents.size ? `, capacity exhausted for ${[...dryAgents].join(', ')}` : ''}` : '';
      return { ok: true, recommendation, job: block(next, `worker ${agent} failed (${failureClass.class}); ${exhausted}${route.route === 'orchestrator' ? 'returned to the orchestrator' : 'Hermes recommends ' + recommendation.action + (target ? ' -> ' + target : '')} (${route.why})${noFallback}; JEV: ${recommendation.jev}`, ['orchestrator-decision'], 'awaiting-orchestrator', { recommendation }) };
    },
    // Orchestrator decisions include resuming verification or authorizing recovery.
    decide({ assessmentId, decision, by = null, note = '', excludeAgents = null, agent, model } = {}, { expectedGate = null, ifCurrent } = {}) {
      const job = store.get(assessmentId);
      if (!job) return { ok: false, error: 'unknown assessment' };
      const explicitAuthority = typeof by === 'string' && by.trim() && !/^hermes/i.test(by.trim());
      const owner = projectOwner(job);
      by = by || owner.agent;
      const byMismatch = explicitAuthority && !['human', owner.agent.toLowerCase()].includes(by.toLowerCase())
        ? { by, owner: owner.agent, profile: owner.profile } : null;
      const decided = (result) => {
        if (result.ok && result.job) {
          const leavesGate = decision === 'accept' || decision === 'cancel';
          const summary = leavesGate ? advisorySummary(result.job) : '';
          const detail = `${decision}${note ? ': ' + note : ''}${summary}`;
          const warning = byMismatch ? ` (by-mismatch: owner is ${owner.agent})` : '';
          emit(result.job, 'orchestrator.decision', { from: by, to: 'hermes', actor: by, status: decision,
            detail: warning ? detail.slice(0, 1200 - warning.length) + warning : detail,
            data: { decision, ...(byMismatch && { byMismatch }) } });
          if (leavesGate) cancelGateAdvisories(result.job);
        }
        return result;
      };
      if (decision === 'accept') {
        if (job.state === 'accepted') return { ok: true, job };
        const refs = String(note).matchAll(/\b(review:(\S+))\s+accept\b/gi);
        let review;
        if (['verifying', 'dispatched'].includes(job.state)) {
          review = [...refs].find(([, , id]) => !advisoryReview(store.get(id)));
        } else {
          const gateJobs = job.steps?.reviewGate?.jobs;
          if (job.state === 'awaiting-orchestrator' && explicitAuthority && Array.isArray(gateJobs)) {
            review = [...refs].find(([, , id]) => gateJobs.includes(id));
          }
          if (!review) return { ok: false, error: `cannot accept assessment in state ${job.state}` };
        }
        if (!explicitAuthority && !review) return { ok: false, error: 'accept requires a reviewer verdict reference (review:<id> accept) or explicit Orchestrator authority' };
        const patch = { state: 'accepted', acceptedAt: iso(deps.now()), acceptedBy: by, reviewRef: review ? review[1] : null, lease: null };
        if (!expectedGate) return decided({ ok: true, job: save(job, patch) });
        const accepted = sameGate(job, expectedGate) && saveGate(job, patch);
        return accepted ? decided({ ok: true, job: accepted }) : { ok: false, error: 'stale-review-gate' };
      }
      if (decision === 'regate') {
        if (job.state !== 'awaiting-orchestrator' || job.steps.qualityGate?.status !== 'failed') {
          return { ok: false, error: 'regate requires a failed quality gate hold' };
        }
        const steps = { ...job.steps };
        delete steps.qualityGate;
        const resumed = store.put({ ...job, steps, state: 'verifying', summary: null, requires: [], reportedAt: null, lease: null }, {
          ifCurrent: (current) => isDeepStrictEqual(current, job)
        });
        return resumed ? decided({ ok: true, job: resumed }) : { ok: false, error: 'assessment_changed' };
      }
      // The Orchestrator may overrule a JEV escalation (or a JEV outage) for one task. It is recorded
      // as an override, never as a JEV approval, is never cached as a policy, and the next run still
      // re-checks eligibility and readiness before it dispatches.
      if (decision === 'authorize') {
        if (/^hermes/i.test(String(by))) return { ok: false, error: 'only the Orchestrator can overrule JEV' };
        const v = job.steps.jev;
        if (job.state !== 'awaiting-orchestrator' || !v || v.outcome === 'accept') return { ok: false, error: 'nothing to authorize: the task is not held on a JEV escalation or outage' };
        if (typeof agent !== 'string' || !agent.trim()) return { ok: false, error: 'an agent is required to authorize an override' };
        const proposalError = (proposed) => {
          if (agent === proposed?.agent && (model === undefined || model === proposed.model)) return null;
          const named = model === undefined ? agent : `${agent}/${model}`;
          return { ok: false, error: 'proposal_changed',
            detail: `held for ${proposed?.agent ?? 'unknown'}/${proposed?.model ?? 'unknown'}, authorize named ${named}` };
        };
        const proposed = job.steps.local?.proposed;
        const mismatch = proposalError(proposed);
        if (mismatch) return mismatch;
        if (!String(note || '').trim()) return { ok: false, error: 'a note is required to overrule JEV' };
        if (isUntrusted(job.task.channel)) {
          // Same rule as the dispatch re-check: the paths must still be valid AND be the ones that
          // were checked and stored (T17b round-2 review S1).
          const paths = checkTaskPaths(job.task, { roots: deps.projectRoots });
          const changed = paths.ok && (paths.projectRoot !== job.task.projectRoot || (job.task.brief && paths.brief !== job.task.brief));
          if (!paths.ok || changed) return { ok: false, error: 'rejected_at_boundary', errors: paths.ok ? ['task paths changed since they were checked'] : paths.errors, detail: (paths.ok ? ['task paths changed since they were checked'] : paths.errors).join('; ') };
        }
        const override = {
          ...v, outcome: 'accept', via: 'orchestrator-override', jevOutcome: v.outcome,
          overriddenBy: by, note: String(note).slice(0, 500), at: iso(deps.now()),
          namedAgent: agent, namedModel: model === undefined ? proposed.model ?? null : model,
          fleetHash: job.steps.local?.fleetHash ?? null
        };
        let currentJob;
        // Persist the override only while the hold we validated is still current.
        const authorized = save(job, { state: 'queued', lease: null, steps: { jev: override } }, {
          ifCurrent: (current) => {
            currentJob = current;
            return isDeepStrictEqual(current, job);
          }
        });
        if (!authorized) return proposalError(currentJob?.steps.local?.proposed) || { ok: false, error: 'assessment_changed' };
        return decided({ ok: true, job: authorized });
      }
      if (decision === 'cancel') {
        const priorState = job.state;
        const dispatchPending = job.steps?.dispatch?.status === 'requested';
        const cancelled = save(job, {
          state: 'cancelled',
          lease: null,
          ...(dispatchPending && {
            steps: {
              cancelStop: {
                ok: false,
                pending: true,
                detail: 'dispatch pending; worker is stopped when the dispatch is acknowledged',
                at: iso(deps.now())
              }
            }
          })
        }, ifCurrent ? {
          ifCurrent: (current) => isDeepStrictEqual(current, job) && ifCurrent(current)
        } : undefined);
        if (!cancelled) return { ok: false, error: 'assessment_changed' };
        let finalJob = cancelled;
        if (!dispatchPending && ['dispatched', 'running', 'verifying'].includes(priorState)) {
          finalJob = stopCancelledWorker(cancelled);
        }
        return decided({ ok: true, job: finalJob });
      }
      if (decision === 'reassess') return decided(api.submit({ ...job.task, correlationId: job.correlationId }, {
        reassess: `Orchestrator ${by} requested reassessment`, channel: job.task.channel || 'legacy',
        generatedBrief: job.task.generatedBrief === true
      }));
      if (decision === 'retry' || decision === 'reassign') {
        if (job.state === 'cancelled') return { ok: false, error: 'assessment_cancelled', job };
        if (advisoryReview(job)) return { ok: false, error: 'advisory reviews are never replaced' };
        const failedAgent = job.failure?.agent || job.steps.dispatch?.agent;
        const newExclusions = list(excludeAgents ?? (decision === 'reassign' ? failedAgent : null));
        const reviewOf = job.task.reviewOf;
        const parent = reviewOf && store.get(reviewOf.assessmentId);
        const gate = parent?.steps?.reviewGate;
        if (gate?.jobs?.includes(job.id)) {
          if (parent.run === reviewOf.run) {
            const resume = parent.state === 'awaiting-orchestrator';
            if ((resume || parent.state === 'verifying') && pendingReviewHold(job)) {
              const preDispatchClass = job.steps.jev?.jevClass === 'objects' ? 'pre-dispatch-objects' : 'pre-dispatch-hold';
              // F1: the gate-review replacement resolves the reviewer under the
              // gate's own project, so a bound strategy's reviewer applies.
              const result = replaceGateReview(parent, job, { by, resume, retry: decision === 'retry',
                excludeAgents: newExclusions, roles: deps.readRoles({ project: parent.project ?? parent.task?.project }), preDispatchClass });
              const needsHold = replacementNeedsHold(result);
              if (!resume && (result.error === reviewReplacementLimitError || needsHold)) {
                holdReviewGate(parent, reviewReplacementFailure(job, result.error), {
                  failureHold: needsHold ? job.id : null, pending: [job]
                });
              }
              return decided(result);
            }
            if (resume) {
              const legacy = legacyFailureOnly(parent, job);
              if (gate.failureHold === job.id || legacy) {
                // F1: same project routing for the resumed/legacy replacement path.
                return decided(replaceGateReview(parent, job, { by, resume, legacy, retry: decision === 'retry',
                  excludeAgents: newExclusions, roles: deps.readRoles({ project: parent.project ?? parent.task?.project }) }));
              }
              if (gate.failureHold === null && gateWorkerFailure(job)) {
                return { ok: false, error: 'parent held for other reasons' };
              }
            }
          }
          return { ok: false, error: 'gate review must be replaced through the gate' };
        }
        // A repeated decision refers to the same replacement, even after it
        // dispatched. It must never reopen the plan task for another attempt.
        const existing = store.view().find((row) => row.project === job.project && row.task.recovery?.failedAttempt === job.id);
        if (existing) return { ok: true, duplicate: true, job: structuredClone(existing) };
        const recommendation = job.failure?.recommendation;
        // Older holds can still have a commit count in the worker's completion evidence.
        const continueFromBranch = recommendation?.continueFromBranch ?? (recommendation?.failureClass === 'timeout'
          && (job.failure?.evidence?.commits ?? job.steps.completion?.commits) > 0);
        const continueFrom = decision === 'retry' && continueFromBranch ? job.steps.dispatch?.branch ?? null : null;
        const recovery = {
          authorizedBy: by, failedAttempt: job.id,
          excludeAgents: [...new Set([...(job.task.recovery?.excludeAgents || []), ...newExclusions])]
        };
        if (job.task.planId) {
          const authorized = updatePlan(job, (current) => {
            const taskId = job.task.planTaskId || job.task.id;
            const task = current.tasks.find((row) => row.id === taskId);
            if (task?.dispatch?.attemptId !== job.id) return { ok: false, error: 'stale-attempt' };
            return authorizeRecovery(current, { taskId, decision, by, note, excludeAgents: recovery.excludeAgents, at: deps.now() });
          });
          if (!authorized.ok) return authorized;
        }
        save(job, { state: 'superseded', lease: null });
        return decided(api.submit({ ...job.task, continueFrom, recovery, correlationId: job.correlationId }, {
          channel: job.task.channel || 'legacy', generatedBrief: job.task.generatedBrief === true
        }));
      }
      return { ok: false, error: `unsupported decision: ${decision}` };
    },
    // Poll worker status asynchronously; external assessment runs only for
    // jobs needing a stage or a newly observed failure needing recovery.
    async tick({ maxRuns = Infinity } = {}) {
      const now = deps.now();
      const caps = deps.readCaps();
      const capsHash = capabilitiesHash(caps);
      const registryVersion = deps.readRegistryVersion();
      const triggered = [];
      // Recover durable terminal coordination emissions before checking worker status.
      const recoveredTerminalIds = new Set();
      const dispatchedJobs = [];
      for (const pending of store.view()) {
        if (pending.steps?.completion?.terminalEmit?.pending) {
          recoveredTerminalIds.add(pending.id);
          emitPendingTerminal(pending);
        }
        if (pending.state === 'dispatched') dispatchedJobs.push(pending);
      }
      // Consume runtime completions before checking freed capacity.
      const pendingCompletions = [];
      const localStatuses = new Map();
      // Poll local statuses first so the process sample is shared and only taken for running jobs.
      for (const pending of recoveredTerminalIds.size ? store.view() : dispatchedJobs) {
        if (pending.state !== 'dispatched') continue;
        const { claim, ...recorded } = pending.steps.completion || {};
        if (Date.parse(claim?.until) > now) continue;
        const runtime = pending.steps.dispatch?.runtime;
        const remote = runtime && runtime !== 'agent-dispatch';
        const key = `${pending.id}:${pending.run}`;
        pendingCompletions.push({ pending, recorded, remote, key });
        if (!remote) localStatuses.set(key, await deps.readStatus(pending));
      }
      for (const key of orphanSuspects.keys()) {
        if (localStatuses.get(key)?.state !== 'running') orphanSuspects.delete(key);
      }
      const processLines = [...localStatuses.values()].some((status) => status?.state === 'running')
        ? deps.readProcessLines() : null;
      const sampledAt = deps.now();
      const ingestCompletion = async ({ pending, recorded, remote, key }) => {
        const { branch, agent, at } = pending.steps.dispatch || {};
        // An ingested bridge result or exhausted poll sequence can be finalized after a restart.
        const resume = remote && (recorded.artifactsIngested || recorded.statusError);
        let status;
        let statusError = remote ? null : undefined;
        if (resume) status = recorded;
        else if (remote) {
          try {
            status = await deps.readStatus(pending);
            if (status?.ok === false) statusError = String(status.error || 'adapter_status_error').slice(0, 300);
          } catch (error) {
            statusError = String(error?.code || error?.cause?.code || error?.message || 'adapter_status_error').slice(0, 300);
          }
          if (statusError) status = null;
        } else {
          status = localStatuses.get(key);
        }
        let orphaned = false;
        if (!remote && status?.state === 'running' && processLines !== null) {
          if (!agent || !branch || !(sampledAt - Date.parse(at) > ORPHAN_GRACE_MS)
            || dispatcherRunning(processLines, agent, branch)) {
            orphanSuspects.delete(key);
          } else {
            const firstSeen = orphanSuspects.get(key);
            if (firstSeen === undefined) orphanSuspects.set(key, sampledAt);
            else if (sampledAt - firstSeen >= ORPHAN_CONFIRM_MS) {
              // The dispatcher may have written a final status just before exiting.
              status = await deps.readStatus(pending);
              orphaned = status?.state === 'running';
              if (orphaned) status = { state: 'failed', exit: null, commits: null, finished: iso(sampledAt), worktree: status.worktree };
              else orphanSuspects.delete(key);
            }
          }
        }
        const terminal = ['done', 'failed', 'setup-failed', 'timeout'].includes(status?.state);
        if (!remote && !terminal) return;
        if (pending.steps?.completion?.terminalEmit?.pending) {
          if (!recoveredTerminalIds.has(pending.id)) emitPendingTerminal(pending);
          return;
        }
        const pendingTerminal = store.get(pending.id);
        if (pendingTerminal?.steps?.completion?.terminalEmit) {
          if (pendingTerminal.steps.completion.terminalEmit.pending && !recoveredTerminalIds.has(pending.id)) {
            emitPendingTerminal(pendingTerminal);
          }
          return;
        }
        const observation = terminal ? { completedAt: status.finished || (remote && status.at) || iso(now), commits: status.commits,
          branch, state: status.state, exit: status.exit, ...(orphaned && { orphaned: true }) } : { branch };
        let job = store.claimCompletion(pending.id, observation, { run: pending.run, now: deps.now(), leaseMs: deps.config.leaseMs, statusError });
        if (!job) {
          if (remote && status?.state === 'question') {
            const detail = String(status.detail || 'The worker requested input.').slice(0, 1200);
            const questioned = store.recordRuntimeQuestion(pending.id, { run: pending.run, detail, now: deps.now() });
            if (questioned) emitReport(questioned, 'needs-clarification', detail, ['orchestrator-clarification']);
          }
          return;
        }
        if (orphaned) orphanSuspects.delete(key);
        let { claim: _claim, ...completion } = job.steps.completion;
        if (completion.terminalEmit?.pending) {
          emitPendingTerminal(job);
          return;
        }
        if (completion.artifactsIngested || completion.statusError) status = completion;
        try {
          if (remote && !completion.artifactsIngested && status.state === 'done') {
            const result = await materializeArtifacts({
              projectRoot: job.task.projectRoot, base: job.task.base || 'HEAD', branch,
              allowedFiles: job.task.files, artifacts: status.artifacts, author: agent, exec: deps.exec
            });
            status = result.ok ? { state: 'done', exit: 0, commits: result.commits }
              : { state: 'failed', exit: 1, commits: 0, artifactError: result.error };
            completion = { ...completion, ...status, artifactsIngested: true, ...(!result.ok && { detail: result.error }) };
            job = store.updateClaimedCompletion(job, completion, deps.now());
            if (!job) return;
          }
          const review = isReview(job.task);
          const cleanExit = status.state === 'done' && status.exit === 0;
          if (review && cleanExit) {
            completion.reviewVerdict = await hasReviewOutput(job, overrides.exec, {
              worktree: remote ? undefined : status.worktree, verdictOnly: true
            });
          }
          if (cleanExit && (review ? completion.reviewVerdict : status.commits > 0)) {
            if (job.task.planId) {
              const marked = updatePlan(job, (current) => {
                const taskId = job.task.planTaskId || job.task.id;
                const task = current.tasks.find((row) => row.id === taskId);
                if (task?.dispatch?.attemptId !== job.id) return { ok: false, error: 'stale-attempt' };
                if (current.state === 'cancelled' || !['dispatched', 'running', 'verifying'].includes(task.state)) {
                  return { ok: false, error: 'task-not-active' };
                }
                return markVerifying(current, { taskId, at: iso(now) });
              });
              if (!marked.ok) {
                if (marked.error === 'stale-attempt' && job.task.taskType === 'review') supersedeStaleReview(job);
                else block(job, `worker completed but plan could not enter verification: ${marked.error}`, ['orchestrator-decision'], 'awaiting-orchestrator');
                return;
              }
            }
            const event = terminalEvent(job, 'worker.done', { from: job.steps.dispatch.agent, to: 'hermes', agent: job.steps.dispatch.agent,
              status: 'done', data: completion });
            const output = review ? 'a verdict' : `${status.commits} commit(s)`;
            job = store.markTerminalEmitPending(job, {
              state: 'verifying', summary: `Worker ${agent} completed ${branch} with ${output}; awaiting verification.`,
              completion, event, now: deps.now()
            });
            if (!job) return;
            emitReport(job, 'verifying', job.summary, []);
            emitPendingTerminal(job);
          } else {
            const error = status.artifactError || completion.statusError
              || (completion.reviewVerdict === false ? 'cannot read review files: missing verdict' : null);
            const result = await api.failure({ assessmentId: job.id, stopped: !completion.statusError,
              summary: orphaned
                ? `worker dispatcher not running on ${branch}: run ended without a final status (killed or host restart)`
                : `worker ${status.state} on ${branch}: ${error ? `${error}, ` : ''}exit ${status.exit ?? 'unknown'}, commits ${status.commits ?? 'unknown'}`,
              log: orphaned ? await readLogTail(status.worktree) : status.logTail, exitCode: status.exit, commits: status.commits,
              evidence: completion }, { reviewVerdict: completion.reviewVerdict });
            if (!result.ok) {
              const current = store.get(job.id);
              if (result.error === 'stale-attempt' && current.task.taskType === 'review') supersedeStaleReview(current);
              else block(current, `completion failure could not be recorded: ${result.error}`, ['orchestrator-decision'], 'awaiting-orchestrator');
            }
          }
        } catch (e) {
          const current = store.get(job.id);
          if (current?.state === 'dispatched' && current.run === job.run) {
            block(current, `completion ingestion failed: ${String(e.message || e).slice(0, 300)}`, ['orchestrator-decision'], 'awaiting-orchestrator');
          }
        }
      };
      for (const completion of pendingCompletions) {
        if (completion.remote && advisoryReview(completion.pending)) {
          runAdvisory(completion.pending.id, () => ingestCompletion(completion));
        } else {
          await ingestCompletion(completion);
        }
      }
      const planIntake = { skipped: [] };
      if (deps.planIntake) {
        try {
          const { submitReadyPlanTasks } = await deps.importPlanIntake();
          const { submitted, skipped } = submitReadyPlanTasks({
            planStore: deps.planStore, store, submit: (pkg, opts) => api.submit(pkg, opts),
            briefDir: path.join(path.dirname(store.file), 'plan-briefs'), now: deps.now
          });
          for (const id of submitted) triggered.push({ id, reason: 'plan intake' });
          planIntake.skipped = skipped;
          // The intake helper reports scan-level failures without plan or task IDs.
          const scanFailure = skipped.find(({ planId, taskId }) => planId === null && taskId === null);
          if (scanFailure) planIntake.error = scanFailure.reason;
        } catch (error) {
          planIntake.error = String(error?.message ?? error);
        }
      }
      const intakeError = planIntake.error;
      if (intakeError !== previousPlanIntakeError) {
        previousPlanIntakeError = intakeError;
        if (intakeError !== undefined) {
          deps.inbox({
            type: 'supervision.report', id: randomUUID(), at: iso(now),
            to: 'claude', actor: 'hermes', from: 'hermes', status: 'blocked', severity: 'high',
            project: null, agent: null, detail: `Plan intake failed: ${intakeError.slice(0, 300)}`,
            requires: ['orchestrator-decision'], data: { source: 'plan-intake' }
          });
        }
      }
      // Share the worktree listing between overdue checks and verdict validation.
      const worktreeLists = new Map();
      const exec = overrides.exec || execFileAsync;
      const listReviewWorktrees = (bin, args, options) => {
        const root = args[1];
        if (!worktreeLists.has(root)) {
          worktreeLists.set(root, Promise.resolve().then(() => exec(bin, args, options)).catch((error) => {
            worktreeLists.delete(root);
            throw error;
          }));
        }
        return worktreeLists.get(root);
      };
      const readGateVerdicts = overrides.readVerdicts || ((jobs) => readVerdicts(jobs, { exec: listReviewWorktrees }));
      const checkedReviewVerdicts = new Map();
      const checkReviewVerdict = (job) => {
        if (!checkedReviewVerdicts.has(job.id)) {
          checkedReviewVerdicts.set(job.id, reviewVerdictOnDisk(job, listReviewWorktrees));
        }
        return checkedReviewVerdicts.get(job.id);
      };
      const verifying = store.view().filter((job) => job.state === 'verifying');
      for (const job of verifying) {
        if (isReview(job.task) && needsReviewVerdictCheck(job) && reviewVerdictOverdue(job, now)) {
          await reportOverdueReview(job, now, checkReviewVerdict);
        }
      }
      // Review the results just ingested, without recursively reviewing review jobs.
      // Each job resolves roles through its own project: bound strategies
      // supply the revision, unbound projects use the global roles.
      reviewGate: for (let job of verifying) {
        if (isReview(job.task)) continue;
        const roles = deps.readRoles({ project: job.task.project });
        const reviewerPolicy = roleConfig(roles.roles || roles, 'reviewer').reviewerPolicy;
        // The plan gate's rule keeps high-impact work at automatic review or higher.
        const gated = requiresReview(job.task, reviewerPolicy);
        if (!gated && reviewerPolicy !== 'advisory') continue;
        try {
          let gate = job.steps.reviewGate;
          let fleet;
          if (!gate || job.task.taskType !== 'research') {
            fleet = deps.readFleet(job.task.projectRoot);
            job = store.get(job.id);
            if (job?.state !== 'verifying') continue;
            gate = job.steps.reviewGate;
            if (!gate && (!fleet.ok || fleet.assignmentSource !== 'local')) {
              const reason = `review gate requires the project checkout fleet.json: ${fleet.error || 'assignmentSource is not local'}`;
              if (gated) block(job, reason, ['orchestrator-decision'], 'awaiting-orchestrator');
              else report(job, 'verifying', reason);
              continue;
            }
          }
          const profile = !gate ? resolveReviewerProfile(fleet?.policy, roles) : null;
          if (profile && !profile.ok) {
            block(job, profile.error, ['orchestrator-decision'], 'awaiting-orchestrator');
            continue;
          }
          let qualityRefs;
          if (deps.runQualityGate && job.task.taskType !== 'research' && fleet?.policy?.qualityLadder?.enabled !== false) {
            const qualityGate = job.steps.qualityGate;
            if (!qualityGate || qualityGate.status === 'running') {
              startQualityGate(job, fleet);
              continue;
            }
            if (qualityGate.status === 'failed') {
              const rung = qualityGate.rungs.find(({ ok }) => !ok);
              const failureCount = rung.failures?.length;
              const reason = failureCount
                ? (rung.failures[0].name + (failureCount > 1 ? ` (+${failureCount - 1} more)` : '')).slice(0, 300)
                : rung.tail.trim().split(/\r?\n/).at(-1).trim().slice(0, 300) || `exit ${rung.exitCode ?? 'unknown'}`;
              const outcome = rung.id === 'setup' ? 'error' : 'failed';
              const detail = `quality gate ${outcome}: ${rung.id}: ${reason}`;
              reportGate(job, 'awaiting-orchestrator', `Hermes held ${job.taskId}: ${detail}`, {
                requires: ['orchestrator-decision'], data: { qualityGate }, blockedDetail: detail,
                ifCurrent: (current) => isDeepStrictEqual(current, job)
              });
              continue;
            }
            if (qualityGate.base && qualityGate.head) qualityRefs = { base: qualityGate.base, head: qualityGate.head };
          }
          if (!gate) {
            // Use the same routing, model and readiness checks as dispatch.
            // Busy eligible reviewers stay in the pool and queue normally.
            const pool = gateReviewerPool(job, fleet);
            const selection = reviewersFor(job, { roles, lanes: pool.lanes, profile: profile.implicit ? undefined : profile });
            const refs = qualityRefs || (selection.reviewers.length || selection.advisory.length
              ? await reviewedRefsFor(job, { exec: overrides.exec }) : {});
            job = store.get(job.id);
            if (job?.state !== 'verifying') continue;
            gate = job.steps.reviewGate;
            if (!gate) {
              // Gate reasons block acceptance. The fallback remains recorded separately.
              const reasons = selection.reasons.filter((reason) => reason !== selection.fallbackReason);
              gate = { ...selection, ...refs, reasons: [...reasons, ...pool.reasons],
                policy: reviewerPolicy, at: iso(now), jobs: [], advisoryJobs: [] };
              job = stage(job, 'reviewGate', gate);
            }
          }
          if (gate.hold) {
            holdReviewGate(job, gate.reasons.join('; '));
            continue;
          }
          // Save the selected pool before submission; deterministic packages
          // resume safely if a process stops midway through these submissions.
          if (gate.jobs.length !== gate.reviewers.length) {
            const ids = gate.reviewers.map((reviewer) => ensureGateReview(job, reviewer, triggered));
            job = store.get(job.id);
            if (job?.state !== 'verifying') continue;
            gate = job.steps.reviewGate;
            if (gate.jobs.length !== ids.length) {
              gate = { ...gate, jobs: ids };
              job = save(job, { steps: { reviewGate: gate } });
            }
          }
          if ((gate.advisoryJobs || []).length < (gate.advisory || []).length) {
            const ids = [];
            for (const reviewer of gate.advisory) {
              try { ids.push(ensureGateReview(job, reviewer, triggered, { advisory: true })); }
              catch { /* An advisory submission can be retried while the blocking reviews are pending. */ }
            }
            if (ids.length !== gate.advisoryJobs.length) {
              gate = { ...gate, advisoryJobs: ids };
              job = saveGate(job, { steps: { reviewGate: gate } });
              if (!job) continue;
            }
          }
          const priorAdvisoryVerdicts = gate.advisoryVerdicts || [];
          const readyAdvisories = (gate.advisoryJobs || []).map((id) => store.get(id))
            .filter((review) => (review?.state === 'verifying'
              || (review?.state === 'cancelled' && review.failure?.advisoryUnavailable === true))
              && !priorAdvisoryVerdicts.some(({ jobId }) => jobId === review.id));
          if (readyAdvisories.length) {
            const results = await Promise.all(readyAdvisories.map(async (review) => {
              if (review.state === 'cancelled') {
                return { jobId: review.id, ok: false, verdict: null, unavailable: true,
                  failureClass: review.failure.failureClass, errors: [review.summary] };
              }
              try {
                const [result] = await readGateVerdicts([review]);
                if (result) return result;
                throw new Error('no verdict result');
              } catch (error) {
                return { jobId: review.id, ok: false, verdict: null,
                  errors: [`cannot read review files: ${error?.message ?? error}`] };
              }
            }));
            const current = store.get(job.id);
            if (!sameGate(current, job)) continue;
            gate = { ...current.steps.reviewGate, advisoryVerdicts: [...priorAdvisoryVerdicts, ...results] };
            job = saveGate(current, { steps: { reviewGate: gate } });
            if (!job) continue;
          }
          const reviewJobs = gate.jobs.map((id) => store.get(id));
          if (reviewJobs.some((review) => !review)) throw new Error('registered review assessment is missing');
          // A pre-dispatch hold stays pending for the Orchestrator unless JEV objected to the reviewer.
          const failed = reviewJobs.filter((review) => pendingReviewHold(review)
            ? review.steps.jev?.jevClass === 'objects'
            : ['blocked', 'needs-clarification', 'awaiting-orchestrator', 'dispatch-unknown', 'cancelled', 'superseded'].includes(review.state));
          const reasons = [...gate.reasons];
          const finished = reviewJobs.every((review) => review.state === 'verifying');
          const readyVerdicts = [];
          if (finished || failed.length) {
            for (const review of reviewJobs) {
              if (review.state !== 'verifying' && !review.failure?.reviewOutput) continue;
              // A legacy completion can predate the verdict check. Let its
              // timeout handle missing output, while validating any file found.
              if (!overrides.readVerdicts && review.state === 'verifying' && needsReviewVerdictCheck(review)
                && (review.steps.completion || reviewVerdictOverdue(review, now))
                && await checkReviewVerdict(review) !== true) continue;
              readyVerdicts.push(review);
            }
          }
          if (readyVerdicts.length && (failed.length || readyVerdicts.length === reviewJobs.length)) {
            const verdicts = await readGateVerdicts(readyVerdicts);
            const notes = [];
            for (const result of verdicts) {
              if (!result.ok) reasons.push(`review ${result.jobId}: ${result.errors.join('; ')}`);
              const findings = Array.isArray(result.verdict?.findings) ? result.verdict.findings : [];
              for (const finding of findings) {
                if (finding.severity === 'blocking') reasons.push(`${finding.id} blocking: ${finding.summary}`);
                if (finding.severity === 'should-fix') notes.push(`${finding.id} should-fix: ${finding.summary}; T29: return small fixes within the brief's Files to the worker; otherwise create a linked follow-up`);
              }
              if (result.ok && !isCleanAccept(result.verdict)) reasons.push(`review ${result.jobId} rejected`);
            }
            // Do not overwrite a concurrent cancellation/decision after file IO.
            const current = store.get(job.id);
            if (!sameGate(current, job)) continue;
            job = current;
            const { verdicts: storedVerdicts, notes: storedNotes } = job.steps.reviewGate || {};
            if (JSON.stringify({ verdicts, notes }) !== JSON.stringify({ verdicts: storedVerdicts, notes: storedNotes })) {
              job = saveGate(job, { steps: { reviewGate: { ...gate, verdicts, notes } } });
              if (!job) continue;
            }
            if (gated && finished && !reasons.length) {
              const ref = gate.replaced?.findLast(({ replacement }) => gate.jobs.includes(replacement))?.replacement ?? reviewJobs[0].id;
              const accepted = api.decide({ assessmentId: job.id, decision: 'accept', by: 'hermes (review gate)', note: `review:${ref} accept` }, { expectedGate: job });
              if (accepted.error === 'stale-review-gate') continue;
              if (!accepted.ok) reasons.push(accepted.error);
            }
          }
          let failureHold = failed.length === 1 && !reasons.length && gateWorkerFailure(failed[0]) ? failed[0].id : null;
          const verdictsClear = !reasons.length;
          const pending = [];
          for (const review of failed) {
            const preDispatchClass = pendingReviewHold(review) ? 'pre-dispatch-objects' : null;
            const failureClass = preDispatchClass || gateFailureClass(review);
            const failure = review.failure;
            const completion = review.steps.completion;
            const falseDone = completion?.state === 'done' && completion.exit === 0;
            const recovery = failure?.recommendation;
            const retry = falseDone && failureClass === 'rate_limit' && recovery?.route === 'same';
            // Preserve the gate's hold on possible committed review work unless there
            // is a credits or rate-limit signal that can be handled by recovery.
            const holdsPossibleWork = falseDone && completion.commits > 0 && !['credits', 'rate_limit'].includes(failureClass);
            const mayReplace = gateWorkerFailure(review) && failureClass && failureClass !== 'task'
              && failure.evidence?.reviewVerdictWaitMs == null
              && (!falseDone || (recovery?.route !== 'orchestrator' && !holdsPossibleWork));
            if (verdictsClear && (preDispatchClass || mayReplace)) {
              if (retry && recovery.delayMinutes
                && now < Date.parse(failure.at) + recovery.delayMinutes * 60_000) continue;
              const by = 'hermes (review gate)';
              const prior = reviewReplacements(gate, review);
              const result = replaceGateReview(job, review, { by, roles, preDispatchClass, retry });
              if (result.error === 'stale-review-gate') continue reviewGate;
              if (result.ok) {
                job = store.get(job.id);
                gate = job.steps.reviewGate;
                triggered.push({ id: result.job.id, reason: 'review gate replacement' });
                notifyAutoRecovery(review, { decision: retry ? 'retry' : 'reassign', from: review.task.reviewOf.agent, to: result.job.task.reviewOf.agent,
                  failureClass, why: preDispatchClass ? 'JEV objected to the gate reviewer' : 'gate reviewer failed before producing a verdict',
                  authority: by, attempt: prior.length + 1, allowed: prior.length || preDispatchClass ? 2 : 1, next: result.job.id });
                continue;
              }
              if (failed.length === 1 && preDispatchClass && replacementNeedsHold(result)) failureHold = review.id;
              reasons.push(reviewReplacementFailure(review, result.error));
            }
            if (preDispatchClass) pending.push(review);
            reasons.push(...reviewFailureHistory(gate, review));
          }
          if (gated && reasons.length && (failed.length || finished)) {
            holdReviewGate(job, reasons.join('; '), { failureHold, pending });
          }
        } catch (error) {
          const current = store.get(job.id);
          if (current?.state === 'verifying') {
            if (gated) block(current, `review gate failed: ${error.message}`, ['orchestrator-decision'], 'awaiting-orchestrator');
            else report(current, 'verifying', `review gate failed: ${error.message}`);
          }
        }
      }
      // 0. pre-authorized recoveries whose wait (rate-limit reset, network backoff) is over
      for (const job of store.view()) {
        const sch = job.failure && job.failure.scheduled;
        if (!sch || sch.done || job.state !== 'awaiting-retry' || Date.parse(sch.at) > now) continue;
        const authority = sch.authority || `pre-authorized by ${job.task.authorization.by || 'orchestrator'}`;
        const r = api.decide({ assessmentId: job.id, decision: sch.decision, by: `hermes (${authority})`, note: `scheduled ${job.failure.recommendation.failureClass} recovery`, excludeAgents: sch.excludeAgents });
        if (r.error === 'assessment_cancelled') continue;
        if (!r.ok || !r.job) {
          block(store.get(job.id), `automatic recovery failed: ${r.error || 'no replacement assessment'}`, ['orchestrator-decision'], 'awaiting-orchestrator');
          continue;
        }
        save(store.get(job.id), { failure: { ...job.failure, scheduled: { ...sch, done: true } } });
        const rec = job.failure.recommendation;
        notifyAutoRecovery(job, { decision: sch.decision, from: job.failure.agent, to: rec.agent, failureClass: rec.failureClass, why: rec.why, authority, next: r.job.id });
        triggered.push({ id: r.job.id, reason: `scheduled ${job.failure.recommendation.failureClass} recovery` });
      }
      // 1. task packages delivered as coordination records (Orchestrator → Hermes)
      try {
        const events = [...deps.readEvents()].filter((event) => event.type === 'objective.submitted' && event.data?.taskPackage);
        store.backfillDeliveries(events, now);
        for (const e of events) {
          const r = api.submit({ ...e.data.taskPackage, correlationId: e.correlationId, fromCoordination: true }, { sourceEventId: e.id });
          if (r.ok && !r.duplicate) triggered.push({ id: r.job.id, reason: 'task received' });
        }
      } catch { /* the log may be unreadable for this account */ }
      // 2. Drop stale gate reviews before reconsidering qualified jobs.
      const previousChecks = availabilityChecks;
      availabilityChecks = new Map();
      let readyAgents;
      let fleetPins;
      for (const job of store.view()) {
        if (advisoryReviewPending(job)) {
          const parent = store.get(job.task.reviewOf.assessmentId);
          if (parent?.run === job.task.reviewOf.run && ['accepted', 'awaiting-orchestrator', 'cancelled'].includes(parent.state)) {
            cancelAdvisory(job.id);
            continue;
          }
        }
        const reviewOf = pendingGateReviewOf(job);
        if (reviewOf && !verifyingReviewAttempt(store.get(reviewOf.assessmentId), reviewOf, job)) {
          const dropped = store.dropStaleGateReview(job.id, now);
          if (dropped) emitReport(dropped, dropped.state, dropped.summary, dropped.requires);
          continue;
        }
        if (job.state !== 'qualified') continue;
        const local = job.steps.local || {};
        const fleet = deps.readFleet(job.task.projectRoot);
        const override = orchestratorOverride(job);
        const memo = previousChecks.get(job.id);
        const checks = memo && sameAssessmentRecord(job, memo.job) ? memo.checks : null;
        if (checks) availabilityChecks.set(job.id, memo);
        let reason = null;
        if (fleet.ok && local.fleetHash && fleet.hash !== local.fleetHash) reason = 'fleet assignment changed';
        else if (registryVersion && local.registryVersion && registryVersion !== local.registryVersion) reason = `capability evidence changed (snapshot ${local.registryVersion} -> ${registryVersion})`;
        else if (job.reportedAt && now - Date.parse(job.reportedAt) > deps.config.assessmentTtlMs) reason = 'assessment expired';
        else if (caps) {
          const waitingForCapacity = job.requires?.includes('capacity');
          const last = job.lastAvailabilityReassessedAt ? Date.parse(job.lastAvailabilityReassessedAt) : -Infinity;
          const coolingDown = now - last < deps.config.reassessCooldownMs;
          const capsChanged = local.capsHash && capsHash !== local.capsHash;
          const proposal = local.proposed ?? local.shortlist?.[0];
          let lossReason;
          if (proposal) {
            readyAgents ??= snapshotReadyAgents(caps);
            const agent = readyAgents.get(proposal.agent);
            if (agent?.headroomExhausted) lossReason = 'headroom-exhausted';
            // A verified pin can still be usable without an advertised model.
            else if (!agent?.models.has(proposal.model)) lossReason = 'proposal-unconfirmed';
            else if (fleet.ok && agent.currentModel !== proposal.model) {
              fleetPins ??= new Map();
              const fleetKey = fleet.hash ?? fleet;
              let pins = fleetPins.get(fleetKey);
              if (!pins) {
                pins = new Map();
                for (const lane of fleet.lanes) {
                  let agentPins = pins.get(lane.agent);
                  if (!agentPins) {
                    agentPins = { pinned: false, byLane: new Map() };
                    pins.set(lane.agent, agentPins);
                  }
                  // Any pin governs across duplicate lane names and for legacy proposals without a lane.
                  const pinned = !!lane.model;
                  agentPins.pinned ||= pinned;
                  agentPins.byLane.set(lane.lane, pinned || agentPins.byLane.get(lane.lane) === true);
                }
                fleetPins.set(fleetKey, pins);
              }
              const agentPins = pins.get(proposal.agent);
              const namedLane = typeof proposal.lane === 'string' && proposal.lane !== '';
              const pinned = namedLane ? agentPins?.byLane.get(proposal.lane) : agentPins?.pinned;
              if (pinned === false) lossReason = 'model-switched';
            }
          }
          const checkAvailability = !!lossReason || (capsChanged && !coolingDown);
          // Headroom and hidden runnable models can change without a new hash.
          const availabilityKey = lossReason ? `${capsHash}:${lossReason}` : capsHash;
          // Capacity can also change without a new hash, so poll its waiters live.
          let comparison = !waitingForCapacity && checks?.get(availabilityKey);
          if (waitingForCapacity || (checkAvailability && !comparison)) {
            const current = checkLocalEligibility(job.task, caps, fleet);
            const authorizationHold = rankLocalShortlist(current, job.steps.evidence?.rankings, override);
            if (waitingForCapacity) {
              reason = authorizationHold;
              if (!reason && current.status === 'eligible') reason = 'capacity freed';
              if (!reason && current.status === 'blocked') reason = AVAILABILITY_REASSESSMENT;
            }
            if (!reason && checkAvailability) {
              comparison = {
                changed: !isDeepStrictEqual(assignmentInputs(local), assignmentInputs(current)),
                lostLane: !current.shortlist.length || (proposal && !current.shortlist.some(({ agent, model }) =>
                  agent === proposal.agent && model === proposal.model))
              };
              if (!waitingForCapacity) {
                if (checks) checks.set(availabilityKey, comparison);
                else availabilityChecks.set(job.id, { job, checks: new Map([[availabilityKey, comparison]]) });
              }
            }
          }
          if (!reason && checkAvailability && comparison?.changed
            && (comparison.lostLane || (capsChanged && !coolingDown))) {
            reason = AVAILABILITY_REASSESSMENT;
          }
        }
        if (reason) {
          availabilityChecks.delete(job.id);
          // Same rule as api.submit for untrusted channels (T17b round-3 N2, T17d): re-check the stored
          // paths before a reassessment resubmits them; a job whose paths no longer pass is held.
          if (isUntrusted(job.task.channel)) {
            const paths = checkTaskPaths(job.task, { roots: deps.projectRoots });
            const changed = paths.ok && (paths.projectRoot !== job.task.projectRoot || (job.task.brief && paths.brief !== job.task.brief));
            if (!paths.ok || changed) {
              block(job, `reassessment refused: task paths changed or no longer valid (${paths.ok ? 'canonical path differs from the checked one' : paths.errors.join('; ')})`, ['orchestrator-decision'], 'awaiting-orchestrator', { paths });
              continue;
            }
          }
          const availability = reason === 'capacity freed'
            || reason === AVAILABILITY_REASSESSMENT
            || reason === 'assessment expired'
            || String(reason).startsWith('capability evidence changed');
          // A named override still pins the proposal after a fleet change. Its verdict
          // is reusable only if carriedVerification accepts the original fleet hash.
          const carry = override && (availability || override.namedAgent) ? {
            key: override.key, fleetHash: override.fleetHash,
            via: override.via, overriddenBy: override.overriddenBy, note: override.note,
            jevOutcome: override.jevOutcome, probability: override.probability ?? null,
            confidence: override.confidence ?? null, provider: override.provider ?? null,
            model: override.model ?? null, fetchedAt: override.fetchedAt ?? null, error: override.error ?? null,
            fromRun: job.run,
            namedAgent: override.namedAgent ?? job.steps.local?.proposed?.agent ?? null,
            namedModel: override.namedModel ?? job.steps.local?.proposed?.model ?? null
          } : null;
          const r = store.submit(job.task, { now, reassess: reason, expected: job, ...(carry ? { carry } : {}) });
          if (!r.duplicate) triggered.push({ id: r.job.id, reason });
        }
      }
      // 3. run queued jobs and resume expired leases (restart recovery)
      const runnable = (j) => j && (j.state === 'queued' || j.state === 'running') && (!j.lease || Date.parse(j.lease.until) <= deps.now());
      const ran = [];
      // Assess sequentially: each local eligibility check sees the preceding
      // dispatch, so draining the queue cannot overbook a lane or project.
      const runnableJobs = store.view().filter(runnable);
      const blockingJobs = runnableJobs.filter((job) => !advisoryReview(job));
      for (const job of blockingJobs.slice(0, maxRuns)) {
        if (!runnable(store.get(job.id))) continue; // another runner may have claimed it while we awaited
        const r = await api.run(job.id);
        ran.push({ id: job.id, state: r.job && r.job.state, ok: r.ok });
      }
      const advisoryJobs = runnableJobs.filter(advisoryReview).slice(0, Math.max(0, maxRuns - ran.length));
      if (advisoryJobs.length) {
        runAdvisory(advisoryQueue, async () => {
          for (const job of advisoryJobs) {
            if (runnable(store.get(job.id))) await api.run(job.id);
          }
        });
      }
      return { checkedAt: iso(now), triggered, ran, planIntake };
    }
  };
  return api;
}

export function assessmentSummary(job, local, evidence, verification, now = Date.now()) {
  const p = local.proposed;
  const records = (evidence.records || []).filter((r) => r.requested && r.requested.agent === p.agent);
  const ev = records.map((r) => `${r.source} ${r.status}${r.matched ? ' ' + (r.matched.slug || r.matched.id) : ''}${r.fetchedAt ? ` (${ageText(now - Date.parse(r.fetchedAt))}${r.cached ? ', cached' : ''})` : ''}`).join('; ') || 'none';
  const probability = verification.probability != null ? ` p=${verification.probability}` : '';
  let jev = `JEV ${verification.outcome}${probability}`;
  if (verification.via === 'policy') jev = `Reused JEV-reviewed policy ${verification.policyRef}`;
  if (verification.via === 'orchestrator-override') jev = `JEV ${verification.jevOutcome}${probability}, overruled by ${verification.overriddenBy}: ${verification.note}`;
  if (verification.via === 'advisory-review') jev = `JEV ${verification.jevOutcome}${probability}, proceeded as an advisory review`;
  if (verification.via === 'policy-advisory-routine') jev = `JEV ${verification.jevOutcome}${probability}, proceeded under ${verification.policyRef}`;
  if (verification.via === 'policy-unsure') {
    jev = `JEV escalate (unsure) p=${verification.probability ?? 'unknown'} conf=${verification.confidence ?? 'unknown'}, proceeded under jev-unsure-policy (impact ${verification.impactLevel})`;
  }
  return `Selected ${p.agent}/${p.model}${p.reasoning ? ' (' + p.reasoning + ')' : ''}: assigned, ready and dispatchable in ${job.project}${p.rank ? `, recommend_model rank #${p.rank}` : ', not ranked by recommend_model'}, ${local.shortlist.length} eligible lane(s). Evidence: ${ev}. ${jev}.`;
}

async function dispatchedWorktreeDirs(jobs, exec) {
  const branchesByRoot = new Map();
  for (const job of jobs) {
    const root = job.task?.projectRoot;
    const branch = job.steps?.dispatch?.branch;
    if (job.state !== 'dispatched' || !root || !branch) continue;
    if (!branchesByRoot.has(root)) branchesByRoot.set(root, new Set());
    branchesByRoot.get(root).add(`branch refs/heads/${branch}`);
  }
  const dirs = new Set();
  await Promise.all([...branchesByRoot].map(async ([root, branches]) => {
    try {
      // Match readRunStatus's Git lookup, including custom worktree locations.
      const { stdout } = await exec('git', ['-C', root, 'worktree', 'list', '--porcelain', '-z'], {
        encoding: 'utf8', timeout: 5000, maxBuffer: 1024 * 1024
      });
      for (const entry of stdout.split('\0\0')) {
        const fields = entry.split('\0');
        if (!fields.some((field) => branches.has(field))) continue;
        const dir = fields.find((field) => field.startsWith('worktree '))?.slice(9);
        if (dir) dirs.add(dir);
      }
    } catch { /* Git lookup unavailable for this project; polling still runs. */ }
  }));
  return dirs;
}

function watchedFileVersion(file) {
  if (!file) return null;
  try {
    const stat = fs.statSync(file, { bigint: true });
    const identity = `${stat.dev}:${stat.ino}`;
    return { identity, size: stat.size, key: `${identity}:${stat.size}:${stat.mtimeNs}` };
  } catch { return null; }
}

export function startAssessmentSupervisor({ intervalMs = ASSESSMENT_DEFAULTS.tickMs, assessor = null, onReport = null,
  watch = fs.watch, debounceMs = 250, sweepGateDirs = false, sweepTmpDir = gateTmpDir(),
  sweepImpl = sweepStaleGateDirs } = {}) {
  const a = assessor || createAssessor({ runQualityGate });
  const store = a.deps?.store;
  const storeFile = store?.file;
  const worktreeWatchers = new Map();
  let storeWatcher = null;
  let storeVersion = null;
  let debounce = null;
  let running = false;
  let pending = false;
  let pendingStoreEvent = false;
  let stopped = false;
  let last = null;

  const requestTick = () => {
    if (stopped) return;
    clearTimeout(debounce);
    if (running) { pending = true; return; }
    debounce = setTimeout(tick, debounceMs);
    debounce.unref?.();
  };
  const watchFile = (dir, name, onChange, onError) => {
    try {
      const watcher = watch(dir, { recursive: false, persistent: false }, (_, filename) => {
        if (filename == null || filename === name) onChange(filename);
      });
      watcher.on('error', () => { watcher.close(); onError(); });
      return watcher;
    } catch { return null; }
  };
  const refreshStoreWatcher = () => {
    if (!storeFile || storeWatcher) return;
    storeWatcher = watchFile(path.dirname(storeFile), path.basename(storeFile), (filename) => {
      const version = watchedFileVersion(storeFile);
      if (version?.key === storeVersion?.key && (version || filename == null)) return;
      if (running) pendingStoreEvent = true;
      else requestTick();
    }, () => { storeWatcher = null; });
  };
  const refreshWorktreeWatchers = async () => {
    const jobs = typeof store?.view === 'function' ? store.view() : (store?.list?.() || []);
    const dirs = await dispatchedWorktreeDirs(jobs, a.deps?.exec ?? execAsync);
    if (stopped) return;
    for (const [dir, watcher] of worktreeWatchers) {
      if (dirs.has(dir)) continue;
      watcher.close();
      worktreeWatchers.delete(dir);
    }
    for (const dir of dirs) {
      if (worktreeWatchers.has(dir)) continue;
      const watcher = watchFile(dir, '.agent-status', requestTick, () => worktreeWatchers.delete(dir));
      if (watcher) worktreeWatchers.set(dir, watcher);
    }
  };
  const tick = async () => {
    if (stopped) return;
    clearTimeout(debounce);
    if (running) { pending = true; return; }
    running = true;
    let followUp = false;
    try {
      do {
        pending = false;
        pendingStoreEvent = false;
        const startVersion = watchedFileVersion(storeFile);
        storeVersion = startVersion;
        let ownBytes = 0n;
        try {
          const before = store?.writtenBytes?.();
          try { last = await a.tick(); }
          finally {
            const after = store?.writtenBytes?.();
            if (before != null && after != null) ownBytes = after - before;
          }
          if (onReport && (last.triggered.length || last.ran.length)) onReport(last);
        } catch (e) { last = { ok: false, error: String((e && e.message) || e) }; }
        if (!stopped) {
          refreshStoreWatcher();
          try { await refreshWorktreeWatchers(); } catch { /* Polling is still available. */ }
        }
        const endVersion = watchedFileVersion(storeFile);
        const ownWritesOnly = ownBytes > 0n && startVersion && endVersion &&
          startVersion.identity === endVersion.identity && endVersion.size - startVersion.size === ownBytes;
        // Account for changes before treating the end version as seen, even if
        // the watcher event is late. A follow-up can settle when the store is
        // quiet or its entire growth came from this tick's store writes.
        if ((pendingStoreEvent || startVersion?.key !== endVersion?.key) && !(followUp && ownWritesOnly)) pending = true;
        storeVersion = endVersion;
        followUp = true;
      } while (pending && !stopped);
    }
    finally { running = false; }
  };
  refreshStoreWatcher();
  const timer = setInterval(tick, intervalMs); timer.unref?.();
  const warm = setTimeout(tick, 4000); warm.unref?.();
  let sweepStart = null;
  if (sweepGateDirs) {
    const legacyTmpDir = os.tmpdir();
    const sweepDirs = path.resolve(sweepTmpDir) === path.resolve(legacyTmpDir)
      ? [sweepTmpDir] : [sweepTmpDir, legacyTmpDir];
    sweepStart = setImmediate(async () => {
      for (const tmpDir of sweepDirs) {
        if (stopped) break;
        try {
          const { removed, warnings } = await sweepImpl({ tmpDir });
          console.error(`[quality gate sweep] removed ${removed.length} directories ${JSON.stringify(removed)}`);
          for (const warning of warnings) console.error(`[quality gate sweep] ${warning}`);
        } catch (error) { console.error(`[quality gate sweep] ${error.message}`); }
      }
    });
    sweepStart.unref();
  }
  return {
    kick: tick,
    stop() {
      stopped = true;
      pending = false;
      clearInterval(timer);
      clearTimeout(warm);
      clearTimeout(debounce);
      clearImmediate(sweepStart);
      storeWatcher?.close();
      storeWatcher = null;
      for (const watcher of worktreeWatchers.values()) watcher.close();
      worktreeWatchers.clear();
    },
    status() { return { running: !stopped, intervalMs, last, watching: { store: !!storeWatcher, worktrees: worktreeWatchers.size } }; },
    assessor: a
  };
}
