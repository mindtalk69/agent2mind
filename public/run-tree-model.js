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

  function normalizePlans(rawPlans, coordination) {
    const list = Array.isArray(rawPlans)
      ? rawPlans
      : (rawPlans && Array.isArray(rawPlans.plans) ? rawPlans.plans : []);
    const out = [];
    const seen = new Set();
    for (const p of list) {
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
    const raw = record.costUsd !== undefined ? record.costUsd : record.cost;
    if (typeof raw === 'number') {
      return Number.isFinite(raw) && raw >= 0 ? raw : null;
    }
    if (raw && typeof raw === 'object') {
      const usd = raw.usd !== undefined ? raw.usd : raw.totalUsd;
      if (typeof usd === 'number' && Number.isFinite(usd) && usd >= 0) return usd;
    }
    return null;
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
          hasTask: false,
          hasEvent: false,
          latestAt: null
        };
        byId.set(key, entry);
      }
      return entry;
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
          if (pt && (pt.id || pt.taskId)) {
            entry.taskIds.add(String(pt.id || pt.taskId));
            entry.hasTask = true;
          }
        }
      }
      bump(entry, latestMs([
        plan.updatedAt, plan.lastAt, plan.createdAt,
        plan.authorization && plan.authorization.at,
        plan.execution && plan.execution.startedAt
      ]));
    }

    const handoffs = coordination && Array.isArray(coordination.handoffs) ? coordination.handoffs : [];
    for (const h of handoffs) {
      if (!h || typeof h !== 'object') continue;
      const id = h.objectiveId || (h.objective ? h.id : null);
      if (!id) continue;
      const entry = ensure(id);
      entry.hasEvent = true;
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
      if (ev.taskId) {
        entry.taskIds.add(String(ev.taskId));
        entry.hasTask = true;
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
      if (!target) continue;
      target.hasTask = true;
      if (tid) target.taskIds.add(String(tid));
      if (task.runId) target.runIds.add(String(task.runId));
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
      return { stage, status: 'needs-you', statusLabel: 'Needs you', tone: 'amber', needsOperator: true };
    }
    if (isFailed) {
      return { stage, status: 'failed', statusLabel: 'Failed', tone: 'coral', needsOperator: false };
    }
    if (isCancelled) {
      return { stage, status: 'cancelled', statusLabel: 'Cancelled', tone: 'idle', needsOperator: false };
    }
    if (isAwaitingOrch) {
      return { stage, status: 'orchestrator-deciding', statusLabel: 'Orchestrator deciding', tone: 'orchestrator', needsOperator: false };
    }
    if (isAccepted) {
      return { stage, status: 'accepted', statusLabel: 'Accepted', tone: 'mint', needsOperator: false };
    }
    if (isDone) {
      return { stage, status: 'done', statusLabel: 'Done', tone: 'mint', needsOperator: false };
    }
    if (isVerifying) {
      return { stage, status: 'in-review', statusLabel: 'In review', tone: 'cyan', needsOperator: false };
    }
    if (isRunning) {
      return { stage, status: 'running', statusLabel: 'Running', tone: 'cyan', needsOperator: false };
    }
    if (isQueued) {
      return { stage, status: 'queued', statusLabel: 'Queued', tone: 'violet', needsOperator: false };
    }
    if (isBlocked) {
      return { stage, status: 'blocked', statusLabel: 'Blocked', tone: 'violet', needsOperator: false };
    }
    return { stage, status: 'queued', statusLabel: 'Queued', tone: 'violet', needsOperator: false };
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
    if (typeof rawReviewOf === 'string') return rawReviewOf.trim() || null;
    if (typeof rawReviewOf === 'object') {
      if (rawReviewOf.attemptId) return String(rawReviewOf.attemptId);
      if (rawReviewOf.taskId) return String(rawReviewOf.taskId);
    }
    return null;
  }

  function collectAttemptsForTask(task, planTask, warnings) {
    const taskId = String(task.id || task.taskId);
    const merged = [];
    const seenIds = new Set();

    const rawHistory = Array.isArray(task.attempts) ? task.attempts : [];
    for (let i = 0; i < rawHistory.length; i++) {
      const a = rawHistory[i];
      if (!a || typeof a !== 'object') continue;
      const n = Math.max(1, Number(a.n != null ? a.n : a.attempt) || (i + 1));
      const aid = String(a.id || a.attemptId || `${taskId}#${n}`);
      if (seenIds.has(aid)) continue;
      seenIds.add(aid);
      merged.push({
        attempt: n,
        attemptId: aid,
        agent: a.agent != null ? String(a.agent) : (task.agent != null ? String(task.agent) : null),
        model: a.model != null ? String(a.model) : null,
        title: a.title || a.label || null,
        lifecycle: a.lifecycle || null,
        rawState: a.state || null,
        planState: null,
        accepted: a.accepted === true,
        reviewState: a.review && a.review.state ? a.review.state : null,
        startedAt: a.startedAt || null,
        endedAt: a.endedAt || null,
        cost: extractCost(a),
        isCurrent: false
      });
    }

    const currentN = Math.max(1, Number(task.attempt != null ? task.attempt : (planTask && planTask.attempt)) || 1);
    const currentAid = String(task.attemptId || `${taskId}#${currentN}`);
    if (!seenIds.has(currentAid)) {
      seenIds.add(currentAid);
      merged.push({
        attempt: currentN,
        attemptId: currentAid,
        agent: task.agent != null ? String(task.agent) : (planTask && planTask.agent ? String(planTask.agent) : null),
        model: task.model != null ? String(task.model) : null,
        title: task.label || task.title || task.objective || (planTask && (planTask.objective || planTask.title)) || null,
        lifecycle: task.lifecycle || null,
        rawState: task.state || (planTask && planTask.state) || null,
        planState: planTask && planTask.state ? String(planTask.state) : null,
        accepted: task.accepted === true || (planTask && planTask.state === 'accepted'),
        reviewState: task.review && task.review.state ? task.review.state : null,
        startedAt: task.startedAt || null,
        endedAt: task.endedAt || null,
        cost: extractCost(task),
        isCurrent: true
      });
    } else {
      // If current attempt was already in attempts[], mark the matching entry as current and enrich missing fields.
      const existing = merged.find((m) => m.attemptId === currentAid);
      if (existing) {
        existing.isCurrent = true;
        existing.planState = planTask && planTask.state ? String(planTask.state) : null;
        if (!existing.model && task.model) existing.model = String(task.model);
        if (!existing.title && (task.label || task.title || task.objective)) existing.title = task.label || task.title || task.objective;
        if (task.accepted === true) existing.accepted = true;
        if (existing.cost == null) existing.cost = extractCost(task);
      }
    }

    merged.sort((a, b) => a.attempt - b.attempt || a.attemptId.localeCompare(b.attemptId));

    const minN = merged.length ? merged[0].attempt : 1;
    const maxN = merged.length ? Math.max(currentN, merged[merged.length - 1].attempt) : 1;
    const capped = task.attemptsTruncated === true || task.attemptsCapped === true || minN > 1 || merged.length < maxN;
    if (capped) {
      warnings.push(`Task ${taskId}: attempt history is capped (${merged.length} of ${maxN} attempts recorded; earliest is #${minN})`);
    }

    return merged;
  }

  function buildRunTree(input, opts = {}) {
    const warnings = [];
    const options = opts && typeof opts === 'object' ? opts : {};
    const nowMs = options.now === undefined ? Date.now() : toMs(options.now);

    if (!input || typeof input !== 'object') {
      warnings.push('No input provided; returning an empty RunTree');
      return {
        objective: null,
        orchestrator: null,
        nodes: [],
        edges: [],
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

    const liveTasksById = new Map();
    const liveTaskOrder = [];
    for (const t of tasks) {
      const tid = t && (t.id || t.taskId);
      if (!tid) continue;
      const id = String(tid);
      const belongs = (t.objectiveId && String(t.objectiveId) === selected.id)
        || (t.planId && selected.planIds.has(String(t.planId)))
        || selected.taskIds.has(id)
        || (t.planTaskId && selected.taskIds.has(String(t.planTaskId)))
        || (t.runId && selected.runIds.has(String(t.runId)));
      if (!belongs) continue;
      liveTasksById.set(id, t);
      liveTaskOrder.push(id);
    }

    const orderedTaskIds = [];
    const seenTaskIds = new Set();
    for (const id of [...planTaskOrder, ...liveTaskOrder]) {
      if (seenTaskIds.has(id)) continue;
      seenTaskIds.add(id);
      orderedTaskIds.push(id);
    }

    // Index open gates by attemptId and taskId.
    const openGates = gates.filter(isGateOpen);
    const gatesByAttemptId = new Map();
    const gatesByTaskId = new Map();
    const matchedGateRefs = new Set();

    for (const gate of openGates) {
      if (gate.attemptId) {
        const aid = String(gate.attemptId);
        if (!gatesByAttemptId.has(aid)) gatesByAttemptId.set(aid, []);
        gatesByAttemptId.get(aid).push(gate);
      }
      const gtid = gateTaskId(gate);
      if (gtid) {
        if (!gatesByTaskId.has(gtid)) gatesByTaskId.set(gtid, []);
        gatesByTaskId.get(gtid).push(gate);
      }
    }

    // Build attempt nodes.
    const nodes = [];
    const nodeById = new Map();
    const attemptsByTaskId = new Map();
    const taskMetaById = new Map();
    const usedNodeIds = new Set();

    for (const taskId of orderedTaskIds) {
      const liveTask = liveTasksById.get(taskId) || null;
      const planTask = planTasksById.get(taskId) || null;
      const sourceTask = liveTask || {
        id: taskId,
        agent: planTask.agent || null,
        model: planTask.model || null,
        label: planTask.objective || planTask.title || taskId,
        state: planTask.state || 'queued',
        attempt: planTask.attempt || 1,
        dependsOn: planTask.dependsOn || [],
        reviewOf: planTask.reviewOf || null
      };

      const dependsOnRaw = Array.isArray(sourceTask.dependsOn) && sourceTask.dependsOn.length
        ? sourceTask.dependsOn
        : (planTask && Array.isArray(planTask.dependsOn) ? planTask.dependsOn : []);
      const dependsOn = [...new Set(dependsOnRaw.map(String).filter(Boolean))];
      const rawReviewOf = sourceTask.reviewOf || (planTask && planTask.reviewOf) || null;

      taskMetaById.set(taskId, { dependsOn, rawReviewOf });

      const rawAttempts = collectAttemptsForTask(sourceTask, planTask, warnings);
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

        const title = oneLine(att.title || sourceTask.label || sourceTask.title || sourceTask.objective || (planTask && planTask.objective) || taskId) || taskId;
        const startedAt = toIso(att.startedAt);
        const endedAt = toIso(att.endedAt);
        const elapsedMs = computeElapsedMs(startedAt, endedAt, presentation.status, nowMs);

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
          cost: att.cost,
          parentId: null,
          retryOf: null,
          reviewOf: null
        };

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

    // 2. Parent edges from recorded `dependsOn` + Review edges from recorded `reviewOf`.
    for (const taskId of orderedTaskIds) {
      const taskNodes = attemptsByTaskId.get(taskId) || [];
      if (!taskNodes.length) continue;
      const firstNode = taskNodes[0];
      const meta = taskMetaById.get(taskId);

      // Resolve recorded reviewOf target first so we know whether this is a review task.
      let reviewTargetNode = null;
      if (meta.rawReviewOf) {
        const targetRef = resolveReviewTargetId(meta.rawReviewOf);
        if (targetRef) {
          if (nodeById.has(targetRef)) {
            reviewTargetNode = nodeById.get(targetRef);
          } else if (attemptsByTaskId.has(targetRef)) {
            const list = attemptsByTaskId.get(targetRef);
            reviewTargetNode = list[list.length - 1] || null;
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
        const depNodes = attemptsByTaskId.get(depTaskId);
        if (depNodes && depNodes.length) {
          resolvedParents.push(depNodes[depNodes.length - 1]);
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

    // Summary over ALL attempts of the objective.
    let running = 0;
    let nodeDecisions = 0;
    let failed = 0;
    let recordedUsd = 0;
    let attemptsWithCost = 0;
    const costAttemptIds = new Set();

    for (const node of nodes) {
      if (node.status === 'running') running += 1;
      if (node.needsOperator) nodeDecisions += 1;
      if (node.status === 'failed') failed += 1;
      if (!costAttemptIds.has(node.attemptId)) {
        costAttemptIds.add(node.attemptId);
        if (node.cost != null) {
          attemptsWithCost += 1;
          recordedUsd += node.cost;
        }
      }
    }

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

    const attemptsTotal = costAttemptIds.size;
    const summary = {
      running,
      openDecisions: nodeDecisions + extraOpenDecisions,
      failed,
      cost: {
        recordedUsd: Math.round(recordedUsd * 1e6) / 1e6,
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
      summary,
      warnings: dedupedWarnings
    };
  }

  const api = {
    STAGES,
    EDGE_KINDS,
    buildRunTree
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.RUN_TREE_MODEL = api;
})(typeof window !== 'undefined' ? window : globalThis);
