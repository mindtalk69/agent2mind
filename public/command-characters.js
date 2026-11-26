/*
 * Role-authentic leadership poses and observable process captions.
 *
 * Maps live coordination records and execution states into truthful poses
 * and labels for the leadership cast:
 *   - orchestrator : cinematic tuxedo boss
 *   - hermes       : coordinating professor (violet)
 *   - jev          : analytical routing check professor (teal)
 *   - reviewer     : verification lead with stamp (mint)
 *
 * Truthfulness rules:
 *   - Stale / unknown data forces pose 'unknown'
 *   - JEV is on-demand only: never reports approved-all or active without record
 *   - Event captions derive only from real events, never empty snapshots
 */
(function (root) {
  'use strict';

  // The Orchestrator's pose from the stage object arch-model's deriveStage
  // returns. Its keys are plan | execute | gate | blocked | observe; the longer
  // names are the recorded plan states, accepted for callers that pass those.
  function stagePose(data) {
    const stage = data.stage && typeof data.stage === 'object' ? data.stage : null;
    const state = data.state || (stage && stage.key) || 'idle';
    const detail = data.detail || (stage && stage.label) || '';
    const tone = stage ? stage.tone : data.tone;
    // A recorded stage that went quiet is not evidence of work in progress.
    const live = !stage || stage.active !== false;
    if (['unknown', 'disconnected', 'stale'].includes(state)) {
      return { pose: 'unknown', label: 'State unknown', detail: detail || 'Connection paused' };
    }
    if (state === 'failed' || state === 'blocked' || (stage && stage.error)) {
      return { pose: 'fault', label: 'Attention', detail: detail || 'Intervention needed' };
    }
    if (state === 'awaiting_human' || state === 'decision' || state === 'decision-review') {
      return { pose: 'attention', label: 'Awaiting decision', detail: detail || 'Operator review requested' };
    }
    if (state === 'plan') {
      if (stage && stage.active) return { pose: 'planning', label: 'Planning', detail: detail || 'Reviewing layout and objectives' };
      if (tone === 'amber') return { pose: 'attention', label: 'Awaiting decision', detail: detail || 'Operator review requested' };
      return { pose: 'idle', label: 'Plan recorded', detail: detail || 'Standing by' };
    }
    if (['planning', 'clarifying', 'draft'].includes(state)) {
      return { pose: 'planning', label: 'Planning', detail: detail || 'Reviewing layout and objectives' };
    }
    if (state === 'execute' || state === 'executing' || state === 'running') {
      if (!live) return { pose: 'idle', label: 'Observing', detail: detail || 'Standing by' };
      return { pose: 'working', label: 'Executing', detail: detail || 'Supervising fleet dispatches' };
    }
    if (state === 'gate') {
      if (tone === 'coral') return { pose: 'fault', label: 'Attention', detail: detail || 'Intervention needed' };
      if (tone === 'amber') return { pose: 'attention', label: 'Review', detail: detail || 'Some lanes were skipped' };
      return { pose: 'settled', label: 'Dispatched', detail: detail || 'Plan applied' };
    }
    if (state === 'completed' || state === 'ready') {
      return { pose: 'settled', label: 'Ready', detail: detail || 'All operations nominal' };
    }
    return { pose: 'idle', label: 'Observing', detail: detail || 'Standing by' };
  }

  // `overall` is the status the Orchestrator's own chip shows (plan stage plus
  // live execution). The portrait may not look calmer than that chip: failed
  // work is a fault and running work is work, whatever the plan stage says.
  function withOverall(base, overall) {
    if (!overall || base.pose === 'unknown') return base;
    const label = overall.label || base.label;
    const detail = overall.detail || base.detail;
    if (overall.tone === 'coral') return { pose: 'fault', label, detail };
    if (overall.tone === 'amber') return base.pose === 'fault' ? base : { pose: 'attention', label, detail };
    if (overall.tone === 'cyan') return ['idle', 'settled'].includes(base.pose) ? { pose: 'working', label, detail } : base;
    return base;
  }

  function poseFor(role, data, isFresh) {
    if (!isFresh || !data) {
      return { pose: 'unknown', label: 'State unknown', detail: 'Waiting for authoritative updates' };
    }

    if (role === 'orchestrator') return withOverall(stagePose(data), data.overall);

    if (role === 'hermes') {
      const coord = data.coordination;
      const observed = !!(coord && coord.observed);
      if (!observed && data.active !== true) {
        return { pose: 'unknown', label: 'Not observed', detail: 'No coordination exchange recorded' };
      }
      const state = data.state || 'idle';
      if (['unknown', 'disconnected'].includes(state) || !observed) {
        return { pose: 'unknown', label: 'Not observed', detail: data.detail || 'Exchange unverified' };
      }
      if (state === 'failed') {
        return { pose: 'fault', label: 'Blocked', detail: data.detail || 'Handoff or verification issue' };
      }
      if (state === 'waiting') {
        return { pose: 'attention', label: data.stateLabel || 'Waiting', detail: data.detail || 'Awaiting return' };
      }
      if (data.active || state === 'running' || state === 'planning') {
        return { pose: 'planning', label: data.stateLabel || 'Coordinating', detail: data.detail || 'Arranging agent lanes' };
      }
      return { pose: 'idle', label: data.stateLabel || 'Ready', detail: data.detail || 'Standing by' };
    }

    if (role === 'reviewer') {
      // Review workload is the execution scope's awaiting-review count, so a
      // checking pose always means real results are waiting — never busyness
      // theatre. A failed run is attention, not a verdict on any one result.
      if (!isFresh || !data) {
        return { pose: 'unknown', label: 'State unknown', detail: 'Waiting for authoritative updates' };
      }
      const state = data.state || 'idle';
      if (['unknown', 'disconnected'].includes(state)) {
        return { pose: 'unknown', label: 'Not observed', detail: data.detail || 'Review queue unverified' };
      }
      if (state === 'checking' || data.active === true) {
        return { pose: 'checking', label: data.stateLabel || 'Reviewing', detail: data.detail || 'Inspecting results' };
      }
      if (data.tone === 'coral' || state === 'failed') {
        return { pose: 'attention', label: data.stateLabel || 'Attention', detail: data.detail || 'Failed results need a look first' };
      }
      return { pose: 'idle', label: data.stateLabel || 'Standing by', detail: data.detail || 'No results awaiting review' };
    }

    if (role === 'jev') {
      const observed = !!(data.observed || (data.coordination && data.coordination.observed));
      if (!observed) {
        return { pose: 'unknown', label: 'Not observed', detail: 'Silence is not approval' };
      }
      if (data.active) {
        return { pose: 'checking', label: data.stateLabel || 'Checking', detail: data.detail || 'Analyzing routing probability' };
      }
      const label = data.stateLabel || data.label || 'Checked';
      const detail = data.detail || 'Independent check completed';
      // A check that failed is a fault whatever its label says; an escalation
      // is a returned finding that needs a decision.
      if (data.state === 'failed') {
        return { pose: 'fault', label, detail };
      }
      if (['escalate', 'warn', 'amber', 'attention'].includes(data.tone) || label.toLowerCase().includes('escalate')) {
        return { pose: 'attention', label, detail };
      }
      if (data.tone === 'coral') {
        return { pose: 'fault', label, detail };
      }
      return { pose: 'settled', label, detail };
    }

    return { pose: 'unknown', label: 'Unknown role', detail: '' };
  }

  function captionFor(fx) {
    if (!fx || !fx.kind || fx.kind === 'snapshot' || fx.kind === 'sync') {
      return '';
    }
    switch (fx.kind) {
      case 'tool':
        return `Tool activity · ${fx.label || 'running'}`;
      case 'collab':
        if (fx.from === 'jev') return 'JEV returned a finding';
        return 'Hermes requested routing check';
      case 'orchestrator-dispatch':
        return 'Orchestrator dispatched objective';
      case 'assign':
        return `Task assigned to ${fx.agent || 'worker'}`;
      case 'return':
        return `Result returned from ${fx.agent || 'worker'}`;
      case 'complete':
        return `${fx.agent || 'Worker'} completed work`;
      case 'fail':
        return `${fx.agent || 'Worker'} reported an issue`;
      case 'gate':
        return `Workflow step: ${fx.lifecycle || 'review'}`;
      default:
        return fx.label || '';
    }
  }

  const api = {
    poseFor,
    captionFor
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.COMMAND_CHARACTERS = api;
})(typeof window !== 'undefined' ? window : globalThis);
