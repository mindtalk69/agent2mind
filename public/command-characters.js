/*
 * Role-authentic leadership poses and observable process captions.
 *
 * Maps live coordination records and execution states into truthful poses
 * and labels for the leadership cast:
 *   - orchestrator : cinematic tuxedo boss
 *   - hermes       : coordinating professor (violet)
 *   - jev          : analytical routing check professor (teal)
 *
 * Truthfulness rules:
 *   - Stale / unknown data forces pose 'unknown'
 *   - JEV is on-demand only: never reports approved-all or active without record
 *   - Event captions derive only from real events, never empty snapshots
 */
(function (root) {
  'use strict';

  function poseFor(role, data, isFresh) {
    if (!isFresh || !data) {
      return { pose: 'unknown', label: 'State unknown', detail: 'Waiting for authoritative updates' };
    }

    if (role === 'orchestrator') {
      const state = data.state || (data.stage && data.stage.key) || 'idle';
      if (['unknown', 'disconnected', 'stale'].includes(state)) {
        return { pose: 'unknown', label: 'State unknown', detail: data.detail || 'Connection paused' };
      }
      if (state === 'failed' || (data.stage && data.stage.error)) {
        return { pose: 'fault', label: 'Attention', detail: data.detail || 'Intervention needed' };
      }
      if (state === 'awaiting_human' || state === 'decision') {
        return { pose: 'attention', label: 'Awaiting decision', detail: data.detail || 'Operator review requested' };
      }
      if (['planning', 'clarifying', 'draft'].includes(state)) {
        return { pose: 'planning', label: 'Planning', detail: data.detail || 'Reviewing layout and objectives' };
      }
      if (state === 'executing' || state === 'running') {
        return { pose: 'working', label: 'Executing', detail: data.detail || 'Supervising fleet dispatches' };
      }
      if (state === 'completed' || state === 'ready') {
        return { pose: 'settled', label: 'Ready', detail: data.detail || 'All operations nominal' };
      }
      return { pose: 'idle', label: 'Observing', detail: data.detail || 'Standing by' };
    }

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
      if (['escalate', 'warn', 'amber', 'attention'].includes(data.tone) || label.toLowerCase().includes('escalate')) {
        return { pose: 'attention', label, detail };
      }
      if (data.tone === 'coral' || data.state === 'failed') {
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
