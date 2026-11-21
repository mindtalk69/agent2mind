// The one place that knows what a provider kind means: the credential env
// names, the endpoint field, the Goose provider id and the Codex wire API.
// Registry, vault and adapters all read this table instead of guessing.
// endpointDefault is a concrete value the form may prefill; endpointPlaceholder
// stays a hint (a <resource> template or an example gateway) and is never typed
// into the field, because submitting it would store a wrong endpoint.
export const PROVIDER_KINDS = {
  'azure-foundry': {
    registrationMethods: ['api-key', 'cli', 'browser', 'endpoint'],
    portalUrl: 'https://ai.azure.com',
    cliHint: 'az login && az account show',
    label: 'Azure AI Foundry',
    envKey: 'AZURE_FOUNDRY_API_KEY',
    endpointKey: 'AZURE_FOUNDRY_ENDPOINT',
    endpointLabel: 'Project or MaaS endpoint',
    endpointPlaceholder: 'https://<resource>.services.ai.azure.com/api/projects/<project>',
    authModes: ['api-key', 'azure-cli'],
    gooseId: 'azure_foundry',
    codexWireApi: 'responses',
    apiVersionHint: 'optional — Foundry project endpoints default to v1',
    docs: 'https://goose-docs.ai/docs/guides/azure-foundry-provider/'
  },
  'azure-openai': {
    registrationMethods: ['api-key', 'cli', 'browser', 'endpoint'],
    portalUrl: 'https://portal.azure.com',
    cliHint: 'az login && az account show',
    label: 'Azure OpenAI',
    envKey: 'AZURE_OPENAI_API_KEY',
    endpointKey: 'AZURE_OPENAI_ENDPOINT',
    endpointLabel: 'Resource endpoint',
    endpointPlaceholder: 'https://<resource>.openai.azure.com/openai/v1',
    authModes: ['api-key', 'azure-cli'],
    gooseId: 'azure_openai',
    codexWireApi: 'responses',
    apiVersionHint: 'leave blank for /v1; otherwise 2025-04-01-preview',
    docs: 'https://learn.chatgpt.com/docs/config-file/config-advanced'
  },
  openai: {
    registrationMethods: ['api-key', 'cli', 'browser', 'endpoint'],
    portalUrl: 'https://platform.openai.com/api-keys',
    cliHint: 'test -n "$API_KEY" && mkdir -p ~/.config/agent2mind/providers && (umask 077; printf "%s\\n" "$API_KEY" > ~/.config/agent2mind/providers/<id>.key) && chmod 600 ~/.config/agent2mind/providers/<id>.key',
    label: 'OpenAI',
    envKey: 'OPENAI_API_KEY',
    endpointKey: 'OPENAI_HOST',
    endpointLabel: 'Base URL (optional)',
    endpointPlaceholder: 'https://api.openai.com/v1',
    endpointDefault: 'https://api.openai.com/v1',
    authModes: ['api-key'],
    gooseId: 'openai',
    codexWireApi: 'responses',
    apiVersionHint: 'optional',
    docs: 'https://platform.openai.com/docs'
  },
  openrouter: {
    registrationMethods: ['api-key', 'cli', 'browser', 'endpoint'],
    portalUrl: 'https://openrouter.ai/settings/keys',
    cliHint: 'test -n "$API_KEY" && mkdir -p ~/.config/agent2mind/providers && (umask 077; printf "%s\\n" "$API_KEY" > ~/.config/agent2mind/providers/<id>.key) && chmod 600 ~/.config/agent2mind/providers/<id>.key',
    label: 'OpenRouter',
    envKey: 'OPENROUTER_API_KEY',
    endpointKey: 'OPENROUTER_HOST',
    endpointLabel: 'Base URL (optional)',
    endpointPlaceholder: 'https://openrouter.ai/api/v1',
    endpointDefault: 'https://openrouter.ai/api/v1',
    authModes: ['api-key'],
    gooseId: 'openrouter',
    codexWireApi: 'chat',
    apiVersionHint: 'optional',
    docs: 'https://openrouter.ai/docs'
  },
  anthropic: {
    registrationMethods: ['api-key', 'cli', 'browser', 'endpoint'],
    portalUrl: 'https://console.anthropic.com/settings/keys',
    cliHint: 'test -n "$API_KEY" && mkdir -p ~/.config/agent2mind/providers && (umask 077; printf "%s\\n" "$API_KEY" > ~/.config/agent2mind/providers/<id>.key) && chmod 600 ~/.config/agent2mind/providers/<id>.key',
    label: 'Anthropic',
    envKey: 'ANTHROPIC_API_KEY',
    endpointKey: 'ANTHROPIC_HOST',
    endpointLabel: 'Base URL (optional)',
    endpointPlaceholder: 'https://api.anthropic.com',
    endpointDefault: 'https://api.anthropic.com',
    authModes: ['api-key'],
    gooseId: 'anthropic',
    codexWireApi: 'chat',
    apiVersionHint: 'optional',
    docs: 'https://docs.anthropic.com'
  },
  'custom-openai': {
    registrationMethods: ['api-key', 'cli', 'browser', 'endpoint'],
    portalUrl: '',
    cliHint: 'test -n "$API_KEY" && mkdir -p ~/.config/agent2mind/providers && (umask 077; printf "%s\\n" "$API_KEY" > ~/.config/agent2mind/providers/<id>.key) && chmod 600 ~/.config/agent2mind/providers/<id>.key',
    label: 'Custom OpenAI-compatible',
    envKey: 'CUSTOM_OPENAI_API_KEY',
    endpointKey: 'CUSTOM_OPENAI_BASE_URL',
    endpointLabel: 'Base URL',
    endpointPlaceholder: 'https://gateway.example.com/v1',
    authModes: ['api-key', 'none'],
    gooseId: 'openai',
    codexWireApi: 'responses',
    apiVersionHint: 'optional',
    docs: ''
  },
  // OpenCode Go is a subscription with an OpenAI-compatible inference endpoint.
  // The model list lives at /inference/go/v1/models, not under /openai/v1.
  'opencode-go': {
    registrationMethods: ['api-key', 'cli', 'browser', 'endpoint'],
    portalUrl: 'https://opencode.ai/docs/console/go/',
    cliHint: 'test -n "$API_KEY" && mkdir -p ~/.config/agent2mind/providers && (umask 077; printf "%s\\n" "$API_KEY" > ~/.config/agent2mind/providers/<id>.key) && chmod 600 ~/.config/agent2mind/providers/<id>.key',
    label: 'OpenCode Go',
    envKey: 'OPENCODE_GO_API_KEY',
    endpointKey: 'OPENCODE_GO_BASE_URL',
    endpointLabel: 'Base URL (optional)',
    endpointPlaceholder: 'https://opencode.ai/inference/go/openai/v1',
    endpointDefault: 'https://opencode.ai/inference/go/openai/v1',
    baseUrl: 'https://opencode.ai/inference/go/openai/v1',
    modelsUrl: 'https://opencode.ai/inference/go/v1/models',
    authModes: ['api-key'],
    gooseId: 'opencode-go',
    codexWireApi: 'chat',
    apiVersionHint: 'optional',
    docs: 'https://opencode.ai/docs/console/go/'
  },
  // SumoPod's AI API is OpenAI-compatible; keys and model ids come from the
  // SumoPod dashboard after sign-in.
  sumopod: {
    registrationMethods: ['api-key', 'cli', 'browser', 'endpoint'],
    portalUrl: 'https://docs.sumopod.com/guides/ai/openai-compatible-api',
    cliHint: 'test -n "$API_KEY" && mkdir -p ~/.config/agent2mind/providers && (umask 077; printf "%s\\n" "$API_KEY" > ~/.config/agent2mind/providers/<id>.key) && chmod 600 ~/.config/agent2mind/providers/<id>.key',
    label: 'SumoPod',
    envKey: 'SUMOPOD_API_KEY',
    endpointKey: 'SUMOPOD_BASE_URL',
    endpointLabel: 'Base URL (optional)',
    endpointPlaceholder: 'https://ai.sumopod.com/v1',
    endpointDefault: 'https://ai.sumopod.com/v1',
    baseUrl: 'https://ai.sumopod.com/v1',
    authModes: ['api-key'],
    gooseId: 'sumopod',
    codexWireApi: 'chat',
    apiVersionHint: 'optional',
    docs: 'https://docs.sumopod.com/guides/ai/openai-compatible-api'
  }
};

// A first-party kind has a known API path (`/v1`, `/api/v1`, …). If the
// registry stores only the origin (the SumoPod entry did), adapters would call
// `https://ai.sumopod.com/chat/completions` instead of `/v1/...`. Fill in the
// known path only when the host is the kind's own host; a custom gateway on
// another host is left untouched.
export function canonicalEndpoint(kind, value) {
  const text = String(value || '').trim().replace(/\/+$/, '');
  const meta = PROVIDER_KINDS[kind];
  if (!text || !meta || !meta.baseUrl) return text;
  let given, base;
  try { given = new URL(text); base = new URL(meta.baseUrl); } catch { return text; }
  if (given.origin !== base.origin || (given.pathname && given.pathname !== '/')) return text;
  const path = base.pathname.replace(/\/+$/, '');
  return path && path !== '/' ? base.origin + path : text;
}

// Foundry/OpenAI v1 endpoints use /v1 paths and reject the dated api-version
// query parameter. Keep this check in one place for adapters and probes.
export function isV1Endpoint(endpoint) {
  const value = String(endpoint || '');
  const normalized = value.replace(/\/+$/, '');
  return normalized.endsWith('/v1') || value.includes('/v1/');
}

export const PROVIDER_KIND_IDS = Object.keys(PROVIDER_KINDS);

export function kindMeta(kind) {
  if (!Object.prototype.hasOwnProperty.call(PROVIDER_KINDS, kind)) {
    throw new Error(`unknown provider kind "${kind}" (known: ${PROVIDER_KIND_IDS.join(', ')})`);
  }
  return { id: kind, ...PROVIDER_KINDS[kind] };
}

export function providerEnvKey(provider) {
  return (provider && provider.auth && provider.auth.envKey) || kindMeta(provider && provider.kind).envKey;
}

export function providerEndpointKey(provider) {
  return kindMeta(provider && provider.kind).endpointKey;
}

export function providerGooseId(provider) {
  return (provider && provider.gooseId) || kindMeta(provider && provider.kind).gooseId;
}

// Goose's Azure Foundry provider appends `openai/v1/` itself for project and
// resource endpoints, while Codex needs the full OpenAI-compatible base URL.
// Normalize once so the same registered provider can serve both agents.
export function foundryEndpointKind(endpoint) {
  const value = String(endpoint || '');
  if (value.includes('/api/projects/')) return 'project';
  try {
    const host = new URL(value).hostname;
    if (host.endsWith('.services.ai.azure.com')) return 'resource';
    if (host.endsWith('.models.ai.azure.com')) return 'maas';
  } catch {}
  return 'unknown';
}

export function foundryBaseUrl(endpoint) {
  const base = String(endpoint || '').replace(/\/+$/, '');
  if (!base) return '';
  const kind = foundryEndpointKind(base);
  if (kind === 'maas') return /\/v1$/.test(base) ? base : base + '/v1';
  if (/\/openai\/v1$/.test(base)) return base;
  return base + '/openai/v1';
}

export function foundryGooseEndpoint(endpoint) {
  const base = String(endpoint || '').replace(/\/+$/, '');
  if (!base) return '';
  if (foundryEndpointKind(base) === 'maas') return base;
  return base.replace(/\/openai\/v1$/, '');
}

export function providerLabel(provider) {
  return (provider && provider.label) || kindMeta(provider && provider.kind).label;
}
