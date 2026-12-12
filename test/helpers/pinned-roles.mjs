export function pinnedRoles() {
  return {
    version: 1,
    updated: '2026-12-05T14:41:22.562Z',
    roles: {
      orchestrator: {
        provider: 'anthropic',
        model: 'claude-opus-5-5',
        fallback: [],
        reasoningEffort: null,
        temperature: null,
        maxTokens: null,
        timeoutMs: null,
        retries: null
      },
      hermes: {
        provider: 'openrouter',
        model: 'google/gemini-3.1-flash-lite',
        fallback: [
          { provider: 'openrouter', model: 'google/gemini-2.5-flash' },
          { provider: 'deepseek', model: 'deepseek-v4-pro' },
          { provider: 'openrouter', model: 'z-ai/glm-5.1' }
        ],
        reasoningEffort: null,
        temperature: null,
        maxTokens: null,
        timeoutMs: null,
        retries: null
      },
      'jev-decision': {
        provider: 'jev',
        model: 'jev-latest',
        fallback: [],
        reasoningEffort: null,
        temperature: null,
        maxTokens: null,
        timeoutMs: null,
        retries: null
      },
      'ms-decision': {
        provider: 'azure-openai',
        model: 'Decision-1.1',
        fallback: [],
        reasoningEffort: null,
        temperature: null,
        maxTokens: null,
        timeoutMs: null,
        retries: null
      },
      reviewer: {
        provider: 'opencode-go',
        model: 'opencode-go/glm-5.3-flash',
        fallback: [
          { provider: 'native', model: 'azure/grok-4.7' },
          { provider: 'native', model: 'kimi-k3.1-pro' }
        ],
        reasoningEffort: null,
        temperature: null,
        maxTokens: null,
        timeoutMs: null,
        retries: null,
        reviewerPolicy: 'mandatory'
      }
    }
  };
}

export const readPinnedRoles = () => pinnedRoles();
