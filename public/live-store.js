/*
 * Shared live state for the dashboard.
 *
 * One store per live transport, one task record per stable task id. Every
 * view (panels, task lists, counters, inspector, review gate, timeline and
 * animations) reads this object; no view is allowed to invent a status from
 * a different source. Simulation never enters this store — public/exec-model.js
 * owns the scripted simulation, and its events carry source "simulation".
 *
 * Ordering contract: the server numbers every authoritative update with a
 * monotonic `seq` (and a `revision` that only grows when state changes). A
 * duplicate or older `seq` is ignored; a gap asks for a fresh snapshot instead
 * of guessing. A snapshot replaces state and never produces per-task
 * animations, so a reconnect does not replay a decorative backlog.
 *
 * Animations are observers: `effects` are hints emitted after state has been
 * applied. Nothing in this file waits for an animation, and no animation
 * callback can complete a task.
 */
(function (root) {
  'use strict';

  const SCHEMA_VERSION = 1;
  const LIFECYCLE = {
    queued: { label: 'Queued', tone: 'violet', panel: 'queued', active: true, glyph: 'queued' },
    verifying_assignment: { label: 'Verifying assignment', tone: 'violet', panel: 'queued', active: true, glyph: 'queued' },
    dispatching: { label: 'Dispatching', tone: 'violet', panel: 'assigned', active: true, glyph: 'queued' },
    running: { label: 'Running', tone: 'cyan', panel: 'running', active: true, glyph: 'running' },
    waiting: { label: 'Waiting', tone: 'amber', panel: 'waiting', active: true, glyph: 'waiting' },
    blocked: { label: 'Blocked', tone: 'amber', panel: 'waiting', active: true, glyph: 'waiting' },
    verifying: { label: 'Verifying results', tone: 'cyan', panel: 'waiting', active: true, glyph: 'waiting' },
    awaiting_review: { label: 'Awaiting review', tone: 'amber', panel: 'waiting', active: true, glyph: 'waiting' },
    awaiting_orchestrator: { label: 'Awaiting Orchestrator decision', tone: 'amber', panel: 'waiting', active: true, glyph: 'waiting' },
    awaiting_human: { label: 'Awaiting human decision', tone: 'amber', panel: 'waiting', active: true, glyph: 'waiting' },
    cancelling: { label: 'Cancelling', tone: 'amber', panel: 'cancelling', active: true, glyph: 'waiting' },
    completed: { label: 'Completed', tone: 'mint', panel: 'completed', active: false, glyph: 'completed' },
    failed: { label: 'Failed', tone: 'coral', panel: 'failed', active: false, glyph: 'failed' },
    cancelled: { label: 'Cancelled', tone: 'idle', panel: 'cancelled', active: false, glyph: 'idle' },
    unknown: { label: 'Unknown', tone: 'idle', panel: 'unknown', active: false, glyph: 'idle' }
  };
  const TERMINAL = new Set(['completed', 'failed', 'cancelled']);
  const ACTIVE = new Set(Object.keys(LIFECYCLE).filter((key) => LIFECYCLE[key].active));
  const EVENT_CAP = 400;
  const OUTPUT_CAP = 48000;
  const ATTEMPT_CAP = 20;
  const MISSED_CAP = 50;
  const ARCHIVE_CAP = 200;
  const SEEN_CAP = 1200;
  const COORDINATION_TYPES = new Set([
    'objective.submitted', 'objective.proposed', 'objective.proposal.decided', 'objective.cancel.requested',
    'hermes.acknowledged', 'assessment.local.checked', 'evidence.requested', 'evidence.received',
    'evidence.unavailable', 'assessment.blocked', 'jev.check.requested', 'jev.check.completed',
    'jev.check.failed', 'assignment.verified', 'assignment.authorized', 'assignment.rejected',
    'dispatch.requested', 'dispatch.acknowledged', 'dispatch.failed', 'handoff.received',
    'worker.done', 'result.reported', 'orchestrator.decision',
    'plan.preparation', 'plan.drafted', 'plan.submitted', 'plan.validated', 'plan.decision.reviewed',
    'plan.authorized', 'plan.amended', 'plan.task.dispatched', 'plan.task.verifying',
    'plan.task.accepted', 'plan.task.failed', 'plan.accepted', 'plan.cancelled',
    'notification', 'supervision.report'
  ]);
  const DEFAULT_STALE_AFTER = 15000;

  const nowIso = () => new Date().toISOString();
  const num = (value) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  };
  const str = (value) => (value == null ? '' : String(value));

  function createStore(source) {
    const live = source !== 'simulation';
    return {
      source: live ? 'live' : 'simulation',
      schemaVersion: SCHEMA_VERSION,
      bootId: null,
      revision: 0,
      seq: 0,
      tasks: {},
      order: [],
      coordination: null,
      coordinationSeen: {},
      archived: {},
      // EM-compatible assignment map: agent id -> most recent task id.
      agents: {},
      agentRecords: {},
      gates: [],
      events: [],
      seen: {},
      stale: !!live,
      staleSince: null,
      lastSyncAt: null,
      lastHeartbeatAt: null,
      connection: {
        state: live ? 'connecting' : 'simulated',
        at: null,
        since: null,
        detail: live ? 'waiting for the first snapshot' : 'scripted simulation'
      },
      gap: null,
      needsResync: false,
      missed: null,
      lateAttempts: 0,
      staleEvents: 0,
      effects: [],
      version: 0,
      meta: { counts: null, review: null, scope: null, context: null, sourceKind: null, mode: live ? 'live' : 'simulation' }
    };
  }

  function isLive(store) {
    return !!store && store.source === 'live';
  }

  function stage(task) {
    return (task && LIFECYCLE[task.lifecycle]) || LIFECYCLE.unknown;
  }

  function stageLabel(task) {
    if (!task) return 'Unknown';
    return task.stageLabel || stage(task).label;
  }

  function stageTone(task) {
    if (!task) return 'idle';
    return task.stageTone || stage(task).tone;
  }

  function isTerminal(task) {
    return !!task && (TERMINAL.has(task.lifecycle) || !!task.terminal);
  }

  function isActive(task) {
    return !!task && !isTerminal(task) && LIFECYCLE[task.lifecycle] ? LIFECYCLE[task.lifecycle].active : false;
  }

  function remember(store) {
    store.version += 1;
  }

  function addEvent(store, event) {
    if (!event || !event.id) return;
    if (store.seen[event.id]) return;
    store.seen[event.id] = 1;
    store.events.push(event);
    if (store.events.length > EVENT_CAP) store.events.splice(0, store.events.length - EVENT_CAP);
    const keys = Object.keys(store.seen);
    if (keys.length > SEEN_CAP) for (const key of keys.slice(0, keys.length - SEEN_CAP)) delete store.seen[key];
  }

  function connectionEvent(store, state, detail, at) {
    addEvent(store, {
      id: `connection:${state}:${at || nowIso()}`,
      type: 'connection',
      at: at || nowIso(),
      title: state === 'connected' ? 'Connection restored' : state === 'reconnecting' ? 'Reconnecting' : 'Connection lost',
      detail: detail || '',
      tone: state === 'connected' ? 'mint' : state === 'reconnecting' ? 'amber' : 'coral',
      state
    });
  }

  function mergeTask(existing, incoming) {
    const next = { ...incoming };
    if (!existing) return next;
    if (existing.attemptId && next.attemptId && existing.attemptId !== next.attemptId) {
      // A replacement attempt starts clean; the previous attempt remains in
      // `attempts`. Never carry a late output tail into the new attempt.
      next.output = '';
      next.outputBytes = 0;
      next.truncated = false;
      next.tool = null;
      return next;
    }
    if (existing.output) next.output = existing.output;
    if (existing.outputBytes) next.outputBytes = existing.outputBytes;
    if (existing.truncated) next.truncated = existing.truncated;
    if (existing.tool && !next.tool && next.lifecycle === 'running') next.tool = existing.tool;
    if (existing.category && next.category == null) {
      next.category = existing.category;
      if (existing.taskType && next.taskType == null) next.taskType = existing.taskType;
      if (existing.categorySource && next.categorySource == null) next.categorySource = existing.categorySource;
    }
    if (Array.isArray(existing.attempts) && existing.attempts.length) {
      const seen = new Set((next.attempts || []).map((a) => a && a.id));
      next.attempts = [...existing.attempts.filter((a) => a && !seen.has(a.id)), ...(next.attempts || [])].slice(-ATTEMPT_CAP);
    }
    if (Array.isArray(next.attempts)) next.attempts = next.attempts.slice(-ATTEMPT_CAP);
    return next;
  }

  function rebuildAssignmentMap(store) {
    const agents = {};
    for (const id of store.order) {
      const task = store.tasks[id];
      if (!task || !task.agent) continue;
      agents[task.agent] = task.id;
    }
    store.agents = agents;
  }

  function rebuildAgentRecords(store, supplied) {
    const records = {};
    if (Array.isArray(supplied)) {
      for (const agent of supplied) if (agent && agent.id) records[agent.id] = { ...agent };
    }
    for (const id of store.order) {
      const task = store.tasks[id];
      if (!task || !task.agent || records[task.agent]) continue;
      records[task.agent] = { id: task.agent, availability: 'unknown', availabilitySource: 'execution records only' };
    }
    store.agentRecords = records;
  }

  function applySnapshot(store, snapshot, opts = {}) {
    if (!isLive(store)) return { applied: false, reason: 'store is not live', effects: [] };
    if (!snapshot || snapshot.source === 'simulation') return { applied: false, reason: 'not a live snapshot', effects: [] };
    const hadState = !!store.bootId;
    const restart = hadState && snapshot.bootId && store.bootId && snapshot.bootId !== store.bootId;
    const initial = !hadState && !opts.reconnected;
    if (hadState) {
      const incomingIds = new Set((snapshot.tasks || []).map((task) => task && task.id).filter(Boolean));
      for (const id of Object.keys(store.tasks)) {
        if (incomingIds.has(id)) continue;
        const task = store.tasks[id];
        if (task) store.archived[id] = { ...task, archivedAt: nowIso(), archiveReason: restart ? 'server restart' : 'no longer reported by the source' };
      }
      const ids = Object.keys(store.archived);
      for (const id of ids.slice(0, Math.max(0, ids.length - ARCHIVE_CAP))) delete store.archived[id];
    }
    const previousTasks = store.tasks;
    const tasks = {};
    const order = [];
    for (const incoming of snapshot.tasks || []) {
      if (!incoming || !incoming.id) continue;
      const prev = previousTasks[incoming.id];
      const sameAttempt = prev && (!prev.attemptId || !incoming.attemptId || prev.attemptId === incoming.attemptId);
      tasks[incoming.id] = mergeTask(sameAttempt ? prev : null, incoming);
      order.push(incoming.id);
    }
    store.tasks = tasks;
    store.order = order;
    store.bootId = snapshot.bootId || store.bootId;
    store.revision = num(snapshot.revision) || 0;
    store.seq = num(snapshot.seq) || 0;
    store.gates = Array.isArray(snapshot.gates) ? snapshot.gates : [];
    store.coordination = snapshot.coordination || null;
    store.coordinationSeen = {};
    for (const event of ((snapshot.coordination && snapshot.coordination.recent) || [])) if (event && event.id) store.coordinationSeen[event.id] = 1;
    const announced = snapshot.connection && snapshot.connection.state && snapshot.connection.state !== 'connected'
      ? snapshot.connection.state
      : 'connected';
    store.connection = {
      state: announced,
      at: snapshot.generatedAt || nowIso(),
      since: snapshot.generatedAt || nowIso(),
      detail: announced === 'connected'
        ? (snapshot.reason === 'reconnected' ? 'state reconciled from a fresh snapshot' : 'authoritative snapshot')
        : (snapshot.connection.detail || 'the source is unavailable')
    };
    store.lastSyncAt = snapshot.lastSyncAt || snapshot.generatedAt || nowIso();
    store.lastHeartbeatAt = snapshot.generatedAt || nowIso();
    store.stale = announced !== 'connected' || !snapshot.tasks;
    store.staleSince = store.stale ? (snapshot.connection && snapshot.connection.since) || snapshot.generatedAt || nowIso() : null;
    store.gap = null;
    store.needsResync = false;
    store.missed = snapshot.missed || (opts.missed || null);
    store.meta = {
      ...(store.meta || {}),
      counts: snapshot.counts || null,
      review: snapshot.review || null,
      scope: snapshot.scope || null,
      context: snapshot.context || null,
      sourceKind: (snapshot.scope && snapshot.scope.scopeKind) || snapshot.sourceKind || null,
      run: snapshot.run || null
    };
    rebuildAssignmentMap(store);
    rebuildAgentRecords(store, snapshot.agents);
    if (restart || opts.reconnected || (hadState && snapshot.reason === 'reconnected')) {
      const missed = store.missed && store.missed.updates ? ` · ${store.missed.updates} update(s) not replayed` : '';
      addEvent(store, {
        id: `sync:${store.bootId}:${store.seq}`,
        type: 'state.sync',
        at: nowIso(),
        title: restart ? 'State restored after a backend restart' : 'State restored after reconnect',
        detail: `${order.length} task${order.length === 1 ? '' : 's'} from the authoritative snapshot${missed}`,
        tone: resetTone(restart, store.missed),
        source: 'live'
      });
    }
    remember(store);
    // Snapshot = history, not news. No per-task animation effects.
    return { applied: true, initial, restart, reconnected: !!(opts.reconnected || snapshot.reason === 'reconnected'), effects: [] };
  }

  function resetTone(restart, missed) {
    if (restart) return 'mint';
    if (missed && missed.updates) return 'amber';
    return 'mint';
  }

  function lifecycleEventType(lifecycle) {
    switch (lifecycle) {
      case 'dispatching': return 'task.assigned';
      case 'verifying_assignment': return 'task.verifying-assignment';
      case 'running': return 'agent.started';
      case 'waiting': return 'task.waiting';
      case 'blocked': return 'task.waiting';
      case 'verifying': return 'task.verifying';
      case 'awaiting_review': return 'task.awaiting-review';
      case 'awaiting_orchestrator': return 'task.awaiting-orchestrator';
      case 'awaiting_human': return 'task.awaiting-human';
      case 'cancelling': return 'cancel.requested';
      case 'completed': return 'task.completed';
      case 'failed': return 'task.failed';
      case 'cancelled': return 'cancel.confirmed';
      default: return 'task.state';
    }
  }

  function effectsFor(oldTask, nextTask) {
    if (!nextTask) return [];
    const effects = [];
    const before = oldTask ? oldTask.lifecycle : null;
    const after = nextTask.lifecycle;
    if (after === before) {
      if (after === 'verifying' && oldTask && oldTask.verification !== nextTask.verification) {
        effects.push({ kind: 'verify', agent: nextTask.agent, taskId: nextTask.id, verification: nextTask.verification });
      }
      return effects;
    }
    if (after === 'running') {
      // Only a confirmed running task may start a working indicator or send a
      // dispatch packet. A mere dispatch request (dispatching) does neither.
      effects.push({ kind: 'assign', agent: nextTask.agent, taskId: nextTask.id, label: nextTask.label });
    } else if (before === 'running' && after === 'waiting' && nextTask.sourceKind === 'session') {
      // An interactive session back at its prompt: its turn returned.
      effects.push({ kind: 'return', agent: nextTask.agent, taskId: nextTask.id, label: nextTask.label });
    } else if (after === 'completed') {
      effects.push({ kind: 'return', agent: nextTask.agent, taskId: nextTask.id, label: nextTask.label });
      effects.push({ kind: 'complete', agent: nextTask.agent, taskId: nextTask.id });
    } else if (after === 'failed') {
      effects.push({ kind: 'return', agent: nextTask.agent, taskId: nextTask.id, label: nextTask.label });
      effects.push({ kind: 'fail', agent: nextTask.agent, taskId: nextTask.id });
    } else if (after === 'verifying' || after === 'awaiting_review' || after === 'awaiting_orchestrator' || after === 'awaiting_human') {
      effects.push({ kind: 'gate', agent: nextTask.agent, taskId: nextTask.id, lifecycle: after });
    }
    return effects;
  }

  const COORDINATION_LEGACY = {
    'objective.submitted': 'coordination.objective',
    'hermes.acknowledged': 'orchestrator.dispatch',
    'assessment.local.checked': 'coordination.assessment',
    'evidence.requested': 'coordination.assessment',
    'evidence.received': 'coordination.assessment',
    'evidence.unavailable': 'coordination.assessment',
    'assessment.blocked': 'coordination.assessment',
    'jev.check.requested': 'collab',
    'jev.check.completed': 'collab',
    'jev.check.failed': 'collab',
    'assignment.verified': 'coordination.assignment',
    'assignment.authorized': 'coordination.assignment',
    'assignment.rejected': 'coordination.assignment',
    'dispatch.requested': 'coordination.dispatch',
    'dispatch.acknowledged': 'coordination.dispatch',
    'dispatch.failed': 'coordination.dispatch',
    'handoff.received': 'coordination.handoff',
    'result.reported': 'coordination.result',
    'orchestrator.decision': 'coordination.decision',
    notification: 'notification',
    'supervision.report': 'notification'
  };

  function coordinationEffectsFor(event) {
    if (!event) return [];
    if (event.type === 'hermes.acknowledged') return [{ kind: 'orchestrator-dispatch', to: 'hermes', project: event.project || null, label: event.detail || event.objective || 'objective acknowledged', handoffId: event.handoffId }];
    if (event.type === 'jev.check.requested') return [{ kind: 'collab', from: 'hermes', project: event.project || null, label: event.detail || 'routing check requested', handoffId: event.handoffId }];
    if (event.type === 'jev.check.completed' || event.type === 'jev.check.failed') return [{ kind: 'collab', from: 'jev', project: event.project || null, label: event.detail || 'JEV check returned', handoffId: event.handoffId }];
    if (event.type === 'dispatch.acknowledged' && event.agent) return [{ kind: 'assign', agent: event.agent, taskId: event.taskId || null, project: event.project || null, label: event.detail || event.objective || 'dispatch acknowledged' }];
    if ((event.type === 'worker.done' || event.type === 'result.reported') && event.agent) {
      return [{ kind: 'return', agent: event.agent, taskId: event.taskId || null, project: event.project || null, label: event.detail || event.objective || (event.type === 'worker.done' ? 'worker done' : 'result reported') }];
    }
    return [];
  }

  function applyCoordinationEvent(store, event, opts = {}) {
    if (!event || !event.id || !event.type) return { applied: false, effects: [] };
    if (store.coordinationSeen[event.id]) return { applied: false, reason: 'duplicate', effects: [] };
    store.coordinationSeen[event.id] = 1;
    const effects = opts.initial ? [] : coordinationEffectsFor(event);
    const type = COORDINATION_LEGACY[event.type] || 'coordination.event';
    const task = event.taskId ? store.tasks[event.taskId] : null;
    // A result report does not replace the worker's terminal transition; it is
    // a separate coordination fact shown in the timeline.
    const filtered = effects.filter((effect) => !(effect.kind === 'return' && task && isTerminal(task)));
    addEvent(store, {
      id: `coord:${event.id}`,
      type,
      at: event.at || nowIso(),
      project: event.project || null,
      correlationId: event.correlationId || null,
      handoffId: event.handoffId || null,
      taskId: event.taskId || null,
      agent: event.agent || null,
      from: event.from || null,
      to: event.to || null,
      label: event.detail || event.objective || '',
      detail: event.detail || event.objective || '',
      title: event.type,
      tone: type === 'notification' ? (event.severity === 'high' ? 'coral' : 'amber') : type === 'collab' ? 'violet' : 'cyan',
      coordinationType: event.type,
      severity: event.severity || null,
      requires: event.requires || []
    });
    return { applied: true, effects: filtered };
  }

  function coordinationFor(store, { project = null } = {}) {
    const all = store && store.coordination;
    if (!all) return null;
    if (!project) return all;
    if (!all.projects) return { ...all, recent: (all.recent || []).filter((event) => !event.project || event.project === project) };
    const scoped = all.projects[project];
    if (scoped) return { ...scoped, recent: (all.recent || []).filter((event) => !event.project || event.project === project) };
    return {
      ...all,
      project,
      observed: false,
      handoffs: [],
      notifications: (all.notifications || []).filter((event) => !event.project || event.project === project),
      counts: { handoffs: 0, awaitingAck: 0, checking: 0, awaitingDispatchAck: 0, awaitingDecision: 0, results: 0, notifications: 0, unresolved: 0 },
      hermes: {
        observed: false, state: 'unknown', stateLabel: 'Not observed', tone: 'idle', active: false,
        detail: 'No coordination exchange is recorded for this project; dashboard planning is not Hermes activity.',
        handoffId: null, requires: ['instrumentation']
      },
      jev: {
        observed: false, state: 'unknown', stateLabel: 'Not observed', tone: 'idle', active: false,
        detail: 'No JEV check is recorded for this project.', check: null, requires: ['instrumentation']
      },
      collaboration: { live: false, label: 'Not observed', direction: 'bidirectional' },
      recent: (all.recent || []).filter((event) => event.project === project)
    };
  }

  function applyPatch(store, patch, opts = {}) {
    if (!isLive(store)) return { applied: false, reason: 'store is not live', effects: [] };
    if (!patch || patch.source === 'simulation') return { applied: false, reason: 'not a live patch', effects: [] };
    if (patch.bootId && store.bootId && patch.bootId !== store.bootId) {
      store.needsResync = true;
      store.gap = { reason: 'server restarted', expected: store.seq + 1, got: patch.seq || null };
      return { applied: false, needsResync: true, reason: 'backend restart', effects: [] };
    }
    const seq = num(patch.seq);
    if (seq == null) return { applied: false, reason: 'patch has no sequence', effects: [] };
    if (seq <= store.seq) {
      store.staleEvents += 1;
      return { applied: false, duplicate: true, stale: true, effects: [] };
    }
    if (store.seq && seq !== store.seq + 1) {
      store.needsResync = true;
      store.gap = { expected: store.seq + 1, got: seq, reason: 'sequence gap' };
      return { applied: false, needsResync: true, gap: true, effects: [] };
    }
    const effects = [];
    const changes = [];
    for (const incoming of patch.tasks || []) {
      if (!incoming || !incoming.id) continue;
      const old = store.tasks[incoming.id];
      if (old && old.attemptId && incoming.attemptId && old.attemptId !== incoming.attemptId) {
        const oldN = Number(old.attempt) || 1;
        const newN = Number(incoming.attempt) || 1;
        if (newN < oldN) {
          // A late event from a previous attempt may never overwrite the
          // current attempt. It is counted, not applied.
          store.lateAttempts += 1;
          continue;
        }
      }
      if (old && isTerminal(old) && !isTerminal(incoming) && old.attemptId === incoming.attemptId) {
        store.staleEvents += 1;
        continue;
      }
      const next = mergeTask(old, incoming);
      store.tasks[next.id] = next;
      if (!store.order.includes(next.id)) store.order.push(next.id);
      const nextEffects = effectsFor(old, next);
      effects.push(...nextEffects);
      const transition = !old || old.lifecycle !== next.lifecycle;
      if (transition) {
        addEvent(store, {
          id: `seq:${patch.bootId || store.bootId}:${seq}:${next.id}:${next.lifecycle}`,
          type: lifecycleEventType(next.lifecycle),
          from: old ? old.lifecycle : null,
          to: next.lifecycle,
          taskId: next.id,
          agent: next.agent,
          label: next.label,
          reason: next.reason || '',
          at: patch.at || nowIso(),
          tone: stage(next).tone,
          attempt: next.attempt,
          source: 'live'
        });
      }
      if (next.verification && old && old.verification !== next.verification && next.verification !== 'none') {
        addEvent(store, {
          id: `seq:${patch.bootId || store.bootId}:${seq}:${next.id}:verification:${next.verification}`,
          type: 'verification.updated',
          taskId: next.id,
          agent: next.agent,
          title: `Verification ${next.verification}`,
          detail: next.label,
          at: patch.at || nowIso(),
          tone: next.verification === 'failed' ? 'coral' : next.verification === 'passed' ? 'mint' : 'amber',
          source: 'live'
        });
      }
      changes.push(next);
    }
    for (const id of patch.removed || []) {
      const task = store.tasks[id];
      if (!task) continue;
      store.archived[id] = { ...task, archivedAt: nowIso(), archiveReason: 'no longer reported by the source' };
      delete store.tasks[id];
      store.order = store.order.filter((x) => x !== id);
      addEvent(store, {
        id: `seq:${patch.bootId || store.bootId}:${seq}:${id}:removed`,
        type: 'task.removed',
        taskId: id,
        agent: task.agent,
        label: task.label,
        title: 'Task no longer reported',
        detail: task.reason || '',
        at: patch.at || nowIso(),
        tone: 'idle',
        source: 'live'
      });
    }
    const ids = Object.keys(store.archived);
    for (const id of ids.slice(0, Math.max(0, ids.length - ARCHIVE_CAP))) delete store.archived[id];
    const coordinationEffects = [];
    if (patch.coordination) {
      store.coordination = patch.coordination;
      for (const event of (patch.coordination.recent || [])) {
        const applied = applyCoordinationEvent(store, event);
        coordinationEffects.push(...(applied.effects || []));
      }
    }
    store.seq = seq;
    if (num(patch.revision) != null) store.revision = Number(patch.revision);
    store.lastSyncAt = patch.lastSyncAt || patch.at || nowIso();
    store.lastHeartbeatAt = patch.at || store.lastHeartbeatAt;
    if (patch.connection && patch.connection.state) store.connection = { ...store.connection, ...patch.connection };
    store.stale = false;
    store.staleSince = null;
    store.needsResync = false;
    store.gap = null;
    store.meta = {
      ...(store.meta || {}),
      counts: patch.counts || store.meta.counts,
      review: patch.review || store.meta.review,
      context: patch.context || store.meta.context,
      sourceKind: patch.sourceKind || store.meta.sourceKind
    };
    if (Array.isArray(patch.agents)) rebuildAgentRecords(store, patch.agents);
    rebuildAssignmentMap(store);
    remember(store);
    return { applied: true, effects: [...effects, ...coordinationEffects], changes, coordination: patch.coordination ? store.coordination : undefined, seq };
  }

  function applyConnection(store, message) {
    if (!isLive(store)) return { applied: false, effects: [] };
    const connection = (message && message.connection) || message || {};
    const state = connection.state || 'disconnected';
    if (num(message && message.seq) != null) {
      const seq = Number(message.seq);
      if (seq <= store.seq) return { applied: false, duplicate: true, effects: [] };
      if (store.seq && seq !== store.seq + 1) {
        store.needsResync = true;
        store.gap = { expected: store.seq + 1, got: seq, reason: 'sequence gap' };
        return { applied: false, needsResync: true, effects: [] };
      }
      store.seq = seq;
      if (num(message.revision) != null) store.revision = Number(message.revision);
    }
    const at = (message && message.at) || connection.at || nowIso();
    store.connection = {
      state,
      at,
      since: state === 'connected' ? store.connection.since : (store.connection.state === state ? store.connection.since : at),
      detail: connection.detail || (message && message.detail) || ''
    };
    if (state === 'connected') {
      store.stale = false;
      store.staleSince = null;
      if (message && message.lastSyncAt) store.lastSyncAt = message.lastSyncAt;
    } else {
      store.stale = true;
      if (!store.staleSince) store.staleSince = at;
      // Keep the last known data: the UI labels it stale instead of turning
      // active tasks into idle/completed guesses.
      store.needsResync = true;
    }
    store.meta = { ...(store.meta || {}), counts: (message && message.counts) || store.meta.counts, review: (message && message.review) || store.meta.review };
    if (store.lastConnectionState !== state) {
      store.lastConnectionState = state;
      connectionEvent(store, state, store.connection.detail, at);
    }
    remember(store);
    return { applied: true, effects: [] };
  }

  function touchHeartbeat(store, beat) {
    if (!isLive(store) || !beat) return { applied: false, effects: [] };
    const at = beat.at || nowIso();
    store.lastHeartbeatAt = at;
    if (beat.connection && beat.connection.state === 'connected') {
      store.connection = { ...store.connection, state: 'connected', detail: beat.connection.detail || store.connection.detail, at };
      // A heartbeat confirms connectivity and the revision, not progress. If
      // the revision agrees, the last known state is still current.
      if (num(beat.revision) != null && Number(beat.revision) === store.revision) {
        if (beat.lastSyncAt) store.lastSyncAt = beat.lastSyncAt;
        store.stale = false;
        store.staleSince = null;
        store.needsResync = false;
      } else if (num(beat.revision) != null && Number(beat.revision) > store.revision) {
        store.needsResync = true;
        store.gap = { expected: store.seq + 1, reason: 'heartbeat reports a newer revision', revision: beat.revision };
      }
    } else if (beat.connection && beat.connection.state && beat.connection.state !== store.connection.state) {
      return applyConnection(store, { connection: beat.connection, at, lastSyncAt: beat.lastSyncAt });
    }
    return { applied: false, effects: [] };
  }

  function applyServerMessage(store, message, opts = {}) {
    if (!message) return { applied: false, effects: [] };
    if (message.type === 'snapshot') return applySnapshot(store, message.snapshot || message, opts);
    if (message.type === 'patch') return applyPatch(store, message, opts);
    if (message.type === 'connection') return applyConnection(store, message);
    if (message.type === 'heartbeat') return touchHeartbeat(store, message);
    if (message.kind === 'snapshot') return applySnapshot(store, message.snapshot || message, opts);
    if (message.kind === 'patch') return applyPatch(store, message.patch || message, opts);
    if (message.kind === 'resync') { store.needsResync = true; return { applied: false, needsResync: true, effects: [] }; }
    return { applied: false, effects: [] };
  }

  // Local content events (log output, phases) are not authoritative state, so
  // they do not consume a sequence number. They still feed the same task
  // records the state updates use.
  function applyLocalEvent(store, event) {
    if (!event || !event.type) return { applied: false, effects: [] };
    if (!isLive(store) || (event.source && event.source !== 'live')) return { applied: false, reason: 'source mismatch', effects: [] };
    if (event.id && store.seen[event.id]) return { applied: false, reason: 'duplicate', effects: [] };
    if (event.id) store.seen[event.id] = 1;
    // Coordination has its own identity and may precede any worker task. It is
    // allowed to update the timeline and effects without a task record.
    if (event.coordination === true || COORDINATION_TYPES.has(event.type) || event.correlationId || event.handoffId) {
      return applyCoordinationEvent(store, event, { initial: !!event.initial });
    }
    const task = event.taskId ? store.tasks[event.taskId] : null;
    if (!task) {
      // A local task event may arrive before the authoritative record. Keep it
      // out of state rather than creating a guessed task.
      return { applied: false, reason: 'unknown task', effects: [] };
    }
    const effects = [];
    if (event.type === 'output') {
      const text = str(event.text);
      if (!text) return { applied: false, effects: [] };
      task.outputBytes = (task.outputBytes || 0) + text.length;
      task.output = str(task.output) + text;
      if (task.output.length > OUTPUT_CAP) {
        task.output = task.output.slice(-OUTPUT_CAP);
        task.truncated = true;
      }
      if (event.partial) task.truncated = true;
      effects.push({ kind: 'output', agent: task.agent, taskId: task.id, text });
      remember(store);
      return { applied: true, effects };
    }
    if (event.type === 'tool.started') {
      if (task.lifecycle !== 'running') return { applied: false, reason: 'task is not running', effects: [] };
      task.tool = { label: event.label || 'tool', at: event.at || nowIso() };
      effects.push({ kind: 'tool', agent: task.agent, taskId: task.id, label: task.tool.label, local: event.local === true });
      remember(store);
      return { applied: true, effects };
    }
    if (event.type === 'tool.ended') {
      task.tool = null;
      remember(store);
      return { applied: true, effects: [] };
    }
    if (event.type === 'collab' || event.type === 'orchestrator.dispatch') {
      addEvent(store, { ...event, source: 'live' });
      effects.push(event.type === 'collab'
        ? { kind: 'collab', from: event.from || 'hermes', label: event.label || '' }
        : { kind: 'orchestrator-dispatch', to: event.to || 'hermes', label: event.label || '' });
      remember(store);
      return { applied: true, effects };
    }
    return { applied: false, reason: 'unsupported local event', effects: [] };
  }

  function scopeTasks(store, { project = null, scopeKind = null } = {}) {
    if (!store) return [];
    const list = (store.order || []).map((id) => store.tasks[id]).filter(Boolean);
    const kind = scopeKind || (store.meta && store.meta.sourceKind) || 'project';
    if (kind === 'run' || !project) return list;
    return list.filter((task) => task.project === project);
  }

  function bucket(tasks) {
    const byLifecycle = {};
    const byState = {};
    let active = 0;
    let accepted = 0;
    for (const task of tasks) {
      const lifecycle = LIFECYCLE[task.lifecycle] ? task.lifecycle : 'unknown';
      byLifecycle[lifecycle] = (byLifecycle[lifecycle] || 0) + 1;
      byState[task.state] = (byState[task.state] || 0) + 1;
      if (LIFECYCLE[lifecycle].active) active += 1;
      if (task.accepted) accepted += 1;
    }
    const get = (key) => byLifecycle[key] || 0;
    return {
      total: tasks.length,
      active,
      queued: get('queued') + get('verifying_assignment'),
      queuedOnly: get('queued'),
      verifyingAssignment: get('verifying_assignment'),
      assigned: get('dispatching'),
      dispatching: get('dispatching'),
      running: get('running'),
      waiting: get('waiting') + get('blocked'),
      verifying: get('verifying'),
      awaitingReview: get('awaiting_review'),
      awaitingOrchestrator: get('awaiting_orchestrator'),
      awaitingHuman: get('awaiting_human'),
      cancelling: get('cancelling'),
      completed: get('completed'),
      failed: get('failed'),
      cancelled: get('cancelled'),
      unknown: get('unknown'),
      accepted,
      byLifecycle,
      byState
    };
  }

  function countsFor(store, { project = null, scopeKind = null } = {}) {
    const all = (store.order || []).map((id) => store.tasks[id]).filter(Boolean);
    const kind = scopeKind || (store.meta && store.meta.sourceKind) || 'project';
    const scoped = scopeTasks(store, { project, scopeKind: kind });
    return {
      scopeKind: kind,
      project: project || null,
      fleet: bucket(all),
      scope: bucket(scoped)
    };
  }

  function reviewGate(store, { project = null, scopeKind = null } = {}) {
    const tasks = scopeTasks(store, { project, scopeKind });
    const items = [];
    let awaitingReview = 0;
    let awaitingOrchestrator = 0;
    let awaitingHuman = 0;
    let accepted = 0;
    let unreviewedCompleted = 0;
    for (const task of tasks) {
      if (task.accepted) accepted += 1;
      const review = task.review || {};
      if (task.lifecycle === 'awaiting_review' || review.state === 'unreviewed' || review.state === 'pending') {
        awaitingReview += 1;
        if (task.lifecycle === 'completed') unreviewedCompleted += 1;
        items.push({ taskId: task.id, state: 'awaiting_review', label: task.label, agent: task.agent, at: task.endedAt || task.updatedAt });
      } else if (task.lifecycle === 'awaiting_orchestrator' || review.state === 'awaiting_orchestrator') {
        awaitingOrchestrator += 1;
        items.push({ taskId: task.id, state: 'awaiting_orchestrator', label: task.label, agent: task.agent, at: task.updatedAt });
      } else if (task.lifecycle === 'awaiting_human' || review.state === 'awaiting_human') {
        awaitingHuman += 1;
        items.push({ taskId: task.id, state: 'awaiting_human', label: task.label, agent: task.agent, at: task.updatedAt });
      }
    }
    return { pending: items.length, awaitingReview, awaitingOrchestrator, awaitingHuman, accepted, unreviewedCompleted, items: items.slice(-50), gates: store.gates || [] };
  }

  function agentStates(store) {
    const tasks = (store.order || []).map((id) => store.tasks[id]).filter(Boolean);
    const records = {};
    for (const [id, agent] of Object.entries(store.agentRecords || {})) {
      records[id] = {
        id,
        availability: agent.availability || 'unknown',
        dispatchable: agent.dispatchable !== false,
        availabilitySource: agent.availabilitySource || 'machine scan',
        model: agent.model || null,
        lane: agent.lane || null,
        execution: 'idle',
        executionKnown: store.connection.state === 'connected' && !store.stale,
        connection: store.connection.state,
        activeTaskIds: [],
        runningTaskIds: [],
        waitingTaskIds: [],
        lastResult: null,
        historicalFailure: null,
        health: 'ok'
      };
    }
    const ensure = (id) => {
      if (!records[id]) {
        records[id] = {
          id, availability: 'unknown', dispatchable: null, availabilitySource: 'execution records only',
          model: null, lane: null, execution: 'idle', executionKnown: store.connection.state === 'connected' && !store.stale,
          connection: store.connection.state, activeTaskIds: [], runningTaskIds: [], waitingTaskIds: [],
          lastResult: null, historicalFailure: null, health: 'ok'
        };
      }
      return records[id];
    };
    for (const task of tasks) {
      if (!task.agent) continue;
      const record = ensure(task.agent);
      if (isActive(task)) {
        record.activeTaskIds.push(task.id);
        if (task.lifecycle === 'running') record.runningTaskIds.push(task.id);
        else record.waitingTaskIds.push(task.id);
      }
      const at = Date.parse(task.endedAt || task.updatedAt || task.assignedAt || '') || 0;
      if (isTerminal(task) && (!record.lastResult || at >= (Date.parse(record.lastResult.at || '') || 0))) {
        record.lastResult = { taskId: task.id, lifecycle: task.lifecycle, state: task.state, at: task.endedAt || task.updatedAt || null, reason: task.reason || '' };
      }
      if (task.lifecycle === 'failed' || task.lifecycle === 'cancelled') {
        if (!record.historicalFailure || at >= (Date.parse(record.historicalFailure.at || '') || 0)) {
          record.historicalFailure = { taskId: task.id, at: task.endedAt || task.updatedAt || null, lifecycle: task.lifecycle, reason: task.reason || '' };
        }
      }
    }
    for (const record of Object.values(records)) {
      if (record.runningTaskIds.length) record.lastKnownExecution = 'running';
      else if (record.waitingTaskIds.length) record.lastKnownExecution = 'waiting';
      else if (record.activeTaskIds.length) record.lastKnownExecution = 'queued';
      else record.lastKnownExecution = 'idle';
      const connected = store.connection.state === 'connected' && !store.stale;
      record.execution = connected ? record.lastKnownExecution : 'unknown';
      record.executionKnown = connected;
      record.health = record.availability === 'ready' ? 'ok' : 'attention';
    }
    return records;
  }

  function freshness(store, now = Date.now(), opts = {}) {
    const staleAfter = num(opts.staleAfter) || DEFAULT_STALE_AFTER;
    if (!store) return { state: 'disconnected', label: 'Disconnected', stale: true, lastSyncAt: null, ageMs: null, reason: 'no state store' };
    if (store.source === 'simulation') return { state: 'simulated', label: 'Simulator', simulated: true, stale: false, lastSyncAt: null, ageMs: null, reason: 'scripted; no live source' };
    const last = Date.parse(store.lastSyncAt || '') || null;
    const ageMs = last == null ? null : Math.max(0, now - last);
    if (store.connection.state === 'disconnected' || store.connection.state === 'unavailable') {
      return {
        state: 'disconnected',
        label: 'Disconnected',
        stale: true,
        lastSyncAt: store.lastSyncAt,
        ageMs,
        since: store.staleSince,
        reason: store.connection.detail || 'the source is not reachable'
      };
    }
    if (store.connection.state === 'reconnecting' || store.connection.state === 'connecting') {
      return {
        state: 'reconnecting',
        label: store.connection.state === 'connecting' ? 'Connecting…' : 'Reconnecting…',
        stale: true,
        lastSyncAt: store.lastSyncAt,
        ageMs,
        since: store.staleSince,
        reason: store.connection.detail || 'waiting for the next authoritative update'
      };
    }
    if (store.needsResync || store.gap) {
      return { state: 'reconnecting', label: 'Resyncing…', stale: true, lastSyncAt: store.lastSyncAt, ageMs, reason: (store.gap && (store.gap.reason || 'sequence gap')) || 'state must be reconciled' };
    }
    if (last == null || (ageMs != null && ageMs > staleAfter)) {
      return {
        state: 'stale',
        label: 'Stale',
        stale: true,
        lastSyncAt: store.lastSyncAt,
        ageMs,
        since: store.lastSyncAt,
        reason: `no authoritative update for ${Math.round((ageMs || 0) / 1000)}s`
      };
    }
    return { state: 'connected', label: 'Connected', stale: false, lastSyncAt: store.lastSyncAt, ageMs, reason: 'authoritative state is current' };
  }

  function lastSyncLabel(store, now = Date.now()) {
    const at = store && store.lastSyncAt;
    if (!at) return 'never';
    const date = new Date(at);
    if (Number.isNaN(date.getTime())) return String(at);
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    const ss = String(date.getSeconds()).padStart(2, '0');
    const age = Math.max(0, now - date.getTime());
    if (age < 60000) return `${hh}:${mm}:${ss}`;
    const min = Math.floor(age / 60000);
    return `${hh}:${mm}:${ss} (${min}m ago)`;
  }

  function orchestratorSummary(store, opts = {}) {
    const counts = countsFor(store, opts);
    const review = reviewGate(store, opts);
    const tasks = scopeTasks(store, opts);
    const active = tasks.filter(isActive);
    const current = active.slice().sort((a, b) => {
      const ra = LIFECYCLE[a.lifecycle] ? LIFECYCLE[a.lifecycle].rank : 0;
      const rb = LIFECYCLE[b.lifecycle] ? LIFECYCLE[b.lifecycle].rank : 0;
      return rb - ra;
    })[0] || null;
    return {
      scope: counts.scope,
      fleet: counts.fleet,
      total: counts.scope.total,
      active: counts.scope.active,
      current,
      review,
      freshness: freshness(store)
    };
  }

  // Compatible with EXEC_MODEL.agentRunSummary: the same task records, one
  // active run first, terminal history only as a labelled fallback.
  function agentSummary(store, agentId, project) {
    if (!store || !agentId) return { tasks: [], active: [], latest: null, primary: null, counts: { active: 0, waiting: 0 } };
    const tasks = (store.order || []).map((id) => store.tasks[id])
      .filter((task) => task && task.agent === agentId && (!project || task.project === project));
    const active = tasks.filter(isActive);
    const rank = { running: 0, waiting: 1, blocked: 1, verifying: 1, awaiting_review: 1, awaiting_orchestrator: 1, awaiting_human: 1, dispatching: 2, verifying_assignment: 2, queued: 2, failed: 3, completed: 4, cancelled: 5 };
    const primary = (active.length ? active : tasks).slice().sort((a, b) => (rank[a.lifecycle] == null ? 6 : rank[a.lifecycle]) - (rank[b.lifecycle] == null ? 6 : rank[b.lifecycle]) || store.order.indexOf(b.id) - store.order.indexOf(a.id))[0] || null;
    const counts = { active: 0, waiting: 0 };
    for (const task of active) {
      if (task.lifecycle === 'waiting' || task.lifecycle === 'blocked' || task.lifecycle === 'verifying' || task.lifecycle.startsWith('awaiting') || task.lifecycle === 'cancelling') counts.waiting += 1;
      else counts.active += 1;
    }
    return { tasks, active, latest: tasks[tasks.length - 1] || null, primary, counts };
  }

  function notifications(store, { project = null, scopeKind = null, limit = 20 } = {}) {
    const tasks = new Set(scopeTasks(store, { project, scopeKind }).map((task) => task.id));
    const rows = [];
    for (let i = (store.events || []).length - 1; i >= 0 && rows.length < limit; i -= 1) {
      const event = store.events[i];
      if (!event) continue;
      if (event.taskId && !tasks.has(event.taskId)) continue;
      if (['output', 'tool.started', 'tool.ended'].includes(event.type)) continue;
      rows.push(event);
    }
    return rows;
  }

  function animatable(effects) {
    return (effects || []).filter((effect) => effect && effect.kind !== 'output');
  }

  const api = {
    SCHEMA_VERSION, LIFECYCLE, TERMINAL, ACTIVE, EVENT_CAP, OUTPUT_CAP, DEFAULT_STALE_AFTER, COORDINATION_TYPES,
    createStore, stage, stageLabel, stageTone, isTerminal, isActive,
    applySnapshot, applyPatch, applyConnection, touchHeartbeat, applyServerMessage, applyLocalEvent, applyCoordinationEvent, coordinationFor,
    countsFor, reviewGate, agentStates, agentSummary, orchestratorSummary, scopeTasks,
    freshness, lastSyncLabel, notifications, animatable
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.LIVE_STATE = api;
})(typeof window !== 'undefined' ? window : globalThis);
