// What each role's runtime really supports for effort and fallback. Every value here was read
// from the installed runtime (tasks/role-effort-fallback.R0.md); a role or model the evidence
// does not cover gets `effort: null` with the reason, never a guessed list.

// Claude Code 2.1.332 settings schema: effortLevel enum. `max` exists only as the --effort CLI
// flag and is not a persisted settings value, so it is not offered here.
export const CLAUDE_CODE_EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh']);
// Hermes deepseek plugin: DEEPSEEK_V4_EFFORTS (low, medium, high, max) plus `none` = thinking off.
export const HERMES_DEEPSEEK_EFFORTS = Object.freeze(['none', 'low', 'medium', 'high', 'max']);

export const ORCHESTRATOR_RUNTIMES = Object.freeze({
  claude: Object.freeze(['anthropic', 'native']),
  codex: Object.freeze(['openai', 'azure-openai', 'native']),
  agy: Object.freeze(['gemini', 'native'])
});

// Operator decision 2026-12-06: top tier only. JEV confirmation is advisory in v1.
export const ORCHESTRATOR_MIN_CLASS = Object.freeze({
  claude: /opus/i,
  codex: /^gpt-[0-9.]+-sol\b/i,
  agy: /(^|-)(pro|high)(-|$)/i
});

export function meetsOrchestratorClass(agent, model) {
  return typeof agent === 'string' && Object.hasOwn(ORCHESTRATOR_MIN_CLASS, agent)
    && typeof model === 'string' && ORCHESTRATOR_MIN_CLASS[agent].test(model);
}

// Mirrors hermes plugins/model-providers/deepseek: versioned v4+ (not v3) or the version-less
// thinking-capable canonical `deepseek-flash`. Other DeepSeek models ignore effort.
const hermesDeepseekThinks = (model) => {
  const m = String(model || '').toLowerCase();
  const v = m.match(/^deepseek-v(\d+)/);
  return m === 'deepseek-flash' || Boolean(v && Number(v[1]) >= 4);
};

const none = (reason, fallback) => ({ effort: null, effortReason: reason, fallback });

export function roleCapabilities(roleId, cfg = {}) {
  const provider = String(cfg.provider || '');
  const model = String(cfg.model || '');
  switch (roleId) {
    case 'orchestrator':
      if (provider !== 'anthropic') return none('Claude Code runs Anthropic models only', 'models');
      return { effort: [...CLAUDE_CODE_EFFORTS], effortReason: null, fallback: 'models' };
    case 'hermes':
      if (provider === 'deepseek') {
        return hermesDeepseekThinks(model)
          ? { effort: [...HERMES_DEEPSEEK_EFFORTS], effortReason: null, fallback: 'models' }
          : none(`Hermes ignores effort for ${model || 'this DeepSeek model'} (thinking needs deepseek-flash or deepseek-v4+)`, 'models');
      }
      if (provider === 'openrouter') {
        return none('OpenRouter publishes supported efforts per model; agent2mind does not store them, and Hermes clamps its own setting', 'models');
      }
      return none(`effort for Hermes on ${provider || 'this provider'} is not verified`, 'models');
    case 'jev-decision':
      return none('the JEV API has no effort parameter', 'fixed');
    case 'ms-decision':
      return none('the Decision API request has no effort parameter', 'models');
    case 'reviewer':
      return none('reviewer effort maps to the dispatched agent\'s CLI flag and is not wired yet', 'models');
    default:
      return none(`unknown role ${roleId}`, null);
  }
}
