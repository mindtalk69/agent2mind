// Delegation-first decision gate.
//
// The instruction files say the Orchestrator coordinates and integrates; this
// module is the part the backend can enforce. It answers four questions with
// recorded evidence:
//
//   - should this task go to a worker, wait for one, or stop? (evaluateAssignment)
//   - may the Orchestrator implement directly, and is the exception record
//     complete? (validateException)
//   - what should recovery do after a failure? (planRecovery)
//   - may this integration be merged or published? (evaluateIntegration)
//
// The scheduler and the tests share this implementation. Records contain
// decisions and evidence only — never private reasoning.

import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';
import { defaultCoordinators } from './orchestrator-owner.mjs';

export const ORCHESTRATOR_ID = 'claude';
export const COORDINATORS = Object.freeze(['claude', 'hermes', 'jev']);

export const DELEGATION_DEFAULTS = Object.freeze({
  delegationFirst: true,
  directOrchestratorExecution: 'exception-only',
  maxDelegatedRecoveryAttempts: 2,
  maxDirectExecutionMinutes: 30,
  maxDirectExecutionCostUsd: 5,
  requireReviewForOrchestratorChanges: true,
  integrationConcurrency: 1,
  integrationOwner: 'worker'
});

// Preparation is not an implementation exception. The Orchestrator may inspect,
// clarify, investigate, plan, define interfaces and acceptance criteria, and
// prepare briefs without delegating. Production code changes still go through
// a worker or the recorded exception path.
export const PREPARATION_ACTIONS = Object.freeze([
  'inspect', 'clarify', 'investigate', 'plan', 'interfaces', 'acceptance',
  'briefs', 'review-findings', 'research', 'prototype'
]);
export const EXECUTABLE_INVESTIGATIONS = Object.freeze(['investigate', 'research', 'prototype']);

export const DECISIONS = Object.freeze(['prepare', 'delegate', 'queue', 'orchestrator-exception', 'blocked']);

const POLICY_KEYS = Object.keys(DELEGATION_DEFAULTS);

// Project-level pre-authorized recovery (fleet.json policy.recovery). A task package that sets
// authorization.recovery.maxAttempts overrides maxAttempts; 0 means always ask the orchestrator.
// High-impact tasks, task failures (tests, types, scope) and killed runs always return to it.
export const RECOVERY_DEFAULTS = Object.freeze({ maxAttempts: 2, unknown: 'reassign' });
export function recoveryPolicy(raw, fallback = RECOVERY_DEFAULTS) {
  if (!raw || typeof raw !== 'object') return fallback ? { ...fallback } : null;
  const n = Number(raw.maxAttempts);
  const base = fallback || { maxAttempts: 0, unknown: 'orchestrator' };
  return {
    maxAttempts: raw.maxAttempts == null || !Number.isFinite(n) ? base.maxAttempts : Math.max(0, Math.min(2, Math.floor(n))),
    unknown: raw.unknown === 'reassign' || raw.unknown === 'orchestrator' ? raw.unknown : base.unknown
  };
}

const list = (value) => {
  if (Array.isArray(value)) return value.filter((item) => item != null && item !== '');
  return value == null || value === '' ? [] : [value];
};
const text = (value) => (typeof value === 'string' ? value.trim() : '');
const positive = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
const attemptsOf = (task = {}, evidence = {}) => {
  const raw = Number(task.attempts ?? evidence.attempts);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
};
const busy = (worker) => !!(worker && (worker.busy === true || (worker.capacity && worker.capacity.status === 'busy')));
const excludes = (worker, failed) => !!(worker && failed.has(worker.id));

// A policy object from data/strategy.json may be the whole policy (with a
// `delegation` key) or the delegation section alone. Unknown or partial values
// fall back to the conservative default; a writer cannot disable the gate by
// writing a typo.
export function delegationPolicy(policy = {}) {
  const source = policy && typeof policy === 'object' ? policy : {};
  const nested = source.delegation && typeof source.delegation === 'object' ? source.delegation : null;
  const raw = nested || (POLICY_KEYS.some((key) => key in source) ? source : {});
  const mode = raw.directOrchestratorExecution === 'disabled' ? 'disabled' : 'exception-only';
  const owner = ['worker', 'integration-agent', 'orchestrator'].includes(raw.integrationOwner)
    ? raw.integrationOwner
    : DELEGATION_DEFAULTS.integrationOwner;
  const attemptLimit = Number(raw.maxDelegatedRecoveryAttempts);
  return {
    delegationFirst: raw.delegationFirst == null ? DELEGATION_DEFAULTS.delegationFirst : !!raw.delegationFirst,
    directOrchestratorExecution: mode,
    maxDelegatedRecoveryAttempts: Number.isFinite(attemptLimit) && attemptLimit >= 0
      ? Math.floor(attemptLimit)
      : DELEGATION_DEFAULTS.maxDelegatedRecoveryAttempts,
    maxDirectExecutionMinutes: positive(raw.maxDirectExecutionMinutes, DELEGATION_DEFAULTS.maxDirectExecutionMinutes),
    maxDirectExecutionCostUsd: positive(raw.maxDirectExecutionCostUsd, DELEGATION_DEFAULTS.maxDirectExecutionCostUsd),
    requireReviewForOrchestratorChanges: raw.requireReviewForOrchestratorChanges == null
      ? DELEGATION_DEFAULTS.requireReviewForOrchestratorChanges
      : !!raw.requireReviewForOrchestratorChanges,
    integrationConcurrency: Math.max(1, Math.floor(positive(raw.integrationConcurrency, DELEGATION_DEFAULTS.integrationConcurrency))),
    integrationOwner: owner
  };
}

// A shared blocker is never a takeover reason: if every actor lacks the same
// permission, service or requirement, the answer is human input, not a direct
// implementation that will hit the same wall.
export function sharedBlocker(task = {}, evidence = {}) {
  const raw = evidence.sharedBlocker ?? task.sharedBlocker ?? task.blocker;
  if (!raw) return null;
  if (typeof raw === 'string') return { kind: 'shared', detail: raw.trim() || 'shared blocker', shared: true };
  if (typeof raw === 'object') {
    if (raw.shared === false) return null;
    return {
      kind: text(raw.kind) || 'shared',
      detail: text(raw.detail) || text(raw.reason) || text(raw.message) || text(raw.kind) || 'shared blocker',
      shared: true
    };
  }
  return { kind: 'shared', detail: 'shared blocker', shared: true };
}

function eligibility(worker, required, coordinators = COORDINATORS) {
  if (!worker || !worker.id) return false;
  if (worker.ready === false || worker.dispatchable === false) return false;
  if (worker.enabled === false) return false;
  if (coordinators.includes(worker.id)) return false;
  const capabilities = list(worker.capabilities ?? worker.capability);
  const permissions = list(worker.permissions);
  return required.capabilities.every((c) => capabilities.includes(c))
    && required.permissions.every((p) => permissions.includes(p));
}

function selectedOf(worker) {
  return worker ? { agent: worker.id, model: worker.model || null, lane: worker.lane || null } : null;
}

// "Preparation" is a bounded category, not a word that can be attached to an
// implementation. A preparation task may write a plan, interface, acceptance
// criteria or brief; it may not produce production code. Executable
// investigations additionally need scope, owner, budget and deliverable.
export function validatePreparation(task = {}) {
  const t = task && typeof task === 'object' ? task : {};
  const action = text(t.action || t.preparationAction).toLowerCase();
  const errors = [];
  const warnings = [];
  if (t.producesCode === true || t.implementation === true || t.changeType === 'code' || action === 'implement') {
    errors.push('preparation cannot change production code; delegate the implementation or record a direct-implementation exception');
  }
  if (action && !PREPARATION_ACTIONS.includes(action)) {
    errors.push(`unknown preparation action: ${action}`);
  }
  if (!text(t.objective ?? t.deliverable)) errors.push('preparation needs a stated objective or deliverable');
  const executable = t.executableInvestigation === true || EXECUTABLE_INVESTIGATIONS.includes(action);
  if (executable) {
    if (!list(t.files ?? t.scope).length) errors.push('an executable investigation needs an explicit scope (Files:)');
    if (!text(t.owner || t.assignedTo)) warnings.push('record the investigation owner; the Orchestrator is the default');
    if (!(Number(t.limits && t.limits.minutes) > 0)) errors.push('an executable investigation needs a positive limits.minutes budget');
    if (!text(t.deliverable ?? t.output)) errors.push('an executable investigation needs a named deliverable');
  }
  return { valid: errors.length === 0, errors, warnings, action: action || null, executable };
}

export function isPreparationTask(task = {}) {
  const t = task && typeof task === 'object' ? task : {};
  if (t.preparation === true || t.kind === 'preparation' || t.phase === 'preparation') return true;
  const action = text(t.action || t.preparationAction).toLowerCase();
  return PREPARATION_ACTIONS.includes(action) && t.implementation !== true && t.producesCode !== true;
}

export function evaluateAssignment({ task = {}, workers = [], orchestrator = {}, policy, evidence = {} } = {}) {
  const p = delegationPolicy(policy);
  const required = {
    capabilities: list(task.capabilities ?? task.capability),
    permissions: list(task.permissions ?? task.permission)
  };
  const orch = {
    id: text(orchestrator.id) || ORCHESTRATOR_ID,
    available: orchestrator.available !== false,
    capabilities: list(orchestrator.capabilities ?? orchestrator.capability),
    permissions: list(orchestrator.permissions)
  };
  const roster = (Array.isArray(workers) ? workers : []).filter((w) => w && w.id);
  const coordinators = policy == null ? COORDINATORS : defaultCoordinators(policy);
  const capable = roster.filter((w) => eligibility(w, required, coordinators));
  const failed = new Set(list(task.failedAgents));
  const fresh = capable.filter((w) => !excludes(w, failed));
  const attempts = attemptsOf(task, evidence);
  const blocker = sharedBlocker(task, evidence);
  const base = {
    taskId: text(task.id) || null,
    policy: p,
    capability: required,
    eligible: capable.map((w) => w.id),
    failedAgents: [...failed]
  };
  const done = (decision, extra = {}) => ({
    ...base,
    decision,
    selected: null,
    reasons: [],
    requires: [],
    blocked: null,
    exception: null,
    condition: null,
    orchestrator: { ...orch, permitted: decision === 'orchestrator-exception' },
    ...extra
  });

  if (blocker) {
    return done('blocked', {
      blocked: blocker,
      reasons: [`shared blocker: ${blocker.detail}; ask for the missing permission, service or requirement instead of taking over`],
      requires: ['human-input']
    });
  }
  if (task.cancelled === true) {
    return done('blocked', {
      reasons: ['task is cancelled; cancellation stops recovery and reassignment'],
      requires: ['operator-restart']
    });
  }
  if (isPreparationTask(task)) {
    const preparation = validatePreparation(task);
    if (!preparation.valid) {
      return done('blocked', {
        blocked: { kind: 'invalid-preparation', detail: preparation.errors.join('; ') },
        reasons: preparation.errors,
        requires: ['preparation-scope']
      });
    }
    return done('prepare', {
      preparation: true,
      selected: { agent: 'claude', model: null, lane: 'preparation' },
      reasons: [
        `preparation (${preparation.action || 'coordination'}) is a normal Orchestrator duty, not a direct-implementation exception`,
        'production code changes remain delegation-first'
      ],
      requires: preparation.warnings.length ? ['record-owner', 'deliverable'] : ['deliverable'],
      orchestrator: { ...orch, permitted: true }
    });
  }

  const check = evidence.exception
    ? validateException(evidence.exception, { policy: p, sharedBlocker: blocker ? blocker.detail : '' })
    : null;
  let extraReasons = [];
  let condition = null;
  const directAllowed = () => {
    if (!orch.available) {
      return done('blocked', { reasons: ['no eligible worker and the Orchestrator is unavailable'], requires: ['human-input'] });
    }
    const missingCapability = required.capabilities.filter((c) => orch.capabilities.length && !orch.capabilities.includes(c));
    const missingPermission = required.permissions.filter((p) => orch.permissions.length && !orch.permissions.includes(p));
    if (missingCapability.length || missingPermission.length) {
      return done('blocked', {
        blocked: { kind: 'orchestrator-lacks-access', detail: [...missingCapability, ...missingPermission].join(', ') },
        reasons: ['the Orchestrator does not have the required capability or access either; ask for the missing input'],
        requires: ['human-input']
      });
    }
    if (p.directOrchestratorExecution === 'disabled') {
      return done('blocked', { reasons: ['no eligible worker; direct Orchestrator execution is disabled by policy'], requires: ['worker-or-human-input'] });
    }
    if (!p.delegationFirst) {
      return done('orchestrator-exception', {
        exception: { valid: true, required: false, errors: [], record: null },
        reasons: ['delegation-first is disabled by policy; direct implementation is permitted'],
        requires: ['verification']
      });
    }
    if (check && check.valid) {
      return done('orchestrator-exception', {
        exception: check,
        condition,
        reasons: [...(extraReasons || []), 'exception record is complete; bounded direct implementation is permitted'],
        requires: ['review', 'verification', 'return-to-coordination']
      });
    }
    return done('blocked', {
      blocked: { kind: 'no-eligible-worker', detail: 'no eligible worker and no valid exception record' },
      exception: check,
      condition,
      reasons: [...(extraReasons || []), ...(check ? check.errors : ['no exception record: record why delegation is unsuitable before implementing'])],
      requires: ['exception-record-or-worker', ...(check ? [] : ['human-input'])]
    });
  };

  if (task.reservedForOrchestrator === true) {
    extraReasons = ['the existing architecture reserves this integration action for the Orchestrator'];
    condition = 'reserved-integration';
    return directAllowed();
  }
  if (!capable.length) {
    extraReasons = ['no eligible worker has the required capability or access'];
    condition = 'no-capable-worker';
    return directAllowed();
  }
  if (attempts >= p.maxDelegatedRecoveryAttempts) {
    extraReasons = [`delegated recovery budget is exhausted (${attempts}/${p.maxDelegatedRecoveryAttempts} attempts)`];
    condition = 'recovery-budget-exhausted';
    return directAllowed();
  }
  if (!fresh.length) {
    extraReasons = [`every capable lane already failed this task (${[...failed].join(', ') || 'unknown'}); another identical attempt is not evidence`];
    condition = 'delegated-approaches-failed';
    return directAllowed();
  }
  const idle = fresh.filter((w) => !busy(w));
  if (idle.length) {
    const pick = idle[0];
    return done('delegate', {
      selected: selectedOf(pick),
      reasons: [`${pick.id} is ready, capable and idle; difficulty is not a reason to keep the task with the Orchestrator`]
    });
  }
  return done('queue', {
    reasons: [`${fresh.map((w) => w.id).join(', ')} ${fresh.length === 1 ? 'is' : 'are'} capable but busy; queued — busy is not incapable`],
    requires: ['wait-for-capacity']
  });
}

// The record required before an exception implementation starts. Validation is
// deliberately strict: the point is to make the exception evidence-based, not
// to give the Orchestrator a form to fill in after the fact.
export function validateException(record = {}, { policy = {}, sharedBlocker: blockerDetail = '' } = {}) {
  const p = delegationPolicy(policy);
  const errors = [];
  const warnings = [];
  const r = record && typeof record === 'object' ? record : {};
  const alternatives = list(r.alternatives).map((a) => (typeof a === 'string' ? a : text(a && (a.option || a.name))));
  const files = list(r.files ?? r.scope);
  const acceptance = list(r.acceptance ?? r.acceptanceCriteria);
  const limits = r.limits && typeof r.limits === 'object' ? r.limits : {};
  const minutes = Number(limits.minutes ?? r.minutes);
  const costUsd = Number(limits.costUsd ?? limits.cost ?? r.costUsd);
  const approach = text(r.advantage) || text(r.approach);

  if (p.directOrchestratorExecution === 'disabled') {
    errors.push('direct Orchestrator execution is disabled by policy');
  }
  if (blockerDetail) errors.push(`a shared blocker is not a takeover reason: ${blockerDetail}`);
  if (!text(r.reason)) errors.push('reason: why delegation is currently unsuitable is required');
  if (!alternatives.filter(Boolean).length) errors.push('alternatives: at least one evaluated option is required');
  if (!approach) errors.push('advantage: a concrete, materially different approach is required');
  if (!files.length) errors.push('files: the exact Files: scope is required');
  if (!acceptance.length) errors.push('acceptance: acceptance criteria are required');
  if (!Number.isFinite(minutes) || minutes <= 0) errors.push('limits.minutes: a positive time limit is required');
  else if (minutes > p.maxDirectExecutionMinutes) errors.push(`limits.minutes: ${minutes} exceeds the policy maximum of ${p.maxDirectExecutionMinutes}`);
  if (!Number.isFinite(costUsd) || costUsd <= 0) errors.push('limits.costUsd: a positive cost limit is required');
  else if (costUsd > p.maxDirectExecutionCostUsd) errors.push(`limits.costUsd: ${costUsd} exceeds the policy maximum of ${p.maxDirectExecutionCostUsd}`);
  if (!text(r.verification)) errors.push('verification: the verification command or check is required');
  if (p.requireReviewForOrchestratorChanges && !text(r.review)) errors.push('review: review is required for Orchestrator-authored changes');

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    record: {
      taskId: text(r.taskId) || null,
      reason: text(r.reason),
      alternatives: alternatives.filter(Boolean),
      advantage: approach,
      files,
      acceptance,
      limits: { minutes: Number.isFinite(minutes) ? minutes : null, costUsd: Number.isFinite(costUsd) ? costUsd : null },
      verification: text(r.verification),
      review: text(r.review)
    }
  };
}

// Recovery is bounded and evidence-based. Cancellation wins over everything;
// shared blockers are reported; exhausted budgets stop instead of cycling.
// attempts counts recoveries already used, excluding the initial execution
// and the recovery being proposed. A budget of N permits N recoveries.
export function planRecovery({ task = {}, workers = [], policy = {}, evidence = {} } = {}) {
  const p = delegationPolicy(policy);
  const attempts = attemptsOf(task, evidence);
  const budget = p.maxDelegatedRecoveryAttempts;
  const blocker = sharedBlocker(task, evidence);
  if (task.cancelled === true) {
    return { action: 'stopped', attempts, budget, reason: 'cancelled by the operator; no automatic replacement', requires: [] };
  }
  if (blocker) {
    return { action: 'blocked', attempts, budget, reason: `shared blocker: ${blocker.detail}`, requires: ['human-input'] };
  }
  if (attempts >= budget) {
    return { action: 'blocked', attempts, budget, reason: `recovery budget exhausted (${attempts}/${budget}); preserve evidence and report instead of retrying`, requires: ['orchestrator-decision', 'decomposition-or-human-decision'], authority: 'orchestrator', decisionRequired: true };
  }
  const required = {
    capabilities: list(task.capabilities ?? task.capability),
    permissions: list(task.permissions ?? task.permission)
  };
  const failed = new Set(list(task.failedAgents));
  const fresh = (Array.isArray(workers) ? workers : [])
    .filter((w) => w && eligibility(w, required) && !excludes(w, failed));
  if (fresh.length) {
    const pick = fresh.filter((w) => !busy(w))[0] || fresh[0];
    const queued = busy(pick);
    return {
      action: 'reassign',
      agent: pick.id,
      model: pick.model || null,
      queued,
      attempts,
      budget,
      reason: queued ? `${pick.id} is the best untried lane and is busy; queue the replacement` : `${pick.id} is an untried capable lane`,
      requires: ['orchestrator-decision', ...(queued ? ['wait-for-capacity'] : [])],
      authority: 'orchestrator',
      decisionRequired: true
    };
  }
  if (task.decomposable === true) {
    return {
      action: 'decompose',
      attempts,
      budget,
      reason: 'no untried capable lane remains; split the task at an explicit interface instead of repeating the same attempt',
      requires: ['orchestrator-decision', 'subtasks-with-explicit-interfaces'],
      authority: 'orchestrator',
      decisionRequired: true
    };
  }
  return {
    action: 'escalate',
    advisor: 'jev',
    attempts,
    budget,
    reason: 'no untried capable lane and the task is not decomposed; ask JEV and the human lead for a replacement or decomposition',
    requires: ['orchestrator-decision', 'replacement-decision'],
    authority: 'orchestrator',
    decisionRequired: true
  };
}

// Ownership moves as a new attempt under the same task id. The previous
// worker's changes, artifacts and failure evidence are carried by reference;
// nothing is rewritten by the transfer itself.
export function planOwnershipTransfer({ task = {}, previous = {}, next = {}, policy = {} } = {}) {
  const p = delegationPolicy(policy);
  const errors = [];
  const prev = previous && typeof previous === 'object' ? previous : {};
  const replacement = next && typeof next === 'object' ? next : {};
  const prevStatus = text(prev.status);
  const stopped = prev.stopped === true || prev.isolated === true || ['stopped', 'cancelled', 'completed', 'failed'].includes(prevStatus);
  if (!stopped) errors.push('previous worker is not confirmed stopped or isolated; stop it before transferring ownership');
  if (!text(replacement.id)) errors.push('a replacement owner is required');
  if (text(replacement.id) && text(replacement.id) === text(prev.id) && prev.retryAllowed !== true) {
    errors.push('refusing to hand the task back to the same worker without new evidence');
  }
  const preserved = {
    changes: list(prev.changes),
    artifacts: list(prev.artifacts),
    evidence: list(prev.evidence ?? prev.failureEvidence),
    verification: list(prev.verification)
  };
  return {
    ok: errors.length === 0,
    errors,
    policy: p,
    claim: {
      taskId: text(task.id) || null,
      from: text(prev.id) || null,
      to: text(replacement.id) || null,
      state: errors.length ? 'not-transferred' : 'transferred',
      duplicateGuard: true
    },
    preserved,
    next: { agent: text(replacement.id) || null, model: text(replacement.model) || null }
  };
}

// Integration is a first-class task. A green branch is not a green combination,
// and authorization is not inferred from a successful test run.
export function evaluateIntegration({ target = '', changes = [], checks = [], reviews = [], conflicts = [], authorization = {}, policy = {} } = {}) {
  const p = delegationPolicy(policy);
  const errors = [];
  const warnings = [];
  const destination = typeof target === 'string' ? { branch: target, protected: false } : (target || {});
  const auth = authorization && typeof authorization === 'object' ? authorization : {};
  if (!text(destination.branch)) errors.push('target: the destination branch or environment is required');
  if (!list(changes).length) errors.push('changes: there is nothing to integrate');
  const requiredChecks = list(checks).filter((c) => c && c.required !== false);
  const failedChecks = requiredChecks.filter((c) => !(c.status === 'pass' || c.passed === true));
  if (failedChecks.length) errors.push(`checks: ${failedChecks.map((c) => c.name || c.id || 'unnamed').join(', ')} did not pass`);
  const requiredReviews = list(reviews).filter((r) => r && r.required !== false);
  const pendingReviews = requiredReviews.filter((r) => !(r.status === 'approved' || r.approved === true));
  if (!requiredReviews.length) errors.push('reviews: at least one required review must be recorded before merge or publish');
  else if (pendingReviews.length) errors.push(`reviews: ${pendingReviews.map((r) => r.reviewer || r.name || 'unnamed').join(', ')} not approved`);
  const openConflicts = list(conflicts).filter((c) => c && !(c.resolved === true || c.status === 'resolved'));
  if (openConflicts.length) errors.push(`conflicts: ${openConflicts.map((c) => c.file || c.path || 'unnamed').join(', ')} unresolved`);
  const authorized = auth.authorized === true || auth.approved === true;
  if (!authorized) errors.push('authorization: merge or publish is not authorized; prepare the reviewable result and request approval');
  if (destination.protected === true && auth.protectionSatisfied !== true) {
    errors.push('protection: branch protection and permission rules are not confirmed satisfied');
  }
  const combined = list(changes).filter((c) => c && (c.combined === true || c.combinedVerified === true));
  if (list(changes).length > 1 && !combined.length) warnings.push('combined behavior is not evidenced for the integrated result; verify it, not only each branch');
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    policy: p,
    target: destination,
    pending: {
      checks: failedChecks.map((c) => c.name || c.id || null).filter(Boolean),
      reviews: pendingReviews.map((r) => r.reviewer || r.name || null).filter(Boolean),
      conflicts: openConflicts.map((c) => c.file || c.path || null).filter(Boolean)
    }
  };
}

const nowIso = (at) => (at instanceof Date ? at.toISOString() : new Date().toISOString());

// A concise, inspectable record. Deliberately whitelisted: a caller cannot
// smuggle a reasoning transcript into the decision log.
export function assignmentRecord(result = {}, { task = {}, at = null, actor = 'hermes', outcome = '' } = {}) {
  const r = result && typeof result === 'object' ? result : {};
  const decision = r.decision || 'blocked';
  const exception = r.exception && r.exception.record ? r.exception.record : null;
  return {
    at: nowIso(at),
    type: decision === 'orchestrator-exception' ? 'exception' : 'assignment',
    actor: text(actor) || 'hermes',
    taskId: r.taskId || text(task.id) || null,
    decision,
    selected: r.selected || null,
    reasons: list(r.reasons),
    requires: list(r.requires),
    outcome: text(outcome) || null,
    ...(decision === 'orchestrator-exception'
      ? { display: 'Orchestrator implementing — exception', reason: exception ? exception.reason : list(r.reasons)[0] || null }
      : {}),
    evidence: {
      eligible: list(r.eligible),
      failedAgents: list(r.failedAgents),
      attempts: attemptsOf(task),
      ...(exception ? {
        exception,
        exceptionValid: !!r.exception.valid,
        ...(r.exception.valid ? {} : { exceptionErrors: list(r.exception.errors) })
      } : {}),
      ...(r.blocked ? { blocker: r.blocked } : {})
    }
  };
}

export function completeException(record = {}, { outcome = 'completed', at = null } = {}) {
  const closedAt = nowIso(at);
  return {
    at: closedAt,
    type: 'exception-closed',
    taskId: text(record.taskId) || null,
    status: 'closed',
    outcome: text(outcome) || 'completed',
    orchestratorMode: 'coordinating',
    closedAt
  };
}

// Integration is recorded like an assignment decision: what was merged or
// published, the target, and the evidence that did or did not permit it.
export function integrationRecord(result = {}, { at = null, actor = 'orchestrator', target = '', taskIds = [] } = {}) {
  const r = result && typeof result === 'object' ? result : {};
  const destination = typeof r.target === 'string' ? r.target : (r.target && r.target.branch) || text(target);
  return {
    at: nowIso(at),
    type: 'integration',
    actor: text(actor) || 'orchestrator',
    target: destination || null,
    decision: r.ok ? 'merge-authorized' : 'merge-blocked',
    ok: !!r.ok,
    tasks: list(taskIds),
    pending: r.pending || { checks: [], reviews: [], conflicts: [] },
    errors: list(r.errors),
    warnings: list(r.warnings)
  };
}

export function defaultAssignmentLog() {
  return process.env.AGENT2MIND_ASSIGNMENT_LOG || path.join(P.STATE_DIR, 'assignments.jsonl');
}

// The service and the coordinator usually run as different Unix accounts. The
// dashboard reads this repo-local mirror so the Orchestrator's exception banner
// works without a shared state directory; it contains decisions and evidence,
// never private reasoning or secrets.
export function sharedAssignmentLog() {
  return process.env.AGENT2MIND_SHARED_ASSIGNMENT_LOG || P.dataFile('assignments.jsonl');
}

function appendLine(target, record, mode) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.appendFileSync(target, JSON.stringify(record) + '\n', { mode });
  return target;
}

export function appendAssignmentRecord(file, record) {
  const target = file || defaultAssignmentLog();
  if (!target) return null;
  appendLine(target, record, 0o600);
  if (!file) {
    const shared = sharedAssignmentLog();
    if (path.resolve(shared) !== path.resolve(target)) {
      try { appendLine(shared, record, 0o644); } catch {}
    }
  }
  return record;
}

export function readAssignmentRecords(file = defaultAssignmentLog()) {
  const targets = [file];
  if (file === defaultAssignmentLog()) {
    const shared = sharedAssignmentLog();
    if (path.resolve(shared) !== path.resolve(file)) targets.push(shared);
  }
  const rows = [];
  for (const target of targets) {
    let raw;
    try { raw = fs.readFileSync(target, 'utf8'); } catch { continue; }
    for (const line of raw.split('\n')) {
      if (!line) continue;
      try { rows.push(JSON.parse(line)); } catch {}
    }
  }
  // A default-path write is mirrored to both logs; collapse the mirror copy.
  // Single-file reads keep every appended row, including intentional repeats.
  let unique = rows;
  if (targets.length > 1) {
    const seen = new Set();
    unique = [];
    for (const row of rows) {
      const key = JSON.stringify(row);
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(row);
    }
  }
  // The banner wants the latest decision; a stable sort keeps equal timestamps
  // in append order.
  return unique.sort((a, b) => String((a && a.at) || '').localeCompare(String((b && b.at) || '')));
}

/* ---------- failure classification and the recovery ladder ---------------------------------- */

// Signals taken from real worker logs on this server (.agent.log, 2026-10/11): Azure/codex
// "exceeded token rate limit", Anthropic "HTTP 429 ... Limit resets at", "dns error: failed to
// lookup address", "Reconnecting... 5/5", OpenRouter 402 on :free keys, agy UNAUTHENTICATED,
// agent-dispatch exit 124 (timeout) and 143 (killed). codebuddy (Tencent) quota wording comes from
// ~/.codebuddy/logs on 2026-11-28/29 (quota_balance_exhausted, "frequency limit") and the Tencent
// Token Plan docs (quota_token_limit, error 20097, "month allocated quota exceeded", "tpm rate
// limit"). First matching class wins, in this order, because one log often holds several (a rate
// limit also prints "Reconnecting").
const FAILURE_RULES = [
  // "unauthorized" alone is ambiguous: a reviewer's "unauthorized disclosure" is not a login failure.
  // Count it only next to a status/error marker (HTTP 401 Unauthorized, {"error":"Unauthorized"}).
  ['auth', /\b401\b|unauthenticated|(?:\b40[13]\b|status|http|error|code)\W{0,20}unauthori[sz]ed|\bunauthori[sz]ed\W{0,10}(?:error|request|status)|invalid api key|please (re-?)?log ?in|login required|authentication failed/i],
  ['credits', /(?<=\b(?:(?:http[_ -]?)?status(?:[_ -]?code)?|(?:http(?:\/\d(?:\.\d)?)?|error|code|errcode|openrouter)(?:[_ -]code)?)["':= \t]{1,12})402\b|(?<=\bhttperror\()402\b|\b402(?= payment required\b)|insufficient[ _](credits|funds|balance|quota)|payment required|\b(?:credits? exhausted|out of credits|purchase add-on packs|no credits|credit balance|billing (?:hard limit|details)|check your billing|billing_not_active)\b|exceeded your current quota|quota_balance_exhausted|usage balance exhausted|month allocated quota exceeded|(?:code|error|errcode|status)\W{0,12}20097\b/i],
  ['model', /\bmodel[ \t]+[^\r\n]{0,100}?\b(?:not found|does not exist|is not supported)\b|\b(?:unknown|invalid) model\b|\bfunction tools with reasoning_effort are not supported\b/i],
  ['context', /context (length|window)( exceeded| is too| too)|maximum context|prompt is too long|too many tokens|max_tokens .{0,40}(exceed|too large)|input too long/i],
  ['rate_limit', /\b429\b|rate.?limit|too many requests|usage limit|at capacity|overloaded|limit resets|frequency limit|quota_token_limit/i],
  ['network', /dns error|failed to lookup address|name resolution|econnreset|econnrefused|etimedout|enotfound|socket hang up|fetch failed|reconnecting\.\.\.|network error|\b50[234]\b|bad gateway|service unavailable|gateway time-?out|error connecting to/i]
];
const TASK_RULE = /rejected due to unacceptable risk|permission (request )?(was )?(rejected|denied)|err_pnpm_recursive_(run|exec)_first_fail|tests? failed|failing tests?|assertionerror|npm err! test|# fail [1-9]|exit code [1-9].{0,20}test|type ?error.{0,20}(ts|tsc)|tsc .{0,30}error|lint(ing)? (failed|errors?)/i;
const TEST_OUTPUT_RULE = /^(?:\s*#\s*Subtest:|\s*ok\s+\d+\b)|\b(?:not ok|assertionerror|expected|actual)\b|\b(?:tests?|__tests__)[/\\]|\.(?:test|spec)\.[cm]?[jt]sx?\b/i;
const TEST_SOURCE_RULE = /^\s*(?:(?:const|let|var)\s+\w+\s*=|(?:assert|expect|test|it)\s*[.(])/;
const QUOTED_PROVIDER_LINE = /^\s*(?:>|[+-][^+-]|@@.*@@|diff --git(?:\s|$)|\+\+\+ |--- )|\(\?<=|\(\?:|\/i\]/;
const FENCE_MARKER = /^(`{3,}|~{3,})(.*)$/;
const QUESTION_LOG_NOISE = /^(?:$|hook:|tokens used$|[-+]?\d+(?:,\d{3})*(?:\.\d+)?$)/i;
const STOP_PHRASE = /\b(?:may i|should i|do you want me to|please confirm|i stopped|stopped as instructed|blocked by the file allowlist|outside (?:the )?(?:allowed )?files|awaiting (?:your )?(?:answer|decision|confirmation))\b/i;

function providerLogBlocks(text, skipLine = () => false) {
  const blocks = [];
  let lines = [];
  let fence = '';
  for (const line of text.split('\n')) {
    const marker = FENCE_MARKER.exec(line.trim());
    if (!fence && !marker && !QUOTED_PROVIDER_LINE.test(line) && !skipLine(line)) {
      lines.push(line);
      continue;
    }
    // Preserve multiline runtime matches without joining across quoted lines.
    if (lines.length) {
      blocks.push(lines.join('\n'));
      lines = [];
    }
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2]) fence = '';
    } else if (marker) {
      fence = marker[1];
    }
  }
  if (lines.length) blocks.push(lines.join('\n'));
  return blocks;
}

function questionFromLog(log) {
  const lines = log.split('\n').map((line) => line.trim()).filter((line) => !QUESTION_LOG_NOISE.test(line));
  const start = Math.max(0, lines.length - 40);
  let fence = '';
  let lastQuestion;
  let firstStop;
  for (const [index, line] of lines.entries()) {
    // A fence may open before the final 40 lines.
    const marker = FENCE_MARKER.exec(line);
    if (index >= start) {
      if (!firstStop && STOP_PHRASE.test(line)) firstStop = line;
      if (!fence && !marker && !line.startsWith('>') && line.endsWith('?')) lastQuestion = line;
    }
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2]) fence = '';
    } else if (marker) {
      fence = marker[1];
    }
  }
  return (lastQuestion ?? firstStop)?.slice(0, 400);
}

export function classifyFailure({ log = '', exitCode = null, commits = null, orphaned = false } = {}) {
  if (orphaned === true) return { class: 'killed', signal: 'dispatcher not running (orphaned run)', exitCode, commits };
  const output = String(log || '');
  if (exitCode === 0 && commits === 0) {
    const question = questionFromLog(output);
    if (question) return { class: 'question', signal: question, question, exitCode, commits };
  }
  const text = output.slice(-200000);
  const at = (re, source = text) => { const m = source.match(re); return m ? m[0].slice(0, 160) : null; };
  const task = at(TASK_RULE);
  const providerBlocks = providerLogBlocks(text);
  for (const [cls, re] of FAILURE_RULES) {
    const source = cls === 'model'
      ? providerBlocks.flatMap((block) => block.split('\n'))
        .find((line) => !TEST_OUTPUT_RULE.test(line) && !TEST_SOURCE_RULE.test(line) && re.test(line)) ?? ''
      : cls === 'auth' || cls === 'credits'
      ? providerBlocks.find((block) => re.test(block)) ?? ''
      : text;
    let signal = at(re, source);
    if (!signal) continue;
    if (cls === 'credits') {
      // Tests can print provider errors as fixtures or assertion values.
      const block = providerLogBlocks(text, (line) => TEST_OUTPUT_RULE.test(line) || TEST_SOURCE_RULE.test(line))
        .find((block) => re.test(block));
      if (!block) {
        if (task) return { class: 'task', signal: task, exitCode, commits };
        continue;
      }
      signal = at(re, block);
    }
    const out = { class: cls, signal, exitCode, commits };
    if (cls === 'rate_limit') {
      const m = text.match(/resets? in ~?(\d+)\s*(m|min|minutes?|h|hours?)\b/i);
      out.resetMinutes = m ? Number(m[1]) * (/^h/i.test(m[2]) ? 60 : 1) : null;
    }
    return out;
  }
  if (Number(exitCode) === 124) return { class: 'timeout', signal: 'exit 124 (agent-dispatch timeout)', exitCode, commits };
  if (Number(exitCode) === 137 || Number(exitCode) === 143) return { class: 'killed', signal: `exit ${exitCode} (killed by a signal)`, exitCode, commits };
  if (task) return { class: 'task', signal: task, exitCode, commits };
  return { class: 'unknown', signal: null, exitCode, commits };
}

// What Hermes may do for each class. `same` = the failed worker again; `other` = a different
// eligible lane; `orchestrator` = stop and report. A task failure is never redirected: a spec or
// code problem fails on any agent, so it goes back to the orchestrator for a fix spec.
// `unknown: 'reassign'` (the project recovery policy) lets an unclassified failure go to another
// idle lane when the worker left no commits; partial work always returns to the orchestrator.
export function recoveryForFailure(failure, { retriedSame = false, maxShortWaitMinutes = 15, unknown = 'orchestrator' } = {}) {
  const c = failure && failure.class;
  const commits = Number(failure && failure.commits) || 0;
  switch (c) {
    case 'network': return retriedSame ? { route: 'other', why: 'network or provider failed again on the same worker' } : { route: 'same', delayMinutes: 2, why: 'network or provider error is usually temporary; one retry with backoff' };
    case 'rate_limit': {
      const wait = failure.resetMinutes;
      if (!retriedSame && wait != null && wait <= maxShortWaitMinutes) return { route: 'same', delayMinutes: wait + 1, why: `rate limit resets in ${wait} min` };
      return { route: 'other', why: wait != null ? `rate limit resets in ${wait} min; another lane is faster` : 'rate limited with no reset time; use another lane' };
    }
    case 'credits': return { route: 'other', why: 'out of credits or quota; the same worker will fail the same way' };
    case 'context': return { route: 'other', needs: 'larger-context', why: 'the task does not fit this model\'s context; needs a larger context window' };
    case 'auth': return { route: 'other', markUnavailable: true, notifyUser: true, why: 'authentication failed; a retry cannot fix a login' };
    case 'model': return { route: 'other', markUnavailable: true, notifyUser: true, why: 'the configured model is not served for this agent; repin it' };
    case 'timeout': return commits > 0
      ? { route: 'same', continueFromBranch: true, why: `timed out with ${commits} commit(s); continue from the worker's branch` }
      : { route: 'other', why: 'timed out with no commits; try a different lane' };
    case 'task': return { route: 'orchestrator', why: 'the task itself failed (tests, types, scope); needs a fix spec, not another agent' };
    case 'question': return { route: 'orchestrator', why: `the worker stopped to ask: "${failure.question}"; answer it in a revised brief for the same worker` };
    case 'killed': return { route: 'orchestrator', why: 'the run was killed by a signal; the cause is outside the worker' };
    default: return unknown === 'reassign' && commits === 0
      ? { route: 'other', why: 'failure cause is unknown and the worker left no commits; try another idle lane' }
      : { route: 'orchestrator', why: commits > 0 ? `failure cause is unknown and the worker left ${commits} commit(s); the orchestrator decides` : 'failure cause is unknown; do not guess' };
  }
}
