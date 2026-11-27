/*
 * Architecture command center view-model.
 *
 * Pure derivations only: this file turns the dashboard's real scan, health,
 * strategy, capabilities and project-activity data into the state a panel may
 * display. It deliberately has no fake progress, task names or timers. Browser
 * code attaches it to `window.ARCH_MODEL`; `node:test` imports it directly.
 */
(function (root) {
  'use strict';

  const STAGE_STEPS = [
    { key: 'observe', label: 'Observe' },
    { key: 'plan', label: 'Orchestrate' },
    { key: 'execute', label: 'Execute' },
    { key: 'gate', label: 'Gate' }
  ];

  const STATE_LABELS = {
    idle: 'Idle',
    queued: 'Queued',
    running: 'Running',
    waiting: 'Waiting',
    completed: 'Completed',
    failed: 'Failed'
  };

  const STATE_TONES = {
    idle: 'idle',
    queued: 'violet',
    running: 'cyan',
    waiting: 'amber',
    completed: 'mint',
    failed: 'coral'
  };

  const short = (value, n = 160) => {
    const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
    return text.length > n ? text.slice(0, n - 1) + '…' : text;
  };
  const finite = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

  // Result strings come from ROUTING-LOG rows, which use merged / fixed /
  // dropped / escalated and similar words. Keep the classification visible
  // without turning every historical row into a current execution state.
  function resultTone(result) {
    const text = String(result == null ? '' : result).toLowerCase();
    if (!text) return 'idle';
    if (/(fail|error|blocked|reject)/.test(text)) return 'coral';
    if (/(escalat|sent back|waiting|hold)/.test(text)) return 'amber';
    if (/(merged|fixed|done|accept|ok|deployed)/.test(text)) return 'mint';
    return 'idle';
  }

  function deriveStage(planState, recordedPlan) {
    const state = planState || null;
    const recorded = recordedPlan && recordedPlan.observed ? recordedPlan : null;
    if (recorded && !(state && (state.loading || state.applying || state.deploying))) {
      const labels = {
        clarifying: 'Clarifying objective',
        planning: 'Preparing plan',
        draft: 'Plan saved — not submitted',
        validating: 'Validating plan',
        'decision-review': 'Decision review',
        ready: 'Ready for execution',
        authorized: 'Authorized for execution',
        executing: 'Executing authorized plan',
        verifying: 'Verifying plan results',
        accepted: 'Plan accepted',
        'needs-revision': 'Resolving plan findings',
        blocked: 'Plan blocked',
        cancelled: 'Plan cancelled'
      };
      const label = labels[recorded.state] || recorded.stateLabel || 'Plan recorded';
      const tone = recorded.tone || 'violet';
      const active = ['clarifying', 'planning', 'validating', 'decision-review', 'executing', 'verifying'].includes(recorded.state) && recorded.ageMs != null && recorded.ageMs <= 10 * 60 * 1000;
      const step = recorded.state === 'executing' ? 2 : recorded.state === 'verifying' || recorded.state === 'accepted' ? 3 : 1;
      return { key: recorded.state === 'executing' ? 'execute' : recorded.state === 'cancelled' ? 'observe' : 'plan', label, tone, step, active, error: recorded.state === 'blocked' || recorded.state === 'needs-revision', plan: recorded };
    }
    if (state && state.error) {
      return { key: 'blocked', label: 'Blocked', tone: 'coral', step: 1, active: false, error: true };
    }
    if (state && state.loading) {
      return {
        key: 'plan',
        label: state.mode === 'generator' ? 'Analyzing codebase' : 'Coordinating plan',
        tone: 'violet',
        step: 1,
        active: true,
        error: false
      };
    }
    if (state && state.applying) {
      return { key: 'execute', label: 'Applying lanes', tone: 'cyan', step: 2, active: true, error: false };
    }
    if (state && state.deploying) {
      return { key: 'execute', label: 'Dispatching workers', tone: 'cyan', step: 2, active: true, error: false };
    }
    if (state && state.deployed && state.deployed.length) {
      const ok = state.deployed.filter((d) => d && d.ok).length;
      const skipped = state.deployed.filter((d) => d && d.skipped).length;
      const failed = state.deployed.length - ok - skipped;
      return {
        key: 'gate',
        label: `Dispatched ${ok}/${state.deployed.length}`,
        tone: failed ? 'coral' : skipped ? 'amber' : 'mint',
        step: 3,
        active: false,
        error: false
      };
    }
    if (state && state.applied) {
      return { key: 'gate', label: 'Plan applied', tone: 'mint', step: 3, active: false, error: false };
    }
    if (state && state.plan && !state.applied) {
      return { key: 'plan', label: 'Plan ready · review', tone: 'amber', step: 1, active: false, error: false };
    }
    return { key: 'observe', label: 'Observing', tone: 'cyan', step: 0, active: false, error: false };
  }

  function latestFor({ id, health, activity, project }) {
    if (project && activity && Array.isArray(activity.dispatches)) {
      const row = activity.dispatches.find((d) => d && d.agent === id);
      if (row) {
        return {
          source: 'project',
          date: row.date || null,
          text: short(row.note || row.result || '', 180),
          result: row.result || '',
          tone: resultTone(row.result)
        };
      }
    }
    if (health && (health.lastDate || health.lastNote)) {
      return {
        source: 'history',
        date: health.lastDate || null,
        text: short(health.lastNote || '', 180),
        result: '',
        tone: 'idle'
      };
    }
    return null;
  }

  function metricsFor({ health, capacity, lane, project }) {
    const metrics = [];
    if (health && finite(health.dispatches) > 0) {
      metrics.push({ label: 'dispatches', value: String(finite(health.dispatches)) });
    }
    if (health && health.score != null && Number.isFinite(Number(health.score))) {
      const score = finite(health.score);
      metrics.push({ label: 'health', value: String(score), tone: score < 70 ? 'coral' : score < 85 ? 'amber' : 'mint' });
    }
    if (capacity) {
      if (finite(capacity.activeRuns) > 0) {
        // Process/worktree evidence spans every project, so a project-map card
        // says so explicitly instead of implying project-local work.
        metrics.push({ label: 'active', value: String(finite(capacity.activeRuns)), tone: 'cyan',
          hint: project ? 'fleet-wide active runs (machine process evidence)' : '' });
      }
      const headroom = capacity.tokenHeadroom;
      if (headroom && headroom !== 'unknown') {
        metrics.push({
          label: 'headroom',
          value: String(headroom),
          tone: headroom === 'exhausted' ? 'coral' : headroom === 'low' ? 'amber' : 'mint'
        });
      }
    }
    if (lane && lane.seen) metrics.push({ label: 'project', value: 'seen' });
    return metrics.slice(0, 4);
  }

  /*
   * Agent state precedence, highest first:
   *   deploy failure -> deploy success -> deploy request in flight ->
   *   unavailable -> dispatcher unsupported -> disabled in strategy ->
   *   exhausted headroom -> reported active capacity -> queued by a plan ->
   *   idle.
   *
   * "running" only appears when the application has real evidence (the deploy
   * request is in flight, or the provider reports active runs). Progress is an
   * indeterminate marker unless a real completion was observed; no percentage
   * is ever invented.
   */
  function deriveAgent(input) {
    const opts = input || {};
    const agent = opts.agent || {};
    const cfg = opts.strategyAgent || {};
    const cap = opts.capability || null;
    const capacity = (cap && cap.capacity) || opts.capacity || null;
    const health = opts.health || (cap && cap.health) || null;
    const lane = opts.lane || null;
    const planState = opts.planState || null;
    const entry = opts.planEntry || null;
    const deploy = opts.deploy || null;
    const project = opts.project || null;
    const activity = opts.activity || null;
    const id = String(agent.id || (lane && lane.id) || cfg.id || '');
    const deployState = deploy && deploy.agents ? deploy.agents[id] : null;
    const deployInFlight = !!(deploy && deploy.status === 'inflight' && deploy.agents && deploy.agents[id]);
    const planned = !!entry;
    const enabled = cfg.enabled !== false;
    const model = (lane && lane.model) || cfg.model || (agent.model && agent.model.value) || opts.model || null;

    let state = 'idle';
    let reason = '';
    let task = '';
    let progress = null;
    let pending = false;
    let capacityGuess = false;

    if (opts.missing) {
      state = 'failed';
      reason = 'Not in the machine scan (fleet lane only)';
    } else if (deployState && deployState.status === 'failed') {
      state = 'failed';
      reason = short(deployState.error || 'Worker dispatch failed', 150);
    } else if (deployState && deployState.status === 'ok') {
      state = 'completed';
      task = 'Orca worker request completed';
      progress = { kind: 'complete', label: 'Completed' };
    } else if (deployInFlight) {
      state = 'running';
      task = 'Dispatching Orca worker';
      progress = { kind: 'indeterminate', label: 'Dispatch request in flight' };
      pending = true;
    } else if (!agent.ready) {
      state = 'failed';
      reason = 'Agent is not ready on this host';
    } else if (agent.dispatchable === false) {
      state = 'waiting';
      reason = 'Dispatcher has no branch for this agent';
    } else if (!enabled) {
      state = 'waiting';
      reason = 'Disabled in the strategy';
    } else if (capacity && capacity.tokenHeadroom === 'exhausted') {
      state = 'waiting';
      reason = 'Token headroom is exhausted';
    } else if (capacity && (finite(capacity.activeRuns) > 0 || capacity.status === 'busy')) {
      state = 'running';
      const runs = finite(capacity.activeRuns, 0);
      // Capacity evidence is fleet-wide (machine processes and worktrees), so a
      // project-map card labels the scope instead of implying project-local work.
      task = runs > 0
        ? `Active capacity · ${runs} run${runs === 1 ? '' : 's'}${project ? ' · fleet-wide' : ''}`
        : (project ? 'Active capacity · fleet-wide' : 'Active capacity');
      progress = { kind: 'indeterminate', label: project ? 'Fleet-wide activity; task detail not exposed' : 'Active; task detail not exposed' };
      pending = true;
      capacityGuess = true;
    } else if (planned && project && planState && planState.plan && !planState.applied) {
      state = 'queued';
      task = `Queued by layout · ${short((entry && (entry.reason || entry.lane)) || (lane && lane.lane) || 'worker', 80)}`;
      reason = 'The controller proposed this worker; apply the plan to save the lane.';
    } else if (project) {
      state = 'idle';
      task = lane && lane.seen ? 'Ready · observed in this project' : 'Ready · project lane';
    } else {
      state = 'idle';
      task = 'Ready · awaiting dispatch';
    }

    if (!task && !reason && state === 'idle') task = project ? 'Ready · awaiting dispatch' : 'Ready · awaiting dispatch';

    return {
      id,
      name: id,
      lane: (lane && lane.lane) || cfg.lane || agent.lane || 'unassigned',
      model,
      modelSource: (agent.model && agent.model.source) || null,
      provider: opts.provider || agent.provider || id,
      enabled,
      ready: !!agent.ready,
      dispatchable: agent.dispatchable !== false,
      state,
      tone: STATE_TONES[state] || 'idle',
      stateLabel: STATE_LABELS[state] || 'Idle',
      reason,
      task,
      progress,
      pending,
      capacityGuess,
      planned,
      planEntry: entry,
      taskIds: Array.isArray(cap && cap.tasks) ? cap.tasks.slice() : Array.isArray(agent.tasks) ? agent.tasks.slice() : [],
      latest: latestFor({ id, health, activity, project }),
      metrics: metricsFor({ health, capacity, lane, project }),
      capacity,
      health,
      laneSeen: !!(lane && lane.seen),
      raw: agent
    };
  }

  function deriveAvailability(cards) {
    const out = { total: 0, idle: 0, queued: 0, running: 0, waiting: 0, completed: 0, failed: 0, ready: 0 };
    for (const card of cards || []) {
      out.total += 1;
      if (Object.prototype.hasOwnProperty.call(out, card.state)) out[card.state] += 1;
      if (card.ready && card.dispatchable && card.enabled !== false) out.ready += 1;
    }
    return out;
  }

  // Capability tasks are the app's live task vocabulary (core, ui, tests, …).
  // This index only reports what the matrix actually contains.
  function deriveTaskIndex(capabilities) {
    const tasks = {};
    for (const agent of (capabilities && capabilities.agents) || []) {
      const status = agent.capacity && agent.capacity.status === 'busy' ? 'busy' : 'idle';
      for (const raw of agent.tasks || []) {
        const key = String(raw || '').trim();
        if (!key) continue;
        if (!tasks[key]) tasks[key] = { id: key, agents: [], available: 0, busy: 0 };
        tasks[key].agents.push({
          id: agent.id,
          ready: !!agent.ready,
          dispatchable: agent.dispatchable !== false,
          enabled: agent.enabled !== false,
          status
        });
      }
    }
    const rows = Object.values(tasks);
    for (const row of rows) {
      row.available = row.agents.filter((a) => a.ready && a.dispatchable && a.enabled && a.status !== 'busy').length;
      row.busy = row.agents.filter((a) => a.ready && a.dispatchable && a.enabled && a.status === 'busy').length;
    }
    rows.sort((a, b) => b.available - a.available || b.agents.length - a.agents.length || a.id.localeCompare(b.id));
    return rows;
  }

  function deriveBlockers(input) {
    const opts = input || {};
    const out = [];
    const push = (tone, text, detail) => {
      const clean = short(text, 150);
      if (!clean || out.some((item) => item.text === clean)) return;
      out.push({ tone, text: clean, detail: detail ? short(detail, 180) : '' });
    };

    if (opts.planState && opts.planState.error) push('coral', 'Controller run failed', opts.planState.error);
    const routing = opts.planState && opts.planState.routing;
    if (routing && !routing.ok) {
      push('coral', 'Routing gate rejected the plan', Array.isArray(routing.errors) ? routing.errors.join(' · ') : '');
    }
    if (opts.planState && opts.planState.plan && !opts.planState.applied && !opts.planState.applying) {
      push('amber', 'Plan ready — apply to save the lanes', 'The controller layout is not written to fleet.json yet.');
    }
    for (const card of opts.cards || []) {
      if (card.state === 'failed') push('coral', `${card.id} · ${card.reason || 'failed'}`);
      else if (card.state === 'waiting') push('amber', `${card.id} · ${card.reason || 'waiting'}`);
    }
    if (opts.project && !opts.projectChecked) {
      push('amber', `${opts.project.name} is not checked in Projects`, 'Checking the project enables Generator and Orca deploy.');
    }
    if (opts.project && !(opts.lanes || []).length && !opts.planState) {
      push('amber', `No lane map saved for ${opts.project.name}`, 'Generate a controller layout to create the first map.');
    }
    if (!opts.project && Array.isArray(opts.drift) && opts.drift.length) {
      push('amber', `${opts.drift.length} model drift${opts.drift.length === 1 ? '' : 's'}`, opts.drift.join(', '));
    }
    if (!out.length) push('mint', 'No blocking conditions observed');
    return out.slice(0, 4);
  }

  function deriveHandoffs(input) {
    const opts = input || {};
    const out = [];
    if (opts.planState && opts.planState.plan && Array.isArray(opts.planState.plan.agents)) {
      for (const agent of opts.planState.plan.agents) {
        out.push({
          tone: opts.planState.applied ? 'mint' : 'violet',
          text: `${agent.id} → ${short(agent.lane || agent.reason || 'planned lane', 54)}`,
          detail: opts.planState.applied ? 'saved to fleet.json' : 'planned handoff',
          agent: agent.id
        });
      }
    }
    const activity = opts.activity;
    if (activity && Array.isArray(activity.dispatches)) {
      for (const row of activity.dispatches.slice(0, 3)) {
        out.push({
          tone: resultTone(row.result),
          text: `${row.agent} → ${short(row.result || 'recorded', 38)}`,
          detail: `${short(row.lane || 'lane', 30)} · ${row.date || 'recorded'}`,
          agent: row.agent
        });
      }
    } else if (!opts.project && opts.health && opts.health.agents) {
      const rows = Object.entries(opts.health.agents)
        .filter(([, h]) => h && h.lastDate)
        .sort((a, b) => String(b[1].lastDate).localeCompare(String(a[1].lastDate)))
        .slice(0, 2);
      for (const [id, health] of rows) {
        out.push({
          tone: 'idle',
          text: `${id} · ${short(health.lastNote || 'last recorded result', 70)}`,
          detail: `last observed ${health.lastDate}`,
          agent: id
        });
      }
    }
    return out.slice(0, 3);
  }

  function deriveObjective({ project, planState, summary, projectChecked, lanes }) {
    if (planState && planState.loading) {
      return planState.mode === 'generator'
        ? 'Waiting for the controller to read the codebase and return a worker layout.'
        : 'Waiting for the controller to return a worker layout from live project facts.';
    }
    if (planState && planState.plan && planState.plan.rationale) return short(planState.plan.rationale, 240);
    if (project) {
      if (!projectChecked) return `Review the ${project.name} map; the project is not checked for apply or dispatch yet.`;
      const count = (lanes || []).length;
      if (count) return `Map ${project.name}'s ${count} lane${count === 1 ? '' : 's'}, then dispatch through the review gate.`;
      return `No lane map is saved for ${project.name}; generate a controller layout to create the first one.`;
    }
    const s = summary || {};
    const attention = Math.max(0, finite(s.agents) - finite(s.ready));
    return `Keep ${finite(s.ready)}/${finite(s.agents)} agents dispatch-ready across ${finite(s.projects)} projects; ${attention} need attention.`;
  }

  function summarizeRun({ summary, gate }) {
    const bits = [];
    if (summary) {
      bits.push(`${finite(summary.ready)}/${finite(summary.agents)} agents ready`);
      bits.push(`${finite(summary.dispatches)} dispatch records`);
      if (summary.applied != null) bits.push(`${finite(summary.applied)} project${finite(summary.applied) === 1 ? '' : 's'} applied`);
    }
    if (gate && finite(gate.runs) > 0) {
      bits.push(`gate ${finite(gate.accept)}/${finite(gate.runs)} accept`);
    }
    return bits.join(' · ');
  }

  /*
   * The Orchestrator is a shared coordination container, not an agent. These
   * derivations describe the two cooperating roles inside it using only data
   * already present in the view-model: saved lanes, a generated plan, live
   * deploy results and recorded per-agent returns.
   *
   * Hermes is the visible coordinator of the agent-model layer. JEV is kept
   * neutral in what it claims: the application exposes an independent routing
   * check on demand, not a live JEV event stream, so it is never described as
   * approving every task. By design (requested by the owner) it does show as
   * active while workers are running, but only once a JEV check has been
   * recorded; with no recorded check it never animates (see deriveJev).
   */
  function hasActiveWorkFor(input) {
    const o = input || {};
    const scope = o.execution && o.execution.scope;
    if (scope && (Number(scope.running) > 0 || Number(scope.active) > 0)) return true;
    if (o.availability && Number(o.availability.running) > 0) return true;
    if (Array.isArray(o.cards) && o.cards.some((c) => c && c.state === 'running')) return true;
    return false;
  }

  function deriveHermes(input) {
    const opts = input || {};
    const cards = opts.cards || [];
    const planState = opts.planState || null;
    const stage = opts.stage || deriveStage(planState);
    const taskIndex = opts.taskIndex || [];
    const plan = planState && planState.plan;
    const planAgents = plan && Array.isArray(plan.agents) ? plan.agents : [];
    const deployments = (planState && planState.deployed) || [];
    const planIds = new Set(planAgents.map((entry) => entry && entry.id).filter(Boolean));
    const byId = new Map(cards.map((card) => [card.id, card]));
    const assignments = cards.map((card) => ({
      id: card.id,
      lane: card.lane,
      model: card.model,
      state: card.state,
      stateLabel: card.stateLabel,
      tone: card.tone,
      tasks: (card.taskIds || []).slice(),
      planned: !!card.planned || planIds.has(card.id),
      latest: card.latest || null
    }));
    const order = planAgents.length
      ? planAgents.map((entry) => {
          const card = byId.get(entry.id);
          return {
            id: entry.id || 'unassigned',
            lane: (card && card.lane) || entry.lane || entry.reason || 'planned lane',
            state: (card && card.state) || 'queued',
            stateLabel: (card && card.stateLabel) || 'Queued',
            tone: (card && card.tone) || 'violet',
            planned: true
          };
        })
      : assignments.map(({ id, lane, state, stateLabel, tone, planned }) => ({ id, lane, state, stateLabel, tone, planned }));
    const orderSource = planAgents.length ? 'plan' : 'map';
    const orderLabel = orderSource === 'plan' ? 'Plan order' : 'Map order';
    const returns = deployments.length
      ? deployments.map((item) => {
          const id = item.agent || item.id || 'worker';
          const ok = !!item.ok;
          const skipped = !!item.skipped;
          return {
            id,
            tone: ok ? 'mint' : skipped ? 'amber' : 'coral',
            text: ok ? `${id} · worker request completed` : skipped ? `${id} · skipped by dispatcher` : `${id} · ${short(item.error || 'worker request failed', 100)}`
          };
        })
      : cards
        .filter((card) => card.latest)
        .slice()
        .sort((a, b) => String((b.latest && b.latest.date) || '').localeCompare(String((a.latest && a.latest.date) || '')))
        .slice(0, 3)
        .map((card) => ({
          id: card.id,
          tone: card.latest.tone || 'idle',
          text: `${card.id} · ${short(card.latest.text || 'recorded result', 100)}`
        }));
    const managedTasks = taskIndex.slice(0, 6).map((task) => ({
      id: task.id,
      available: task.available,
      busy: task.busy,
      total: task.agents ? task.agents.length : task.total || 0,
      agentIds: (task.agents || []).filter((agent) => agent.ready && agent.dispatchable && agent.enabled).map((agent) => agent.id)
    }));
    let state = 'idle';
    let stateLabel = 'Ready';
    let tone = 'idle';
    let detail = cards.length ? `${assignments.length} assignment${assignments.length === 1 ? '' : 's'} in this map` : 'No assignments in this map';
    if (planState && planState.error) {
      state = 'failed';
      stateLabel = 'Blocked';
      tone = 'coral';
      detail = short(planState.error, 100);
    } else if (stage.active) {
      state = 'running';
      stateLabel = planState && planState.applying ? 'Applying' : planState && planState.deploying ? 'Dispatching' : 'Coordinating';
      tone = 'cyan';
      detail = stage.label;
    } else if (deployments.length) {
      const failed = deployments.filter((item) => item && !item.ok && !item.skipped).length;
      const skipped = deployments.filter((item) => item && item.skipped).length;
      state = failed ? 'failed' : skipped ? 'waiting' : 'completed';
      stateLabel = failed ? 'Returns failed' : skipped ? 'Returns partial' : 'Dispatched';
      tone = failed ? 'coral' : skipped ? 'amber' : 'mint';
      detail = `${deployments.length - failed}/${deployments.length} worker request${deployments.length === 1 ? '' : 's'} returned${skipped ? ` · ${skipped} skipped` : ''}`;
    } else if (plan && !planState.applied) {
      state = 'waiting';
      stateLabel = 'Awaiting apply';
      tone = 'amber';
      detail = 'Layout is ready; apply to save the lanes before dispatch.';
    }
    // Coordination records outrank dashboard guesses. With none in this view
    // the honest answer is "Not observed", not Ready/Idle.
    const coordination = opts.coordination || null;
    const observed = coordination && coordination.observed;
    if (coordination) {
      const c = coordination.hermes || null;
      if (observed && c) {
        state = c.state || 'unknown';
        stateLabel = c.stateLabel || 'Unknown';
        tone = c.tone || 'idle';
        detail = c.detail || 'coordination exchange recorded';
      } else {
        state = 'unknown';
        stateLabel = 'Not observed';
        tone = 'idle';
        detail = stage.active || deployments.length
          ? 'A dashboard control is in flight; no Hermes coordination exchange is recorded in this view.'
          : 'No Hermes coordination exchange is recorded in this view; record one with coordination_record.';
      }
    }
    const coordinatedActive = coordination && observed && coordination.hermes ? !!coordination.hermes.active : false;
    const hasActiveWork = hasActiveWorkFor({ execution: opts.execution, availability: opts.availability, cards });
    const baseActive = coordination ? coordinatedActive : state === 'running';
    return {
      role: 'Agent Coordinator',
      roleDetail: 'Arranges task lanes and assignments, keeps the execution order, and receives returns for the agent-model layer.',
      state,
      stateLabel,
      tone,
      active: !!(baseActive || hasActiveWork || state === 'running'),
      detail,
      coordination: coordination || null,
      handoffs: coordination && Array.isArray(coordination.handoffs) ? coordination.handoffs : [],
      assignments,
      order,
      orderSource,
      orderLabel,
      tasks: managedTasks,
      returns,
      latestReturn: returns[0] || null,
      assignedCount: assignments.length,
      plannedCount: assignments.filter((item) => item.planned).length,
      runningCount: assignments.filter((item) => item.state === 'running').length,
      dispatchNote: 'Deploy is the operator-triggered dispatch to supervised Orca workers.',
      liveActivity: state === 'running'
    };
  }

  function deriveJev(input) {
    const opts = input || {};
    const coordination = opts.coordination || null;
    const check = coordination && coordination.jev ? coordination.jev : null;
    if (check && check.observed) {
      const hasActiveWork = hasActiveWorkFor({ execution: opts.execution, availability: opts.availability, cards: opts.cards });
      return {
        role: 'Orchestration Partner',
        roleDetail: 'Independent routing check, invoked on demand. JEV does not dispatch, supervise or approve every task.',
        state: check.state || 'unknown',
        stateLabel: check.stateLabel || 'Unknown',
        tone: check.tone || 'idle',
        active: !!(check.active || hasActiveWork),
        detail: check.detail || 'check recorded',
        activity: check.stateLabel || 'Check recorded',
        hasLiveActivity: true,
        hasPlan: !!(opts.planState && opts.planState.plan),
        scope: 'probability and scope check only',
        observed: true,
        check: check.check || null,
        requires: check.requires || []
      };
    }
    return {
      role: 'Orchestration Partner',
      roleDetail: 'Independent routing check, invoked on demand. JEV does not dispatch, supervise or approve every task.',
      state: 'unknown',
      stateLabel: 'Not observed',
      tone: 'idle',
      active: false,
      detail: coordination
        ? 'No JEV check is recorded in this view; silence is not a decision or an approval.'
        : 'No coordination stream is connected; JEV status is unknown.',
      activity: 'Not observed',
      hasLiveActivity: false,
      hasPlan: !!(opts.planState && opts.planState.plan),
      scope: 'probability and scope check only',
      observed: false,
      check: null,
      requires: ['instrumentation']
    };
  }

  // Review workload comes from the same execution scope the run line reads:
  // results awaiting review mean the reviewer has work; anything else is
  // an honest idle, never a claim of verified output.
  function deriveReviewer(input) {
    const opts = input || {};
    const exec = (opts.execution && opts.execution.scope) || null;
    const awaiting = exec ? Number(exec.awaitingReview) || 0 : 0;
    const failed = exec ? Number(exec.failed) || 0 : 0;
    const base = {
      role: 'Independent verification',
      roleDetail: 'Reviews worker results before they count as done. Never dispatches.',
      scope: 'result review only'
    };
    if (awaiting > 0) {
      return {
        ...base,
        state: 'checking',
        stateLabel: 'Reviewing',
        tone: 'amber',
        active: true,
        detail: `${awaiting} result${awaiting === 1 ? '' : 's'} awaiting review`,
        activity: 'Reviewing results',
        hasLiveActivity: true,
        observed: true,
        awaiting,
        failed
      };
    }
    return {
      ...base,
      state: 'idle',
      stateLabel: failed > 0 ? 'Attention' : 'Standing by',
      tone: failed > 0 ? 'coral' : 'idle',
      active: false,
      detail: failed > 0 ? `${failed} failed — see failures before re-review` : 'No results awaiting review',
      activity: 'Standing by',
      hasLiveActivity: false,
      observed: true,
      awaiting,
      failed
    };
  }

  function deriveCoordination(input) {
    const opts = input || {};
    const coordination = opts.coordination || null;
    const stage = opts.stage || deriveStage(opts.planState, coordination && coordination.plan);
    const hermes = deriveHermes({ ...opts, stage, coordination });
    const jev = deriveJev({ ...opts, coordination });
    const reviewer = deriveReviewer({ ...opts, coordination });
    const live = !!(coordination && coordination.observed && coordination.collaboration && coordination.collaboration.live);
    const collaboration = {
      live,
      label: live && coordination.collaboration.label ? coordination.collaboration.label : 'no observed exchange',
      detail: live
        ? (coordination.jev && coordination.jev.detail) || 'A real coordination exchange is recorded.'
        : 'No live Hermes–JEV exchange is recorded in this view. Sent is not the same as received.',
      direction: 'bidirectional'
    };
    const summaryBits = [
      `Hermes ${hermes.stateLabel.toLowerCase()}`,
      `JEV ${jev.stateLabel.toLowerCase()}`
    ];
    if (coordination && coordination.counts && coordination.counts.handoffs) summaryBits.push(`${coordination.counts.handoffs} handoff${coordination.counts.handoffs === 1 ? '' : 's'}`);
    else if (hermes.assignedCount) summaryBits.push(`${hermes.assignedCount} assignment${hermes.assignedCount === 1 ? '' : 's'}`);
    if (coordination && coordination.plan && coordination.plan.observed) {
      summaryBits.push(`plan ${coordination.plan.stateLabel || coordination.plan.state}${coordination.plan.revision != null ? ' r' + coordination.plan.revision : ''}`);
    }
    return {
      hermes,
      jev,
      reviewer,
      collaboration,
      coordination,
      plan: coordination && coordination.plan ? coordination.plan : null,
      summary: summaryBits.join(' · ')
    };
  }

  const EXCEPTION_TTL = 8 * 60 * 60 * 1000;

  // The assignment log records the exception gate's decision. Show the banner
  // only while that record is current: not after a close record, and not after
  // the configured review window has clearly passed.
  function deriveException(assignments, now) {
    const rows = Array.isArray(assignments) ? assignments.filter((r) => r && typeof r === 'object') : [];
    let index = -1;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (rows[i].type === 'exception' || rows[i].decision === 'orchestrator-exception') { index = i; break; }
    }
    if (index < 0) return { active: false, label: '', reason: null, taskId: null, at: null, closed: false, stale: false };
    const record = rows[index];
    const closed = rows.slice(index + 1).some((row) => row.type === 'exception-closed'
      || (record.taskId && row.taskId === record.taskId && row.status === 'closed'));
    const at = Date.parse(record.at || '');
    const stale = Number.isFinite(at) ? (Number(now) || Date.now()) - at > EXCEPTION_TTL : false;
    return {
      active: !closed && !stale,
      label: record.display || 'Orchestrator implementing — exception',
      reason: record.reason || (Array.isArray(record.reasons) ? record.reasons[0] : null) || null,
      taskId: record.taskId || null,
      at: record.at || null,
      closed,
      stale
    };
  }

  function deriveOrchestrator(input) {
    const opts = input || {};
    const cards = opts.cards || [];
    const project = opts.project || null;
    const planState = opts.planState || null;
    const coordination = opts.coordination || null;
    const stage = deriveStage(planState, coordination && coordination.plan);
    const availability = deriveAvailability(cards);
    const execution = opts.execution || null;
    const taskIndex = opts.taskIndex || deriveTaskIndex(opts.capabilities);
    const checked = !!opts.projectChecked;
    const blocked = !!(planState && planState.routing && !planState.routing.ok);
    const plan = planState && planState.plan;
    const deployResults = (planState && planState.deployed) || [];
    const deployFailed = deployResults.some((d) => d && !d.ok);
    const hasActiveWork = hasActiveWorkFor({ execution, availability, cards });
    return {
      title: project ? project.name : 'Fleet coordination',
      subtitle: project
        ? `${project.stack || 'project'} · ${(opts.lanes || []).length} lane${(opts.lanes || []).length === 1 ? '' : 's'} mapped`
        : `${finite(opts.summary && opts.summary.projects)} projects · ${finite(opts.summary && opts.summary.agents)} agents`,
      stage,
      steps: STAGE_STEPS,
      modelLabel: opts.controller === 'fable' ? 'Fable' : 'Opus 5.5',
      objective: (coordination && coordination.handoffs && coordination.handoffs[0] && coordination.handoffs[0].objective)
        || deriveObjective({ project, planState, summary: opts.summary, projectChecked: checked, lanes: opts.lanes }),
      summaryText: summarizeRun(opts),
      availability,
      execution,
      tasks: taskIndex.slice(0, 4).map((task) => ({ id: task.id, available: task.available, busy: task.busy, total: task.agents.length })),
      coordination: deriveCoordination({ cards, planState, stage, taskIndex, coordination, execution, availability }),
      plan: coordination && coordination.plan ? coordination.plan : null,
      blockers: opts.blockers || [],
      handoffs: opts.handoffs || [],
      active: !!(stage.active || hasActiveWork),
      error: stage.error,
      exception: deriveException(opts.assignments, opts.now),
      can: {
        generate: !!project && !stage.active,
        generator: !!project && checked && !stage.active,
        apply: !!plan && !blocked && !stage.active && !(planState && planState.applied),
        deploy: !!plan && checked && !blocked && !stage.active && (!deployResults.length || deployFailed)
      },
      checked,
      blocked
    };
  }

  function deriveOverall(input) {
    const opts = input || {};
    const planState = opts.planState || null;
    const stage = opts.stage || deriveStage(planState);
    const availability = opts.availability || deriveAvailability(opts.cards || []);
    const summary = opts.summary || {};
    if (planState && planState.error) {
      return { label: 'Blocked', tone: 'coral', detail: short(planState.error, 90) };
    }
    if (stage.active) {
      return { label: stage.label, tone: stage.tone, detail: 'Run in progress' };
    }
    if (planState && planState.plan && !planState.applied) {
      return { label: 'Review plan', tone: 'amber', detail: 'Layout ready to apply' };
    }
    // Execution counts come from the same task records as the task views, so
    // this summary can never disagree with the panels or the run line.
    const execution = opts.execution || null;
    const exec = execution && execution.scope;
    const execFresh = execution && execution.freshness;
    if (execFresh && ['stale', 'reconnecting', 'disconnected'].includes(execFresh.state)) {
      if (!execFresh.lastSyncAt) {
        return { label: execFresh.state === 'disconnected' ? 'State unknown' : 'Connecting…', tone: 'amber', detail: execFresh.reason || 'waiting for authoritative state' };
      }
      return {
        label: 'State stale',
        tone: 'amber',
        detail: exec && exec.total ? `${exec.running} running in the last known state` : 'waiting for authoritative state'
      };
    }
    const coord = opts.coordination || null;
    const noExecutionTasks = !exec || !exec.total;
    if (coord && noExecutionTasks && ((coord.hermes && coord.hermes.active) || (coord.jev && coord.jev.active))) {
      return {
        label: coord.jev && coord.jev.active ? 'JEV checking' : 'Coordinating',
        tone: 'cyan',
        detail: (coord.jev && coord.jev.active ? coord.jev.detail : coord.hermes && coord.hermes.detail) || 'a recorded coordination exchange is in progress'
      };
    }
    if (coord && coord.hermes && coord.hermes.observed && coord.hermes.state === 'waiting' && noExecutionTasks) {
      return { label: coord.hermes.stateLabel, tone: 'amber', detail: coord.hermes.detail || 'awaiting coordination' };
    }
    if (exec && exec.total) {
      if (exec.failed > 0) return { label: 'Attention', tone: 'coral', detail: `${exec.failed} failed · ${exec.running} running` };
      if (exec.awaitingReview + exec.awaitingOrchestrator + exec.awaitingHuman > 0) {
        return { label: 'Awaiting decision', tone: 'amber', detail: `${exec.awaitingReview + exec.awaitingOrchestrator + exec.awaitingHuman} result${exec.awaitingReview + exec.awaitingOrchestrator + exec.awaitingHuman === 1 ? '' : 's'} need review` };
      }
      if (exec.waiting + exec.verifying > 0) return { label: 'Attention', tone: 'amber', detail: `${exec.waiting + exec.verifying} waiting or verifying` };
      if (exec.running > 0) return { label: 'Executing', tone: 'cyan', detail: `${exec.running} running · ${exec.active} active` };
      if (exec.unknown > 0) return { label: 'State unknown', tone: 'amber', detail: `${exec.unknown} task${exec.unknown === 1 ? '' : 's'} in an unrecognised state` };
      if (exec.active > 0) return { label: 'Executing', tone: 'cyan', detail: `${exec.active} active · none running yet` };
      return { label: 'Idle', tone: 'mint', detail: `${exec.completed} completed · ${exec.cancelled} cancelled` };
    }
    if (availability.failed > 0) {
      return { label: 'Attention', tone: 'coral', detail: `${availability.failed} failed · ${availability.waiting} waiting` };
    }
    if (availability.waiting > 0) {
      return { label: 'Attention', tone: 'amber', detail: `${availability.waiting} waiting` };
    }
    if (availability.total > 0) {
      return { label: 'Ready', tone: 'mint', detail: `${availability.ready}/${availability.total} dispatchable` };
    }
    return { label: 'Ready', tone: 'mint', detail: `${finite(summary.ready)}/${finite(summary.agents)} agents ready` };
  }

  /*
   * Rounded orthogonal path used by both dispatch and result edges. Keeping
   * this pure makes the SVG geometry testable without a browser.
   */
  function routePath(points, radius) {
    if (!Array.isArray(points) || !points.length) return '';
    const pts = points
      .filter((p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)))
      .map((p) => ({ x: Number(p.x), y: Number(p.y) }));
    if (!pts.length) return '';
    const fmt = (n) => (Math.abs(n) < 0.005 ? '0' : (Math.round(n * 10) / 10).toString());
    if (pts.length === 1) return `M ${fmt(pts[0].x)} ${fmt(pts[0].y)}`;
    const r = Number.isFinite(Number(radius)) && Number(radius) > 0 ? Number(radius) : 0;
    let d = `M ${fmt(pts[0].x)} ${fmt(pts[0].y)}`;
    for (let i = 1; i < pts.length - 1; i += 1) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const v1 = { x: p1.x - p0.x, y: p1.y - p0.y };
      const v2 = { x: p2.x - p1.x, y: p2.y - p1.y };
      const l1 = Math.hypot(v1.x, v1.y);
      const l2 = Math.hypot(v2.x, v2.y);
      if (!l1 || !l2) continue;
      // A straight run needs no corner: keep the path compact.
      if (Math.abs(v1.x * v2.y - v1.y * v2.x) < 0.01) {
        d += ` L ${fmt(p1.x)} ${fmt(p1.y)}`;
        continue;
      }
      const rr = Math.min(r, l1 / 2, l2 / 2);
      const a = { x: p1.x - (v1.x / l1) * rr, y: p1.y - (v1.y / l1) * rr };
      const b = { x: p1.x + (v2.x / l2) * rr, y: p1.y + (v2.y / l2) * rr };
      d += ` L ${fmt(a.x)} ${fmt(a.y)} Q ${fmt(p1.x)} ${fmt(p1.y)} ${fmt(b.x)} ${fmt(b.y)}`;
    }
    const last = pts[pts.length - 1];
    d += ` L ${fmt(last.x)} ${fmt(last.y)}`;
    return d;
  }

  // Map arrangement. Card width, gap and padding match .agent-grid/.map-world
  // in style.css, so a candidate's width reproduces today's 1000px three-up grid.
  const MAP_CARD = 304;
  const MAP_GAP = 24;
  const MAP_PAD = 40;
  const MAP_ARRANGEMENTS = ['auto', 'grid', 'wide', 'column'];
  const mapWorldWidth = (cols) => Math.max(720, MAP_PAD + cols * MAP_CARD + (cols - 1) * MAP_GAP);

  function layoutCandidates(arrangement, count) {
    const n = Math.max(1, Math.floor(finite(count, 1)));
    const at = (cols) => ({ cols, width: mapWorldWidth(cols) });
    if (arrangement === 'grid') return [at(3)];
    if (arrangement === 'column') return [at(Math.min(2, n))];
    if (arrangement === 'wide') return [at(Math.min(6, Math.max(3, n)))];
    const out = [];
    for (let cols = 2; cols <= Math.min(6, Math.max(2, n)); cols++) out.push(at(cols));
    return out;
  }

  // measure(candidate) returns the laid-out world {width, height}. Fit never
  // zooms past 100%, so once a candidate fits at full size more columns buy
  // nothing: a tie (within 1.5%) keeps the earlier, narrower candidate.
  function chooseLayout(candidates, measure, viewport) {
    let best = null;
    for (const candidate of candidates || []) {
      const m = measure(candidate);
      if (!m || !m.width || !m.height) continue;
      const fit = Math.min(1, (viewport.width - 36) / m.width, (viewport.height - 36) / m.height);
      if (!best || fit > best.fit + 0.015) best = { ...candidate, fit };
    }
    return best;
  }

  // Readable-first arrangement for the default map view. Height is irrelevant
  // here — the readable view anchors on the orchestration area at ~100% and
  // the user pans or scrolls to more workers — so this picks the widest
  // candidate that still fits the viewport width at full size. When nothing
  // fits (an explicitly wide arrangement on a narrow screen), the narrowest
  // candidate wins so the readable scale stays as large as possible.
  function chooseReadableLayout(candidates, measure, viewport) {
    const list = Array.isArray(candidates) ? candidates : [];
    const room = Math.max(0, finite(viewport && viewport.width, 0) - 32);
    let fallback = null;
    let best = null;
    for (const candidate of list) {
      const m = typeof measure === 'function' ? measure(candidate) : null;
      if (!m || !m.width || !m.height) continue;
      if (!fallback) fallback = { ...candidate };
      if (m.width <= room && (!best || candidate.cols > best.cols)) best = { ...candidate };
    }
    return best || fallback;
  }

  // Strokes and edge labels are drawn in world units; this keeps them at least
  // their designed on-screen size when the map is zoomed out to fit.
  const edgeScale = (scale) => Math.max(1, Math.min(2, 1 / (finite(scale, 1) || 1)));

  // One address per view: #architecture opens Live, #architecture/simulator
  // opens the scripted simulator, and #simulator is a short alias. Unknown
  // hashes fall back to Fleet, matching the tab bar.
  const TAB_IDS = ['fleet', 'projects', 'tooling', 'architecture'];
  function parseArchHash(hash) {
    const raw = String(hash || '').replace(/^#/, '').split('?')[0];
    const [tab, sub = ''] = raw.split('/');
    if (tab === 'simulator') return { tab: 'architecture', mode: 'sim' };
    if (!TAB_IDS.includes(tab)) return { tab: 'fleet', mode: '' };
    if (tab !== 'architecture') return { tab, mode: '' };
    return { tab, mode: sub === 'simulator' || sub === 'sim' ? 'sim' : 'live' };
  }

  const api = {
    MAP_ARRANGEMENTS,
    layoutCandidates,
    chooseLayout,
    chooseReadableLayout,
    edgeScale,
    parseArchHash,
    STAGE_STEPS,
    STATE_LABELS,
    STATE_TONES,
    deriveStage,
    deriveAgent,
    deriveAvailability,
    deriveTaskIndex,
    deriveBlockers,
    deriveHandoffs,
    deriveObjective,
    deriveOrchestrator,
    hasActiveWorkFor,
    deriveHermes,
    deriveJev,
    deriveCoordination,
    deriveOverall,
    summarizeRun,
    routePath,
    resultTone,
    short
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ARCH_MODEL = api;
})(typeof window !== 'undefined' ? window : globalThis);
