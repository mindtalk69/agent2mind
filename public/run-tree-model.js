/*
 * Run Tree view-model.
 *
 * Pure derivations only: turns the dashboard's live tasks, coordination
 * stream, decision gates and recorded plans into an attempt-level RunTree.
 * Never fetches, never mutates inputs, never guesses lineage or cost.
 *
 * Browser code attaches to `window.RUN_TREE_MODEL`; `node:test` imports it directly.
 */
(function (root) {
  'use strict';

  const STAGES = Object.freeze(['execution', 'review', 'acceptance']);
  const EDGE_KINDS = Object.freeze(['parent', 'retry', 'review']);

  const TERMINAL_STATUSES = new Set(['done', 'accepted', 'failed', 'cancelled']);
  const OPEN_GATE_CLOSED_RE = /^(resolv|closed|answer|approv|reject|cancel|dismiss|done|completed)/i;

  const oneLine = (value) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim();

  function compareStrings(a, b) {
    const sa = String(a == null ? '' : a);
    const sb = String(b == null ? '' : b);
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  }

  function canonicalStringify(value, seen = new WeakSet()) {
    if (value === null) return 'null';
    const t = typeof value;
    if (t === 'undefined') return 'undefined';
    if (t === 'boolean') return value ? 'true' : 'false';
    if (t === 'number') return Number.isFinite(value) ? JSON.stringify(value) : String(value);
    if (t === 'string') return JSON.stringify(value);
    if (t === 'bigint') return JSON.stringify(String(value));
    if (t !== 'object') return JSON.stringify(String(value));
    if (value instanceof Date) {
      const ms = value.getTime();
      return Number.isFinite(ms) ? JSON.stringify(value.toISOString()) : '"Invalid Date"';
    }
    if (seen.has(value)) return '"[Circular]"';
    seen.add(value);
    try {
      if (Array.isArray(value)) {
        const items = value.map((item) => (item === undefined ? 'null' : canonicalStringify(item, seen)));
        return `[${items.join(',')}]`;
      }
      const keys = Object.keys(value)
        .filter((k) => value[k] !== undefined)
        .sort(compareStrings);
      const parts = keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(value[k], seen)}`);
      return `{${parts.join(',')}}`;
    } finally {
      seen.delete(value);
    }
  }

  function toMs(value) {
    if (value == null || value === '') return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (value instanceof Date) {
      const ms = value.getTime();
      return Number.isFinite(ms) ? ms : null;
    }
    const ms = Date.parse(String(value));
    return Number.isFinite(ms) ? ms : null;
  }

  function toIso(value) {
    const ms = toMs(value);
    return ms == null ? null : new Date(ms).toISOString();
  }

  function latestMs(values) {
    let best = null;
    for (const v of values) {
      const ms = toMs(v);
      if (ms != null && (best == null || ms > best)) best = ms;
    }
    return best;
  }

  function normalizeList(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw.filter(Boolean);
    if (typeof raw === 'object') return Object.values(raw).filter(Boolean);
    return [];
  }

  function planList(rawPlans) {
    return Array.isArray(rawPlans)
      ? rawPlans
      : (rawPlans && Array.isArray(rawPlans.plans) ? rawPlans.plans : []);
  }

  function runtreePlansFor(rawPlans, projectName) {
    return planList(rawPlans).filter((plan) => plan && typeof plan === 'object' && !Array.isArray(plan)
      && typeof plan.id === 'string' && plan.id.trim() && (!projectName || plan.project === projectName));
  }

  function normalizePlans(rawPlans, coordination) {
    const out = [];
    const seen = new Set();
    for (const p of planList(rawPlans)) {
      if (!p || typeof p !== 'object' || !p.id) continue;
      const id = String(p.id);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(p);
    }
    const cp = coordination && coordination.plan && typeof coordination.plan === 'object' ? coordination.plan : null;
    if (cp && cp.observed !== false && cp.id && !seen.has(String(cp.id))) {
      out.push(cp);
    }
    return out;
  }

  function extractOrchestrator(src) {
    if (!src || typeof src !== 'object') return null;
    const raw = src.orchestrator || src.owner || (src.data && src.data.orchestrator) || null;
    if (!raw || typeof raw !== 'object') return null;
    const agent = raw.agent || raw.id || null;
    const model = raw.model || null;
    if (!agent && !model) return null;
    return {
      agent: agent ? String(agent) : null,
      model: model ? String(model) : null
    };
  }

  function extractCost(record) {
    if (!record || typeof record !== 'object') return null;
    const raw = record.costUsd != null ? record.costUsd : record.cost;
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
  }

  function extractReason(record) {
    if (!record || typeof record !== 'object') return null;
    const raw = record.reason != null ? record.reason : record.detail;
    const text = oneLine(raw);
    return text ? text : null;
  }

  // Normalize one coordination panel (Hermes, or the JEV / MS Decision step)
  // from the recorded coordination summary. Anything absent or unobserved
  // stays "not observed" — the model never guesses a state.
  function normalizeOrchPanel(raw, kind) {
    const fallback = {
      observed: false,
      kind: kind || null,
      state: 'unknown',
      stateLabel: 'Not observed',
      tone: 'idle',
      active: false,
      detail: null
    };
    if (!raw || typeof raw !== 'object') return fallback;
    if (raw.observed !== true) return fallback;
    const tone = typeof raw.tone === 'string' && raw.tone ? raw.tone : 'idle';
    return {
      observed: true,
      kind: kind || null,
      state: typeof raw.state === 'string' && raw.state ? raw.state : 'unknown',
      stateLabel: typeof raw.stateLabel === 'string' && raw.stateLabel
        ? raw.stateLabel
        : (typeof raw.state === 'string' && raw.state ? raw.state : 'Observed'),
      tone,
      active: raw.active === true,
      detail: typeof raw.detail === 'string' && raw.detail ? raw.detail : null
    };
  }

  // Permanent orchestration panels, fed from the same coordination input as
  // the rest of the tree. Hermes plus the decision step (JEV, else an
  // MS Decision / decision record when the coordination summary carries one).
  function buildOrchestration(coordination) {
    const coord = coordination && typeof coordination === 'object' ? coordination : null;
    const hermesRaw = coord && coord.hermes && typeof coord.hermes === 'object' ? coord.hermes : null;
    const decisionRaw = coord && ['jev', 'msDecision', 'decision'].map((k) => coord[k])
      .find((v) => v && typeof v === 'object') || null;
    const decisionKind = decisionRaw && coord
      ? (coord.jev === decisionRaw ? 'jev'
        : coord.msDecision === decisionRaw ? 'ms-decision' : 'decision')
      : null;
    return {
      hermes: normalizeOrchPanel(hermesRaw, 'hermes'),
      decision: normalizeOrchPanel(decisionRaw, decisionKind)
    };
  }

  function branchToWorktree(branch) {
    const s = String(branch || '').trim();
    return s ? s.replace(/[^A-Za-z0-9._-]/g, '-') : null;
  }

  function taskWorktree(task) {
    if (!task || typeof task !== 'object') return null;
    if (task.worktree) return String(task.worktree);
    if (typeof task.id === 'string') {
      const m = task.id.match(/^[^/]+\/([^@]+)@/);
      if (m) return m[1];
    }
    return null;
  }

  function taskProject(task) {
    if (!task || typeof task !== 'object') return null;
    if (task.project) return String(task.project);
    if (typeof task.id === 'string') {
      const m = task.id.match(/^([^/]+)\/[^@]+@/);
      if (m) return m[1];
    }
    return null;
  }

  function parseOrcaTaskId(id) {
    const m = String(id || '').match(/^orca:([^:]+):(.+)$/);
    return m ? { runId: m[1], bareId: m[2] } : null;
  }

  function isGateOpen(gate) {
    if (!gate || typeof gate !== 'object') return false;
    const status = gate.status != null ? gate.status : gate.state;
    if (status == null || status === '') return true;
    return !OPEN_GATE_CLOSED_RE.test(String(status).trim());
  }

  function gateTaskId(gate) {
    if (!gate || typeof gate !== 'object') return null;
    const tid = gate.taskId || gate.task || null;
    return tid ? String(tid) : null;
  }

  // Collect candidate objectives from plans, coordination handoffs/recent, and tasks.
  function collectObjectives(plans, coordination, tasks) {
    const byId = new Map();

    const ensure = (id) => {
      const key = String(id);
      let entry = byId.get(key);
      if (!entry) {
        entry = {
          id: key,
          title: null,
          project: null,
          state: null,
          orchestrator: null,
          plan: null,
          planIds: new Set(),
          taskIds: new Set(),
          runIds: new Set(),
          branches: [],
          hasTask: false,
          hasEvent: false,
          latestAt: null
        };
        byId.set(key, entry);
      }
      return entry;
    };

    const recordBranch = (entry, branch, worktree, project, taskId) => {
      const br = branch ? String(branch).trim() : null;
      const wt = worktree ? String(worktree).trim() : branchToWorktree(br);
      if (!br && !wt) return;
      entry.branches.push({
        branch: br,
        worktree: wt,
        project: project ? String(project) : entry.project,
        taskId: taskId ? String(taskId) : null
      });
    };

    const bump = (entry, ms) => {
      if (ms != null && (entry.latestAt == null || ms > entry.latestAt)) entry.latestAt = ms;
    };

    for (const plan of plans) {
      const id = String(plan.objectiveId || plan.id);
      const entry = ensure(id);
      entry.plan = plan;
      entry.planIds.add(String(plan.id));
      if (plan.objective || plan.title) entry.title = oneLine(plan.objective || plan.title);
      if (plan.project) entry.project = String(plan.project);
      if (plan.state) entry.state = String(plan.state);
      const orch = extractOrchestrator(plan);
      if (orch) entry.orchestrator = orch;
      if (Array.isArray(plan.tasks)) {
        for (const pt of plan.tasks) {
          const ptId = pt && (pt.id || pt.taskId) ? String(pt.id || pt.taskId) : null;
          if (ptId) {
            entry.taskIds.add(ptId);
            entry.hasTask = true;
          }
          if (pt && (pt.branch || (pt.dispatch && pt.dispatch.branch) || pt.worktree)) {
            recordBranch(entry, (pt.dispatch && pt.dispatch.branch) || pt.branch, pt.worktree, plan.project, ptId);
          }
        }
      }
      bump(entry, latestMs([
        plan.updatedAt, plan.lastAt, plan.createdAt,
        plan.authorization && plan.authorization.at,
        plan.execution && plan.execution.startedAt
      ]));
    }

    const correlationToObj = new Map();
    const correlationToTask = new Map();

    const handoffs = coordination && Array.isArray(coordination.handoffs) ? coordination.handoffs : [];
    for (const h of handoffs) {
      if (!h || typeof h !== 'object') continue;
      const id = h.objectiveId || (h.objective ? h.id : null);
      if (!id) continue;
      const entry = ensure(id);
      entry.hasEvent = true;
      if (h.correlationId) correlationToObj.set(String(h.correlationId), String(id));
      if (h.handoffId) correlationToObj.set(String(h.handoffId), String(id));
      if (h.taskId) {
        if (h.correlationId) correlationToTask.set(String(h.correlationId), String(h.taskId));
        if (h.handoffId) correlationToTask.set(String(h.handoffId), String(h.taskId));
      }
      if (!entry.title && h.objective) entry.title = oneLine(h.objective);
      if (!entry.project && h.project) entry.project = String(h.project);
      if (!entry.state && h.status) entry.state = String(h.status);
      if (!entry.orchestrator) {
        const orch = extractOrchestrator(h);
        if (orch) entry.orchestrator = orch;
      }
      if (h.taskId) {
        entry.taskIds.add(String(h.taskId));
        entry.hasTask = true;
      }
      if (h.branch || h.worktree) {
        recordBranch(entry, h.branch, h.worktree, h.project, h.taskId);
      }
      if (Array.isArray(h.events)) {
        for (const he of h.events) {
          if (!he || typeof he !== 'object') continue;
          const heBranch = (he.data && he.data.branch) || he.branch || null;
          if (heBranch) {
            recordBranch(entry, heBranch, null, h.project, he.taskId || h.taskId);
          }
        }
      }
      bump(entry, latestMs([
        h.lastAt, h.resultAt, h.dispatchAcknowledgedAt, h.dispatchRequestedAt,
        h.checkCompletedAt, h.acknowledgedAt, h.sentAt
      ]));
    }

    const recent = coordination && Array.isArray(coordination.recent) ? coordination.recent : [];
    for (const ev of recent) {
      if (!ev || typeof ev !== 'object') continue;
      const id = ev.objectiveId || (ev.data && ev.data.planId) ||
        (typeof ev.type === 'string' && ev.type.startsWith('objective.') ? (ev.handoffId || ev.correlationId || ev.id) : null);
      if (id) {
        if (ev.correlationId && !correlationToObj.has(String(ev.correlationId))) correlationToObj.set(String(ev.correlationId), String(id));
        if (ev.handoffId && !correlationToObj.has(String(ev.handoffId))) correlationToObj.set(String(ev.handoffId), String(id));
      }
      if (ev.taskId) {
        if (ev.correlationId && !correlationToTask.has(String(ev.correlationId))) correlationToTask.set(String(ev.correlationId), String(ev.taskId));
        if (ev.handoffId && !correlationToTask.has(String(ev.handoffId))) correlationToTask.set(String(ev.handoffId), String(ev.taskId));
      }
    }

    for (const ev of recent) {
      if (!ev || typeof ev !== 'object') continue;
      const id = ev.objectiveId || (ev.data && ev.data.planId) ||
        (typeof ev.type === 'string' && ev.type.startsWith('objective.') ? (ev.handoffId || ev.correlationId || ev.id) : null) ||
        (ev.correlationId ? correlationToObj.get(String(ev.correlationId)) : null) ||
        (ev.handoffId ? correlationToObj.get(String(ev.handoffId)) : null);
      if (!id) continue;
      const entry = ensure(id);
      entry.hasEvent = true;
      if (!entry.title && (ev.objective || (ev.data && ev.data.objective))) {
        entry.title = oneLine(ev.objective || ev.data.objective);
      }
      if (!entry.project && ev.project) entry.project = String(ev.project);
      const evState = (ev.data && ev.data.state) || ev.status || null;
      if (!entry.state && evState) entry.state = String(evState);
      if (!entry.orchestrator) {
        const orch = extractOrchestrator(ev);
        if (orch) entry.orchestrator = orch;
      }
      const evTaskId = ev.taskId || (ev.correlationId ? correlationToTask.get(String(ev.correlationId)) : null) || (ev.handoffId ? correlationToTask.get(String(ev.handoffId)) : null);
      if (evTaskId) {
        entry.taskIds.add(String(evTaskId));
        entry.hasTask = true;
      }
      const evBranch = (ev.data && ev.data.branch) || ev.branch || null;
      if (evBranch) {
        recordBranch(entry, evBranch, null, ev.project, evTaskId);
      }
      if (ev.runId) entry.runIds.add(String(ev.runId));
      bump(entry, toMs(ev.at));
    }

    for (const task of tasks) {
      if (!task || typeof task !== 'object') continue;
      const tid = task.id || task.taskId;
      let target = null;
      if (task.objectiveId) {
        target = ensure(task.objectiveId);
      } else if (task.planId) {
        for (const entry of byId.values()) {
          if (entry.planIds.has(String(task.planId))) { target = entry; break; }
        }
        if (!target) {
          target = ensure(task.planId);
          target.planIds.add(String(task.planId));
        }
      } else if (tid) {
        for (const entry of byId.values()) {
          if (entry.taskIds.has(String(tid)) || (task.planTaskId && entry.taskIds.has(String(task.planTaskId)))) {
            target = entry;
            break;
          }
        }
      }
      if (!target && task.runId) {
        for (const entry of byId.values()) {
          if (entry.runIds.has(String(task.runId))) { target = entry; break; }
        }
      }
      if (!target) {
        const wt = taskWorktree(task);
        const br = task.branch ? String(task.branch) : null;
        const tp = taskProject(task);
        if (wt || br) {
          const matches = [];
          for (const entry of byId.values()) {
            const matched = entry.branches.some((b) =>
              ((br && b.branch === br) || (wt && b.worktree === wt))
              && (!b.project || !tp || b.project === tp)
            );
            if (matched) matches.push(entry);
          }
          if (matches.length === 1) target = matches[0];
        }
      }
      if (!target) continue;
      target.hasTask = true;
      if (tid) target.taskIds.add(String(tid));
      if (task.runId && task.sourceKind !== 'dispatch') target.runIds.add(String(task.runId));
      if (!target.title && task.objective) target.title = oneLine(task.objective);
      if (!target.project && task.project) target.project = String(task.project);
      if (!target.orchestrator) {
        const orch = extractOrchestrator(task);
        if (orch) target.orchestrator = orch;
      }
      bump(target, latestMs([task.updatedAt, task.endedAt, task.startedAt, task.assignedAt]));
    }

    return byId;
  }

  function selectObjective(byId, requestedId, warnings) {
    if (requestedId) {
      const exact = byId.get(String(requestedId));
      if (exact) return exact;
      for (const entry of byId.values()) {
        if (entry.planIds.has(String(requestedId))) return entry;
      }
      warnings.push(`Objective "${requestedId}" not found in recorded data`);
      return null;
    }
    const candidates = [...byId.values()].filter((e) => e.hasTask || e.hasEvent);
    if (!candidates.length) return null;
    candidates.sort((a, b) => {
      const ta = a.latestAt == null ? -Infinity : a.latestAt;
      const tb = b.latestAt == null ? -Infinity : b.latestAt;
      if (tb !== ta) return tb - ta;
      if (a.hasTask !== b.hasTask) return a.hasTask ? -1 : 1;
      return a.id.localeCompare(b.id);
    });
    return candidates[0];
  }

  function normalizeStateToken(raw) {
    return String(raw || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  }

  // Map recorded task/attempt state + review flag + open gate into { stage, status, statusLabel, tone, needsOperator }.
  function deriveAttemptPresentation({ rawState, lifecycle, planState, accepted, reviewState, hasReviewOf, hasOpenGate }) {
    const st = normalizeStateToken(lifecycle || rawState);
    const pst = normalizeStateToken(planState);
    const rev = normalizeStateToken(reviewState);
    const isFailed = st === 'failed' || st === 'error' || st === 'errored' || st === 'timeout' || st === 'timed-out' || st === 'setup-failed' || st === 'crashed' || st === 'killed';
    const isCancelled = st === 'cancelled' || st === 'canceled';
    const isAccepted = accepted === true || st === 'accepted' || pst === 'accepted';
    const isAwaitingHuman = hasOpenGate || st === 'awaiting-human' || st === 'human-decision' || st === 'needs-human' || pst === 'awaiting-human' || rev === 'awaiting-human';
    const isAwaitingOrch = !isFailed && !isCancelled && !isAccepted && (
      st === 'awaiting-orchestrator' || st === 'orchestrator-decision' || st === 'needs-decision'
      || ((st === 'waiting' || st === 'blocked' || !st) && pst === 'awaiting-orchestrator')
      || rev === 'awaiting-orchestrator'
    );
    const isVerifying = st === 'verifying' || st === 'verification' || st === 'awaiting-review' || st === 'in-review' || st === 'review'
      || ((st === 'completed' || st === 'done' || !st) && pst === 'verifying');
    const isRunning = st === 'running' || st === 'working' || st === 'active' || st === 'in-progress';
    const isQueued = st === 'queued' || st === 'pending' || st === 'created' || st === 'ready' || st === 'verifying-assignment' || st === 'dispatching' || st === 'assigned';
    const isDone = st === 'completed' || st === 'done' || st === 'complete' || st === 'success' || st === 'succeeded';
    const isBlocked = st === 'blocked' || st === 'waiting' || st === 'paused' || st === 'on-hold' || st === 'needs-revision' || st === 'cancelling';

    // Stage: review tasks keep `review`; accepted execution tasks move to `acceptance`;
    // tasks in verification/awaiting-review move to `review`; otherwise `execution`.
    let stage = 'execution';
    if (hasReviewOf) {
      stage = 'review';
    } else if (isAccepted) {
      stage = 'acceptance';
    } else if (isVerifying) {
      stage = 'review';
    }

    if (isAwaitingHuman) {
      return { stage, status: 'needs-you', statusLabel: 'Needs you', tone: 'amber', needsOperator: true, isFailed };
    }
    if (isFailed) {
      return { stage, status: 'failed', statusLabel: 'Failed', tone: 'coral', needsOperator: false, isFailed: true };
    }
    if (isCancelled) {
      return { stage, status: 'cancelled', statusLabel: 'Cancelled', tone: 'idle', needsOperator: false, isFailed: false };
    }
    if (isAwaitingOrch) {
      return { stage, status: 'orchestrator-deciding', statusLabel: 'Orchestrator deciding', tone: 'orchestrator', needsOperator: false, isFailed: false };
    }
    if (isAccepted) {
      return { stage, status: 'accepted', statusLabel: 'Accepted', tone: 'mint', needsOperator: false, isFailed: false };
    }
    if (isDone) {
      return { stage, status: 'done', statusLabel: 'Done', tone: 'mint', needsOperator: false, isFailed: false };
    }
    if (isVerifying) {
      return { stage, status: 'in-review', statusLabel: 'In review', tone: 'cyan', needsOperator: false, isFailed: false };
    }
    if (isRunning) {
      return { stage, status: 'running', statusLabel: 'Running', tone: 'cyan', needsOperator: false, isFailed: false };
    }
    if (isQueued) {
      return { stage, status: 'queued', statusLabel: 'Queued', tone: 'violet', needsOperator: false, isFailed: false };
    }
    if (isBlocked) {
      return { stage, status: 'blocked', statusLabel: 'Blocked', tone: 'violet', needsOperator: false, isFailed: false };
    }
    return { stage, status: 'queued', statusLabel: 'Queued', tone: 'violet', needsOperator: false, isFailed: false };
  }

  function computeElapsedMs(startedAt, endedAt, status, nowMs) {
    const startMs = toMs(startedAt);
    if (startMs == null) return null;
    if (endedAt != null) {
      const endMs = toMs(endedAt);
      return endMs == null ? null : Math.max(0, endMs - startMs);
    }
    if (TERMINAL_STATUSES.has(status) || status === 'queued') return null;
    if (nowMs == null) return null;
    return Math.max(0, nowMs - startMs);
  }

  function resolveReviewTargetId(rawReviewOf) {
    if (!rawReviewOf) return null;
    if (typeof rawReviewOf === 'string') {
      const trimmed = rawReviewOf.trim();
      return trimmed ? { id: trimmed, run: null } : null;
    }
    if (typeof rawReviewOf === 'object') {
      if (rawReviewOf.attemptId) return { id: String(rawReviewOf.attemptId), run: rawReviewOf.run ? String(rawReviewOf.run) : null };
      if (rawReviewOf.taskId) return { id: String(rawReviewOf.taskId), run: rawReviewOf.run ? String(rawReviewOf.run) : null };
    }
    return null;
  }

  function attemptStatusRank({ rawState, lifecycle, accepted, reviewState }) {
    const st = normalizeStateToken(lifecycle || rawState);
    const rev = normalizeStateToken(reviewState);
    const isFailed = st === 'failed' || st === 'error' || st === 'errored' || st === 'timeout' || st === 'timed-out' || st === 'setup-failed' || st === 'crashed' || st === 'killed';
    const isCancelled = st === 'cancelled' || st === 'canceled';
    const isAccepted = accepted === true || st === 'accepted';
    const isAwaitingHuman = st === 'awaiting-human' || st === 'human-decision' || st === 'needs-human' || rev === 'awaiting-human';
    const isAwaitingOrch = st === 'awaiting-orchestrator' || st === 'orchestrator-decision' || st === 'needs-decision' || rev === 'awaiting-orchestrator';
    const isVerifying = st === 'verifying' || st === 'verification' || st === 'awaiting-review' || st === 'in-review' || st === 'review';
    const isRunning = st === 'running' || st === 'working' || st === 'active' || st === 'in-progress';
    const isQueued = st === 'queued' || st === 'pending' || st === 'created' || st === 'ready' || st === 'verifying-assignment' || st === 'dispatching' || st === 'assigned';
    const isDone = st === 'completed' || st === 'done' || st === 'complete' || st === 'success' || st === 'succeeded';
    const isBlocked = st === 'blocked' || st === 'waiting' || st === 'paused' || st === 'on-hold' || st === 'needs-revision' || st === 'cancelling';

    if (isAccepted) return 7;
    if (isDone || isFailed || isCancelled) return 6;
    if (isAwaitingHuman || isAwaitingOrch) return 5;
    if (isVerifying) return 4;
    if (isBlocked) return 3;
    if (isRunning) return 2;
    if (isQueued) return 1;
    return 0;
  }

  function compareAttemptCandidates(a, b) {
    const ta = latestMs([a.updatedAt, a.endedAt, a.startedAt]);
    const tb = latestMs([b.updatedAt, b.endedAt, b.startedAt]);
    if (ta !== tb) {
      if (tb == null) return -1;
      if (ta == null) return 1;
      return tb - ta;
    }
    const ra = attemptStatusRank(a);
    const rb = attemptStatusRank(b);
    if (rb !== ra) return rb - ra;
    if (a.fromTopLevel !== b.fromTopLevel) return a.fromTopLevel ? -1 : 1;
    return compareStrings(a.lifecycle || '', b.lifecycle || '')
      || compareStrings(a.rawState || '', b.rawState || '')
      || compareStrings(a.agent || '', b.agent || '')
      || compareStrings(a.model || '', b.model || '')
      || compareStrings(a.title || '', b.title || '')
      || compareStrings(a.snapshotCanonical || canonicalStringify(a), b.snapshotCanonical || canonicalStringify(b));
  }

  function compareTaskRows(a, b) {
    const na = Number(a.attempt) || 0;
    const nb = Number(b.attempt) || 0;
    if (nb !== na) return nb - na;
    const ta = latestMs([a.updatedAt, a.endedAt, a.startedAt, a.assignedAt]);
    const tb = latestMs([b.updatedAt, b.endedAt, b.startedAt, b.assignedAt]);
    if (ta !== tb) {
      if (tb == null) return -1;
      if (ta == null) return 1;
      return tb - ta;
    }
    const da = Array.isArray(a.dependsOn) ? a.dependsOn.length : 0;
    const db = Array.isArray(b.dependsOn) ? b.dependsOn.length : 0;
    if (db !== da) return db - da;
    const ha = Array.isArray(a.attempts) ? a.attempts.length : 0;
    const hb = Array.isArray(b.attempts) ? b.attempts.length : 0;
    if (hb !== ha) return hb - ha;
    return compareStrings(a.attemptId || '', b.attemptId || '')
      || compareStrings(a.label || a.title || '', b.label || b.title || '')
      || compareStrings(canonicalStringify(a), canonicalStringify(b));
  }

  function earliestIso(values) {
    let best = null;
    for (const v of values) {
      const ms = toMs(v);
      if (ms != null && (best == null || ms < best)) best = ms;
    }
    return best == null ? null : new Date(best).toISOString();
  }

  function collectAttemptsForTaskRows(taskId, rows, planTask, warnings) {
    const byAttemptId = new Map();
    const pushCandidate = (cand) => {
      if (!byAttemptId.has(cand.attemptId)) byAttemptId.set(cand.attemptId, []);
      byAttemptId.get(cand.attemptId).push(cand);
    };

    const currentRefs = [];
    for (const task of rows) {
      const rawHistory = Array.isArray(task.attempts) ? task.attempts : [];
      for (let i = 0; i < rawHistory.length; i++) {
        const a = rawHistory[i];
        if (!a || typeof a !== 'object') continue;
        const n = Math.max(1, Number(a.n != null ? a.n : a.attempt) || (i + 1));
        const aid = String(a.id || a.attemptId || `${taskId}#${n}`);
        pushCandidate({
          attempt: n,
          attemptId: aid,
          agent: a.agent != null ? String(a.agent) : null,
          fallbackAgent: task.agent != null ? String(task.agent) : null,
          model: a.model != null ? String(a.model) : null,
          title: a.title || a.label || null,
          lifecycle: a.lifecycle || null,
          rawState: a.state || null,
          accepted: a.accepted === true,
          reviewState: a.review && a.review.state ? a.review.state : null,
          startedAt: a.startedAt || null,
          endedAt: a.endedAt || null,
          updatedAt: a.updatedAt || a.endedAt || a.startedAt || null,
          cost: extractCost(a),
          reason: extractReason(a),
          fromTopLevel: false,
          snapshotCanonical: canonicalStringify(a)
        });
      }

      const rowN = Math.max(1, Number(task.attempt != null ? task.attempt : (planTask && planTask.attempt)) || 1);
      const rowAid = String(task.attemptId || `${taskId}#${rowN}`);
      const rowTs = latestMs([task.updatedAt, task.endedAt, task.startedAt, task.assignedAt]);
      currentRefs.push({ n: rowN, aid: rowAid, ts: rowTs });

      pushCandidate({
        attempt: rowN,
        attemptId: rowAid,
        agent: task.agent != null ? String(task.agent) : null,
        fallbackAgent: planTask && planTask.agent ? String(planTask.agent) : null,
        model: task.model != null ? String(task.model) : null,
        title: task.label || task.title || task.objective || null,
        lifecycle: task.lifecycle || null,
        rawState: task.state || null,
        accepted: task.accepted === true,
        reviewState: task.review && task.review.state ? task.review.state : null,
        startedAt: task.startedAt || null,
        endedAt: task.endedAt || null,
        updatedAt: task.updatedAt || task.endedAt || task.startedAt || task.assignedAt || null,
        cost: extractCost(task),
        reason: extractReason(task),
        fromTopLevel: true,
        snapshotCanonical: canonicalStringify(task)
      });
    }

    currentRefs.sort((a, b) => {
      if (b.n !== a.n) return b.n - a.n;
      if (a.ts !== b.ts) {
        if (b.ts == null) return -1;
        if (a.ts == null) return 1;
        return b.ts - a.ts;
      }
      return a.aid.localeCompare(b.aid);
    });
    const maxCurrentN = currentRefs.length ? currentRefs[0].n : 1;
    const currentAttemptId = currentRefs.length ? currentRefs[0].aid : null;

    const merged = [];
    for (const [aid, candidates] of byAttemptId.entries()) {
      const sorted = candidates.slice().sort(compareAttemptCandidates);
      const isCurrent = aid === currentAttemptId;
      const primary = sorted[0];

      const pickFirst = (getter) => {
        for (const c of sorted) {
          const val = getter(c);
          if (val != null && val !== '') return val;
        }
        return null;
      };

      const agent = pickFirst((c) => c.agent)
        || pickFirst((c) => c.fallbackAgent)
        || (planTask && planTask.agent ? String(planTask.agent) : null);
      const model = pickFirst((c) => c.model)
        || (isCurrent && planTask && planTask.model ? String(planTask.model) : null);
      const title = pickFirst((c) => c.title)
        || (isCurrent && planTask ? (planTask.objective || planTask.title || null) : null);
      const lifecycle = pickFirst((c) => c.lifecycle);
      const rawState = pickFirst((c) => c.rawState)
        || (isCurrent && planTask && planTask.state ? String(planTask.state) : null);
      const planState = isCurrent && planTask && planTask.state ? String(planTask.state) : null;
      const accepted = sorted.some((c) => c.accepted)
        || (isCurrent && Boolean(planTask && planTask.state === 'accepted'));
      const reviewState = pickFirst((c) => c.reviewState);
      const reason = pickFirst((c) => c.reason);
      const startedAt = earliestIso(sorted.map((c) => c.startedAt)) || pickFirst((c) => c.startedAt);
      const latestEndedMs = latestMs(sorted.map((c) => c.endedAt));
      const endedAt = latestEndedMs != null ? new Date(latestEndedMs).toISOString() : pickFirst((c) => c.endedAt);
      const cost = pickFirst((c) => c.cost);

      merged.push({
        attempt: Math.max(...sorted.map((c) => c.attempt)),
        attemptId: aid,
        agent,
        model,
        title,
        lifecycle,
        rawState,
        planState,
        accepted,
        reviewState,
        reason,
        startedAt,
        endedAt,
        cost,
        isCurrent
      });
    }

    merged.sort((a, b) => a.attempt - b.attempt || a.attemptId.localeCompare(b.attemptId));

    const minN = merged.length ? merged[0].attempt : 1;
    const maxN = merged.length ? Math.max(maxCurrentN, merged[merged.length - 1].attempt) : 1;
    const anyTruncated = rows.some((r) => r.attemptsTruncated === true || r.attemptsCapped === true);
    const capped = anyTruncated || minN > 1 || merged.length < maxN;
    if (capped) {
      warnings.push(`Task ${taskId}: attempt history is capped (${merged.length} of ${maxN} attempts recorded; earliest is #${minN})`);
    }

    return merged;
  }

  function buildRunTree(input, opts = {}) {
    const warnings = [];
    const options = opts && typeof opts === 'object' ? opts : {};
    const nowMs = options.now === undefined ? null : toMs(options.now);

    if (!input || typeof input !== 'object') {
      warnings.push('No input provided; returning an empty RunTree');
      return {
        objective: null,
        orchestrator: null,
        nodes: [],
        edges: [],
        orchestration: buildOrchestration(null),
        summary: {
          running: 0,
          openDecisions: 0,
          failed: 0,
          cost: { recordedUsd: 0, attemptsWithCost: 0, attemptsTotal: 0, partial: false }
        },
        warnings
      };
    }

    const tasks = normalizeList(input.tasks);
    const coordination = input.coordination && typeof input.coordination === 'object' ? input.coordination : null;
    const gates = Array.isArray(input.gates) ? input.gates : [];
    const plans = normalizePlans(input.plans, coordination);

    const objectives = collectObjectives(plans, coordination, tasks);
    const selected = selectObjective(objectives, options.objectiveId || null, warnings);

    if (!selected) {
      if (!options.objectiveId) warnings.push('No recorded objective found');
      return {
        objective: null,
        orchestrator: null,
        nodes: [],
        edges: [],
        orchestration: buildOrchestration(coordination),
        summary: {
          running: 0,
          openDecisions: 0,
          failed: 0,
          cost: { recordedUsd: 0, attemptsWithCost: 0, attemptsTotal: 0, partial: false }
        },
        warnings
      };
    }

    const objective = {
      id: selected.id,
      title: selected.title,
      project: selected.project,
      state: selected.state
    };

    // Orchestrator: check objective record, coordination project/root, or input.orchestrator.
    let orchestrator = selected.orchestrator
      || (selected.project && coordination && coordination.projects && coordination.projects[selected.project] && extractOrchestrator(coordination.projects[selected.project]))
      || extractOrchestrator(coordination)
      || extractOrchestrator(input)
      || null;

    if (!orchestrator) {
      warnings.push(`Project orchestrator (agent and model) is not recorded for objective "${selected.id}"`);
    } else if (!orchestrator.model) {
      warnings.push(`Orchestrator model is not recorded for objective "${selected.id}"`);
    }

    // Index tasks belonging to the selected objective.
    const planTasksById = new Map();
    const planTaskOrder = [];
    if (selected.plan && Array.isArray(selected.plan.tasks)) {
      for (const pt of selected.plan.tasks) {
        if (!pt || (!pt.id && !pt.taskId)) continue;
        const pid = String(pt.id || pt.taskId);
        planTasksById.set(pid, pt);
        planTaskOrder.push(pid);
      }
    }

    const selectedBranches = Array.isArray(selected.branches) ? selected.branches : [];
    const selectedWorktrees = new Set();
    const selectedBranchStrings = new Set();
    const worktreeToTaskIds = new Map();
    const branchToTaskIds = new Map();
    for (const b of selectedBranches) {
      if (b.worktree) selectedWorktrees.add(b.worktree);
      if (b.branch) selectedBranchStrings.add(b.branch);
      if (b.taskId) {
        if (b.worktree) {
          if (!worktreeToTaskIds.has(b.worktree)) worktreeToTaskIds.set(b.worktree, new Set());
          worktreeToTaskIds.get(b.worktree).add(b.taskId);
        }
        if (b.branch) {
          if (!branchToTaskIds.has(b.branch)) branchToTaskIds.set(b.branch, new Set());
          branchToTaskIds.get(b.branch).add(b.taskId);
        }
      }
    }

    const liveTaskRowsById = new Map();
    const liveTaskOrder = [];
    const belongingTaskRows = [];
    for (const t of tasks) {
      const tid = t && (t.id || t.taskId);
      if (!tid) continue;
      const id = String(tid);
      const wt = taskWorktree(t);
      const br = t.branch ? String(t.branch) : null;
      const tp = taskProject(t);
      const projectOk = !selected.project || !tp || selected.project === tp;
      const branchBelongs = projectOk && ((br && selectedBranchStrings.has(br)) || (wt && selectedWorktrees.has(wt)));
      const belongs = (t.objectiveId && String(t.objectiveId) === selected.id)
        || (t.planId && selected.planIds.has(String(t.planId)))
        || selected.taskIds.has(id)
        || (t.planTaskId && selected.taskIds.has(String(t.planTaskId)))
        || (t.runId && t.sourceKind !== 'dispatch' && selected.runIds.has(String(t.runId)))
        || branchBelongs;
      if (!belongs) continue;
      belongingTaskRows.push(t);
      if (!liveTaskRowsById.has(id)) {
        liveTaskOrder.push(id);
        liveTaskRowsById.set(id, []);
      }
      liveTaskRowsById.get(id).push(t);
    }

    // Resolve live dispatch tasks back to their recorded plan tasks via planTaskId or recorded branch/worktree.
    const liveToPlanTaskId = new Map();
    const planTaskToLiveIds = new Map();
    for (const id of liveTaskOrder) {
      const rows = (liveTaskRowsById.get(id) || []).slice().sort(compareTaskRows);
      let matchedPlanId = null;
      if (planTasksById.has(id)) {
        matchedPlanId = id;
      } else {
        for (const t of rows) {
          if (t.planTaskId && planTasksById.has(String(t.planTaskId))) {
            matchedPlanId = String(t.planTaskId);
            break;
          }
        }
      }
      if (!matchedPlanId) {
        const candidateIds = new Set();
        for (const t of rows) {
          const wt = taskWorktree(t);
          const br = t.branch ? String(t.branch) : null;
          const tp = taskProject(t);
          const projectOk = !selected.project || !tp || selected.project === tp;
          if (!projectOk) continue;
          if (br && branchToTaskIds.has(br)) {
            for (const cid of branchToTaskIds.get(br)) candidateIds.add(cid);
          }
          if (wt && worktreeToTaskIds.has(wt)) {
            for (const cid of worktreeToTaskIds.get(wt)) candidateIds.add(cid);
          }
        }
        const planCandidates = [...candidateIds].filter((cid) => planTasksById.has(cid));
        if (planCandidates.length === 1) {
          matchedPlanId = planCandidates[0];
        }
      }
      if (matchedPlanId) {
        liveToPlanTaskId.set(id, matchedPlanId);
        if (matchedPlanId !== id) {
          if (!planTaskToLiveIds.has(matchedPlanId)) planTaskToLiveIds.set(matchedPlanId, []);
          planTaskToLiveIds.get(matchedPlanId).push(id);
        }
      }
    }

    const orderedTaskIds = [];
    const seenTaskIds = new Set();
    for (const pid of planTaskOrder) {
      const aliasedLives = planTaskToLiveIds.get(pid);
      if (aliasedLives && aliasedLives.length) {
        for (const lid of aliasedLives) {
          if (!seenTaskIds.has(lid)) {
            seenTaskIds.add(lid);
            orderedTaskIds.push(lid);
          }
        }
      } else if (!seenTaskIds.has(pid)) {
        seenTaskIds.add(pid);
        orderedTaskIds.push(pid);
      }
    }
    for (const id of liveTaskOrder) {
      if (seenTaskIds.has(id)) continue;
      seenTaskIds.add(id);
      orderedTaskIds.push(id);
    }

    // Index Orca runIds and bare task IDs for tasks in this objective.
    const knownTaskIds = new Set(orderedTaskIds);
    const orcaRunByTaskId = new Map();
    const bareOrcaTasks = new Map();
    for (const tid of orderedTaskIds) {
      const rows = (liveTaskRowsById.get(tid) || []).slice().sort(compareTaskRows);
      const parsed = parseOrcaTaskId(tid);
      const orcaRow = rows.find((r) => r && r.sourceKind === 'orca' && r.runId);
      const runId = parsed ? parsed.runId : (orcaRow ? String(orcaRow.runId) : null);
      if (runId) {
        orcaRunByTaskId.set(tid, runId);
        if (parsed) {
          if (!bareOrcaTasks.has(parsed.bareId)) bareOrcaTasks.set(parsed.bareId, []);
          bareOrcaTasks.get(parsed.bareId).push({ taskId: tid, runId });
        }
      }
    }

    // Index open gates by attemptId and taskId (resolving recorded runIds first and rejecting
    // bare IDs that are ambiguous across supplied tasks/runs).
    const openGates = gates.filter(isGateOpen);
    const gatesByAttemptId = new Map();
    const gatesByTaskId = new Map();
    const matchedGateRefs = new Set();

    const collectGateBareMatches = (bareId, includeExternal) => {
      const candidates = new Map();
      if (knownTaskIds.has(bareId)) {
        candidates.set(`sel:${bareId}`, {
          taskId: bareId,
          runId: orcaRunByTaskId.get(bareId) || null,
          selected: true
        });
      } else if (planTaskToLiveIds.has(bareId)) {
        const targets = planTaskToLiveIds.get(bareId);
        const targetId = targets[targets.length - 1];
        candidates.set(`sel:${targetId}`, {
          taskId: targetId,
          runId: orcaRunByTaskId.get(targetId) || null,
          selected: true
        });
      }
      for (const m of (bareOrcaTasks.get(bareId) || [])) {
        candidates.set(`sel:${m.taskId}`, {
          taskId: m.taskId,
          runId: m.runId,
          selected: true
        });
      }
      if (includeExternal) {
        for (const t of tasks) {
          const tid = t && (t.id || t.taskId) ? String(t.id || t.taskId) : null;
          if (!tid || knownTaskIds.has(tid)) continue;
          const parsed = parseOrcaTaskId(tid);
          if (parsed && parsed.bareId === bareId) {
            candidates.set(`ext:${tid}`, {
              taskId: tid,
              runId: parsed.runId,
              selected: false
            });
          } else if (tid === bareId || (t.planTaskId && String(t.planTaskId) === bareId)) {
            const objKey = t.objectiveId
              ? String(t.objectiveId)
              : (t.planId ? String(t.planId) : (t.project ? String(t.project) : 'external'));
            const rId = t.sourceKind === 'orca' && t.runId ? String(t.runId) : null;
            candidates.set(`ext:${objKey}:${tid}`, {
              taskId: tid,
              runId: rId,
              selected: false
            });
          }
        }
        for (const p of plans) {
          const pObjId = String(p.objectiveId || p.id);
          if (pObjId === selected.id) continue;
          for (const pt of (Array.isArray(p.tasks) ? p.tasks : [])) {
            const ptid = pt && (pt.id || pt.taskId) ? String(pt.id || pt.taskId) : null;
            if (!ptid) continue;
            const parsed = parseOrcaTaskId(ptid);
            if (parsed && parsed.bareId === bareId) {
              candidates.set(`ext:${ptid}`, {
                taskId: ptid,
                runId: parsed.runId,
                selected: false
              });
            } else if (ptid === bareId) {
              const key = `ext:${pObjId}:${ptid}`;
              if (!candidates.has(key)) {
                candidates.set(key, {
                  taskId: ptid,
                  runId: null,
                  selected: false
                });
              }
            }
          }
        }
      }
      return [...candidates.values()];
    };

    for (const gate of openGates) {
      if (gate.objectiveId && String(gate.objectiveId) !== selected.id) continue;
      if (gate.attemptId) {
        const aid = String(gate.attemptId);
        if (!gatesByAttemptId.has(aid)) gatesByAttemptId.set(aid, []);
        gatesByAttemptId.get(aid).push(gate);
      }
      const gtid = gateTaskId(gate);
      if (gtid) {
        let targetTaskId = null;
        const explicitGateRunId = (gate.runId || gate.run) ? String(gate.runId || gate.run) : null;
        if (parseOrcaTaskId(gtid)) {
          if (knownTaskIds.has(gtid)) targetTaskId = gtid;
        } else if (explicitGateRunId) {
          const qualified = `orca:${explicitGateRunId}:${gtid}`;
          if (knownTaskIds.has(qualified)) {
            targetTaskId = qualified;
          } else if (planTaskToLiveIds.has(qualified)) {
            const targets = planTaskToLiveIds.get(qualified);
            targetTaskId = targets[targets.length - 1];
          }
        } else {
          const allMatches = collectGateBareMatches(gtid, !gate.objectiveId);
          const selectedMatches = allMatches.filter((m) => m.selected);
          if (selectedMatches.length > 0) {
            if (allMatches.length === 1) {
              targetTaskId = selectedMatches[0].taskId;
            } else {
              const distinctRuns = [...new Set(allMatches.map((m) => m.runId).filter(Boolean))].sort();
              if (distinctRuns.length > 1) {
                warnings.push(`Gate${gate.id ? ' ' + gate.id : ''}: bare taskId "${gtid}" matches multiple Orca runs (${distinctRuns.join(', ')}); cannot assign without runId`);
              } else {
                const matchLabels = [...new Set(allMatches.map((m) => m.taskId))].sort();
                warnings.push(`Gate${gate.id ? ' ' + gate.id : ''}: bare taskId "${gtid}" matches multiple tasks (${matchLabels.join(', ')}); cannot assign without runId`);
              }
            }
          }
        }
        if (targetTaskId) {
          if (!gatesByTaskId.has(targetTaskId)) gatesByTaskId.set(targetTaskId, []);
          gatesByTaskId.get(targetTaskId).push(gate);
        }
      }
    }

    // Pre-resolve recorded cost per attemptId across all belonging rows before building nodes/summary.
    const costValuesByAttemptId = new Map();
    const recordAttemptCost = (aid, rawRecord) => {
      const c = extractCost(rawRecord);
      if (c != null) {
        if (!costValuesByAttemptId.has(aid)) costValuesByAttemptId.set(aid, new Set());
        costValuesByAttemptId.get(aid).add(c);
      } else if (!costValuesByAttemptId.has(aid)) {
        costValuesByAttemptId.set(aid, new Set());
      }
    };
    for (const t of belongingTaskRows) {
      const tid = String(t.id || t.taskId);
      const pt = planTasksById.get(liveToPlanTaskId.get(tid) || tid) || null;
      const rawHistory = Array.isArray(t.attempts) ? t.attempts : [];
      for (let i = 0; i < rawHistory.length; i++) {
        const a = rawHistory[i];
        if (!a || typeof a !== 'object') continue;
        const n = Math.max(1, Number(a.n != null ? a.n : a.attempt) || (i + 1));
        const aid = String(a.id || a.attemptId || `${tid}#${n}`);
        recordAttemptCost(aid, a);
      }
      const currentN = Math.max(1, Number(t.attempt != null ? t.attempt : (pt && pt.attempt)) || 1);
      const currentAid = String(t.attemptId || `${tid}#${currentN}`);
      recordAttemptCost(currentAid, t);
    }
    for (const taskId of orderedTaskIds) {
      if (liveTaskRowsById.has(taskId)) continue;
      const pt = planTasksById.get(taskId);
      if (!pt) continue;
      const currentN = Math.max(1, Number(pt.attempt) || 1);
      const currentAid = String(`${taskId}#${currentN}`);
      recordAttemptCost(currentAid, pt);
    }

    const resolvedCostByAttemptId = new Map();
    const sortedCostAttemptIds = [...costValuesByAttemptId.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const aid of sortedCostAttemptIds) {
      const vals = costValuesByAttemptId.get(aid);
      if (!vals || vals.size === 0) {
        resolvedCostByAttemptId.set(aid, null);
      } else if (vals.size === 1) {
        resolvedCostByAttemptId.set(aid, [...vals][0]);
      } else {
        resolvedCostByAttemptId.set(aid, null);
        const sortedVals = [...vals].sort((a, b) => a - b);
        warnings.push(`Attempt ${aid}: conflicting recorded costs (${sortedVals.join(', ')}); cost set to null`);
      }
    }

    // Build attempt nodes.
    const nodes = [];
    const nodeById = new Map();
    const attemptsByTaskId = new Map();
    const taskMetaById = new Map();
    const usedNodeIds = new Set();
    const failedNodeIds = new Set();

    for (const taskId of orderedTaskIds) {
      const liveRows = (liveTaskRowsById.get(taskId) || []).slice().sort(compareTaskRows);
      const planTask = planTasksById.get(liveToPlanTaskId.get(taskId) || taskId) || null;
      const effectiveRows = liveRows.length
        ? liveRows
        : [{
          id: taskId,
          agent: planTask.agent || null,
          model: planTask.model || null,
          label: planTask.objective || planTask.title || taskId,
          state: planTask.state === 'running' && !planTask.attempt ? 'queued' : (planTask.state || 'queued'),
          attempt: planTask.attempt || 1,
          dependsOn: planTask.dependsOn || [],
          reviewOf: planTask.reviewOf || null
        }];

      const dependsOnCollected = [];
      for (const r of effectiveRows) {
        if (Array.isArray(r.dependsOn)) {
          for (const d of r.dependsOn) {
            const s = String(d);
            if (s && !dependsOnCollected.includes(s)) dependsOnCollected.push(s);
          }
        }
      }
      if (!dependsOnCollected.length && planTask && Array.isArray(planTask.dependsOn)) {
        for (const d of planTask.dependsOn) {
          const s = String(d);
          if (s && !dependsOnCollected.includes(s)) dependsOnCollected.push(s);
        }
      }
      const dependsOn = dependsOnCollected;

      let rawReviewOf = null;
      for (const r of effectiveRows) {
        if (r.reviewOf) {
          rawReviewOf = r.reviewOf;
          break;
        }
      }
      if (!rawReviewOf && planTask && planTask.reviewOf) {
        rawReviewOf = planTask.reviewOf;
      }

      let taskFallbackTitle = null;
      for (const r of effectiveRows) {
        const t = r.label || r.title || r.objective;
        if (t) {
          taskFallbackTitle = t;
          break;
        }
      }

      taskMetaById.set(taskId, { dependsOn, rawReviewOf });

      const rawAttempts = collectAttemptsForTaskRows(taskId, effectiveRows, planTask, warnings);
      const taskNodes = [];

      for (let i = 0; i < rawAttempts.length; i++) {
        const att = rawAttempts[i];
        let nodeId = att.attemptId;
        if (usedNodeIds.has(nodeId)) {
          nodeId = `${taskId}:${att.attemptId}`;
        }
        usedNodeIds.add(nodeId);

        const attemptGates = gatesByAttemptId.get(att.attemptId) || [];
        const taskLevelGates = att.isCurrent ? (gatesByTaskId.get(taskId) || []) : [];
        const matchedGates = [...attemptGates, ...taskLevelGates];
        for (const g of matchedGates) matchedGateRefs.add(g);

        const presentation = deriveAttemptPresentation({
          rawState: att.rawState,
          lifecycle: att.lifecycle,
          planState: att.planState,
          accepted: att.accepted,
          reviewState: att.reviewState,
          hasReviewOf: Boolean(rawReviewOf),
          hasOpenGate: matchedGates.length > 0
        });

        const title = oneLine(att.title || taskFallbackTitle || (planTask && (planTask.objective || planTask.title)) || taskId) || taskId;
        const startedAt = toIso(att.startedAt);
        const endedAt = toIso(att.endedAt);
        const elapsedMs = computeElapsedMs(startedAt, endedAt, presentation.status, nowMs);
        if (nowMs == null && endedAt == null && !TERMINAL_STATUSES.has(presentation.status) && presentation.status !== 'queued') {
          warnings.push('Reference clock (opts.now) not provided; elapsedMs is null for active attempts');
        }

        const resolvedCost = resolvedCostByAttemptId.has(att.attemptId)
          ? resolvedCostByAttemptId.get(att.attemptId)
          : att.cost;

        const gateQuestion = matchedGates.length
          ? (oneLine(matchedGates[0].question != null ? matchedGates[0].question : matchedGates[0].detail) || null)
          : null;
        const node = {
          id: nodeId,
          taskId,
          attemptId: att.attemptId,
          attempt: att.attempt,
          agent: att.agent,
          model: att.model,
          title,
          stage: presentation.stage,
          status: presentation.status,
          statusLabel: presentation.statusLabel,
          tone: presentation.tone,
          needsOperator: presentation.needsOperator,
          startedAt,
          endedAt,
          elapsedMs,
          cost: resolvedCost,
          gateQuestion,
          failReason: presentation.isFailed ? att.reason : null,
          branchCost: null,
          parentId: null,
          retryOf: null,
          reviewOf: null
        };

        if (presentation.isFailed) failedNodeIds.add(node.id);

        nodes.push(node);
        nodeById.set(node.id, node);
        taskNodes.push(node);
      }

      attemptsByTaskId.set(taskId, taskNodes);
    }

    // Build edges and link fields (`retryOf`, `parentId`, `reviewOf`) strictly from recorded relationships.
    const edges = [];
    const seenEdges = new Set();
    const pushEdge = (from, to, kind) => {
      if (!from || !to || !EDGE_KINDS.includes(kind)) return;
      if (!nodeById.has(from) || !nodeById.has(to)) return;
      const key = `${from}|${to}|${kind}`;
      if (seenEdges.has(key)) return;
      seenEdges.add(key);
      edges.push({ from, to, kind });
    };

    // 1. Retry edges (failed/previous attempt -> consecutive next attempt of the same task).
    for (const taskId of orderedTaskIds) {
      const taskNodes = attemptsByTaskId.get(taskId) || [];
      for (let i = 1; i < taskNodes.length; i++) {
        const prev = taskNodes[i - 1];
        const curr = taskNodes[i];
        if (curr.attempt === prev.attempt + 1) {
          curr.retryOf = prev.id;
          pushEdge(prev.id, curr.id, 'retry');
        }
      }
    }

    const resolveTaskRef = (refId, ownerTaskId, explicitRunId = null) => {
      const scopedRunId = explicitRunId || orcaRunByTaskId.get(ownerTaskId) || null;
      const isQualified = Boolean(parseOrcaTaskId(refId));
      if (scopedRunId && !isQualified) {
        const qualified = `orca:${scopedRunId}:${refId}`;
        if (attemptsByTaskId.has(qualified)) {
          return { nodes: attemptsByTaskId.get(qualified), ambiguousRuns: null, ambiguousTargets: null };
        }
        if (planTaskToLiveIds.has(qualified)) {
          const targets = planTaskToLiveIds.get(qualified);
          const targetId = targets[targets.length - 1];
          if (attemptsByTaskId.has(targetId)) {
            return { nodes: attemptsByTaskId.get(targetId), ambiguousRuns: null, ambiguousTargets: null };
          }
        }
      }
      if (!scopedRunId && !isQualified) {
        const candidates = new Map();
        if (attemptsByTaskId.has(refId)) {
          candidates.set(refId, { taskId: refId, runId: orcaRunByTaskId.get(refId) || null });
        } else if (planTaskToLiveIds.has(refId)) {
          const targets = planTaskToLiveIds.get(refId);
          const targetId = targets[targets.length - 1];
          if (attemptsByTaskId.has(targetId)) {
            candidates.set(targetId, { taskId: targetId, runId: orcaRunByTaskId.get(targetId) || null });
          }
        }
        for (const m of (bareOrcaTasks.get(refId) || [])) {
          if (attemptsByTaskId.has(m.taskId)) {
            candidates.set(m.taskId, { taskId: m.taskId, runId: m.runId });
          }
        }
        const candidateList = [...candidates.values()];
        const distinctRuns = [...new Set(candidateList.map((c) => c.runId).filter(Boolean))].sort(compareStrings);
        if (distinctRuns.length > 1) {
          return { nodes: null, ambiguousRuns: distinctRuns, ambiguousTargets: null };
        }
        if (candidateList.length > 1) {
          const matchLabels = candidateList.map((c) => c.taskId).sort(compareStrings);
          return { nodes: null, ambiguousRuns: null, ambiguousTargets: matchLabels };
        }
        if (candidateList.length === 1) {
          return { nodes: attemptsByTaskId.get(candidateList[0].taskId), ambiguousRuns: null, ambiguousTargets: null };
        }
        return { nodes: null, ambiguousRuns: null, ambiguousTargets: null };
      }
      if (attemptsByTaskId.has(refId)) {
        return { nodes: attemptsByTaskId.get(refId), ambiguousRuns: null, ambiguousTargets: null };
      }
      if (planTaskToLiveIds.has(refId)) {
        const targets = planTaskToLiveIds.get(refId);
        const targetId = targets[targets.length - 1];
        if (attemptsByTaskId.has(targetId)) {
          return { nodes: attemptsByTaskId.get(targetId), ambiguousRuns: null, ambiguousTargets: null };
        }
      }
      return { nodes: null, ambiguousRuns: null, ambiguousTargets: null };
    };

    // 2. Parent edges from recorded `dependsOn` + Review edges from recorded `reviewOf`.
    for (const taskId of orderedTaskIds) {
      const taskNodes = attemptsByTaskId.get(taskId) || [];
      if (!taskNodes.length) continue;
      const firstNode = taskNodes[0];
      const meta = taskMetaById.get(taskId);

      // Resolve recorded reviewOf target first so we know whether this is a review task.
      let reviewTargetNode = null;
      if (meta.rawReviewOf) {
        const targetInfo = resolveReviewTargetId(meta.rawReviewOf);
        if (targetInfo) {
          const targetRef = targetInfo.id;
          if (nodeById.has(targetRef)) {
            reviewTargetNode = nodeById.get(targetRef);
          } else {
            const resolved = resolveTaskRef(targetRef, taskId, targetInfo.run);
            if (resolved.nodes && resolved.nodes.length) {
              reviewTargetNode = resolved.nodes[resolved.nodes.length - 1];
            } else if (resolved.ambiguousRuns) {
              warnings.push(`Task ${taskId}: reviewOf target "${targetRef}" matches multiple Orca runs (${resolved.ambiguousRuns.join(', ')})`);
            } else if (resolved.ambiguousTargets) {
              warnings.push(`Task ${taskId}: reviewOf target "${targetRef}" matches multiple tasks (${resolved.ambiguousTargets.join(', ')})`);
            }
          }
          if (reviewTargetNode) {
            for (const n of taskNodes) n.reviewOf = reviewTargetNode.id;
            pushEdge(reviewTargetNode.id, firstNode.id, 'review');
          } else {
            for (const n of taskNodes) n.reviewOf = targetRef;
            warnings.push(`Task ${taskId}: reviewOf target "${targetRef}" not found in recorded tasks`);
          }
        }
      }

      const resolvedParents = [];
      for (const depTaskId of meta.dependsOn) {
        const resolved = resolveTaskRef(depTaskId, taskId);
        if (resolved.nodes && resolved.nodes.length) {
          resolvedParents.push(resolved.nodes[resolved.nodes.length - 1]);
        } else if (resolved.ambiguousRuns) {
          warnings.push(`Task ${taskId}: parent "${depTaskId}" matches multiple Orca runs (${resolved.ambiguousRuns.join(', ')}); cannot resolve`);
        } else if (resolved.ambiguousTargets) {
          warnings.push(`Task ${taskId}: parent "${depTaskId}" matches multiple tasks (${resolved.ambiguousTargets.join(', ')}); cannot resolve`);
        } else {
          warnings.push(`Task ${taskId}: parent "${depTaskId}" not recorded in objective tasks`);
        }
      }

      if (resolvedParents.length) {
        const primaryParent = resolvedParents[0];
        for (const n of taskNodes) n.parentId = primaryParent.id;
        for (const parentNode of resolvedParents) {
          pushEdge(parentNode.id, firstNode.id, 'parent');
        }
      } else if (!meta.rawReviewOf) {
        for (const n of taskNodes) n.parentId = objective.id;
        warnings.push(`Task ${taskId}: parent not recorded (attached to objective ${objective.id})`);
      }
    }

    // Branch cost roll-up: each node carries its branch total (own cost plus
    // every descendant counted exactly once). Descendants are the nodes the
    // branch renders together: children via recorded parent edges, later
    // attempts via retry edges, and reviews via recorded reviewOf targets.
    // Recorded cost only; partial is true when any branch member has no
    // recorded cost. A leaf's branch is itself.
    const branchMembersOf = (rootId) => {
      const seen = new Set([rootId]);
      const stack = [rootId];
      while (stack.length) {
        const current = stack.pop();
        const currentNode = nodeById.get(current);
        const currentAttempt = currentNode ? currentNode.attemptId : null;
        for (const candidate of nodes) {
          if (!candidate || seen.has(candidate.id)) continue;
          if (candidate.parentId === current
            || candidate.retryOf === current
            || (candidate.reviewOf != null
              && (candidate.reviewOf === current || candidate.reviewOf === currentAttempt))) {
            seen.add(candidate.id);
            stack.push(candidate.id);
          }
        }
      }
      return [...seen].map((id) => nodeById.get(id)).filter(Boolean)
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    };
    for (const node of nodes) {
      const members = branchMembersOf(node.id);
      let sum = 0;
      let withCost = 0;
      for (const member of members) {
        if (member.cost != null) {
          withCost += 1;
          sum += member.cost;
        }
      }
      node.branchCost = {
        recordedUsd: Math.round(sum * 1e6) / 1e6,
        attemptsWithCost: withCost,
        attemptsTotal: members.length,
        partial: withCost < members.length
      };
    }

    // Summary over ALL attempts of the objective (lifecycle and operator decision counted independently;
    // cost resolved per attemptId and summed deterministically in sorted attemptId order).
    let running = 0;
    let nodeDecisions = 0;
    let failed = 0;
    const seenCostAttemptIds = new Set();

    for (const node of nodes) {
      if (node.status === 'running') running += 1;
      if (node.needsOperator) nodeDecisions += 1;
      if (node.status === 'failed' || failedNodeIds.has(node.id)) failed += 1;
      seenCostAttemptIds.add(node.attemptId);
    }

    const summaryAttemptIds = [...seenCostAttemptIds].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    let costSum = 0;
    let costComp = 0;
    let attemptsWithCost = 0;
    for (const aid of summaryAttemptIds) {
      const c = resolvedCostByAttemptId.has(aid)
        ? resolvedCostByAttemptId.get(aid)
        : (nodes.find((n) => n.attemptId === aid)?.cost ?? null);
      if (c != null) {
        attemptsWithCost += 1;
        const t = costSum + c;
        costComp += Math.abs(costSum) >= Math.abs(c) ? (costSum - t) + c : (c - t) + costSum;
        costSum = t;
      }
    }
    const recordedUsd = Math.round((costSum + costComp) * 1e6) / 1e6;

    // Also include any unmatched open gate explicitly tied to this objective, or plan-level awaiting-human.
    let extraOpenDecisions = 0;
    for (const gate of openGates) {
      if (matchedGateRefs.has(gate)) continue;
      if (gate.objectiveId && String(gate.objectiveId) === objective.id) {
        extraOpenDecisions += 1;
      }
    }
    if (normalizeStateToken(objective.state) === 'awaiting-human' && nodeDecisions === 0 && extraOpenDecisions === 0) {
      extraOpenDecisions += 1;
    }

    const attemptsTotal = summaryAttemptIds.length;
    const summary = {
      running,
      openDecisions: nodeDecisions + extraOpenDecisions,
      failed,
      cost: {
        recordedUsd,
        attemptsWithCost,
        attemptsTotal,
        partial: attemptsWithCost < attemptsTotal
      }
    };

    const dedupedWarnings = [...new Set(warnings)];

    return {
      objective,
      orchestrator,
      nodes,
      edges,
      orchestration: buildOrchestration(coordination),
      summary,
      warnings: dedupedWarnings
    };
  }

  const api = {
    STAGES,
    EDGE_KINDS,
    runtreePlansFor,
    buildRunTree
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.RUN_TREE_MODEL = api;
})(typeof window !== 'undefined' ? window : globalThis);
