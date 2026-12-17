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
  },
  // Qwen / Alibaba Model Studio: OpenAI-compatible surface, but the base URL is
  // workspace- and region-specific. The key must match the endpoint region, so
  // registration requires the operator's real endpoint; the {WorkspaceId}
  // template stays a hint and is rejected as an endpoint value.
  qwen: {
    registrationMethods: ['api-key', 'cli', 'browser', 'endpoint'],
    portalUrl: 'https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope',
    cliHint: 'test -n "$DASHSCOPE_API_KEY" && mkdir -p ~/.config/agent2mind/providers && (umask 077; printf "%s\\n" "$DASHSCOPE_API_KEY" > ~/.config/agent2mind/providers/<id>.key) && chmod 600 ~/.config/agent2mind/providers/<id>.key',
    label: 'Qwen (Alibaba Model Studio)',
    envKey: 'DASHSCOPE_API_KEY',
    endpointKey: 'DASHSCOPE_BASE_URL',
    endpointLabel: 'Workspace base URL (required)',
    endpointPlaceholder: 'https://{WorkspaceId}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1',
    authModes: ['api-key'],
    codexWireApi: 'chat',
    apiVersionHint: 'optional — the key must match the endpoint region; other regions use different hosts',
    docs: 'https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope'
  },
  // Z.ai GLM API. The standard inference base is the paas one; the GLM Coding
  // Plan uses a different base, so the endpoint field stays overridable and the
  // two billing plans are never conflated.
  zai: {
    registrationMethods: ['api-key', 'cli', 'browser', 'endpoint'],
    portalUrl: 'https://docs.z.ai/api-reference/introduction',
    cliHint: 'test -n "$ZAI_API_KEY" && mkdir -p ~/.config/agent2mind/providers && (umask 077; printf "%s\\n" "$ZAI_API_KEY" > ~/.config/agent2mind/providers/<id>.key) && chmod 600 ~/.config/agent2mind/providers/<id>.key',
    label: 'Z.ai (GLM API)',
    envKey: 'ZAI_API_KEY',
    endpointKey: 'ZAI_BASE_URL',
    endpointLabel: 'Base URL (optional)',
    endpointPlaceholder: 'https://api.z.ai/api/paas/v4',
    endpointDefault: 'https://api.z.ai/api/paas/v4',
    baseUrl: 'https://api.z.ai/api/paas/v4',
    authModes: ['api-key'],
    codexWireApi: 'chat',
    apiVersionHint: 'optional — GLM Coding Plan uses https://api.z.ai/api/coding/paas/v4; set that endpoint explicitly',
    docs: 'https://docs.z.ai/guides/develop/openai/python'
  },
  // Kimi via the Moonshot API platform. Distinct from the Kimi Code
  // subscription (OAuth); this kind is the API-key endpoint only.
  kimi: {
    registrationMethods: ['api-key', 'cli', 'browser', 'endpoint'],
    portalUrl: 'https://platform.moonshot.ai/docs/api',
    cliHint: 'test -n "$MOONSHOT_API_KEY" && mkdir -p ~/.config/agent2mind/providers && (umask 077; printf "%s\\n" "$MOONSHOT_API_KEY" > ~/.config/agent2mind/providers/<id>.key) && chmod 600 ~/.config/agent2mind/providers/<id>.key',
    label: 'Kimi (Moonshot)',
    envKey: 'MOONSHOT_API_KEY',
    endpointKey: 'MOONSHOT_BASE_URL',
    endpointLabel: 'Base URL (optional)',
    endpointPlaceholder: 'https://api.moonshot.ai/v1',
    endpointDefault: 'https://api.moonshot.ai/v1',
    baseUrl: 'https://api.moonshot.ai/v1',
    authModes: ['api-key'],
    codexWireApi: 'chat',
    apiVersionHint: 'optional — API platform key; not the Kimi Code subscription',
    docs: 'https://platform.moonshot.ai/docs/guide/use-kimi-api/openai-compatible-api'
  },
  // DeepSeek publishes an OpenAI-compatible list at GET https://api.deepseek.com/models.
  deepseek: {
    registrationMethods: ['api-key', 'cli', 'browser', 'endpoint'],
    portalUrl: 'https://api-docs.deepseek.com/api/list-models.md',
    cliHint: 'test -n "$DEEPSEEK_API_KEY" && mkdir -p ~/.config/agent2mind/providers && (umask 077; printf "%s\\n" "$DEEPSEEK_API_KEY" > ~/.config/agent2mind/providers/<id>.key) && chmod 600 ~/.config/agent2mind/providers/<id>.key',
    label: 'DeepSeek',
    envKey: 'DEEPSEEK_API_KEY',
    endpointKey: 'DEEPSEEK_BASE_URL',
    endpointLabel: 'Base URL (optional)',
    endpointPlaceholder: 'https://api.deepseek.com',
    endpointDefault: 'https://api.deepseek.com',
    baseUrl: 'https://api.deepseek.com',
    authModes: ['api-key'],
    codexWireApi: 'chat',
    apiVersionHint: 'optional',
    docs: 'https://api-docs.deepseek.com/api/list-models.md'
  },
  // Tencent is the provider (CodeBuddy Pro / Token Plan, plans at
  // https://www.codebuddy.ai/profile/plans-usage); codebuddy is the product CLI, not the provider
  // (operator 2026-11-30, correcting the 2026-11-29 statement that named this kind `workbuddy`;
  // KIND_ALIASES still reads the old names `workbuddy` and `codebuddy`). The CLI reads
  // CODEBUDDY_API_KEY and CODEBUDDY_BASE_URL (the env-var docs still live on the old workbuddy.ai
  // host); the key is used in -p mode. The docs call CODEBUDDY_BASE_URL an override of the product
  // endpoint, so the base URL is optional (the CLI has a built-in one) and is exported only when set.
  // Without a key the CLI uses the account login (native).
  tencent: {
    registrationMethods: ['api-key', 'cli', 'browser', 'endpoint'],
    portalUrl: 'https://www.codebuddy.ai/profile/plans-usage',
    cliHint: 'test -n "$CODEBUDDY_API_KEY" && mkdir -p ~/.config/agent2mind/providers && (umask 077; printf "%s\\n" "$CODEBUDDY_API_KEY" > ~/.config/agent2mind/providers/<id>.key) && chmod 600 ~/.config/agent2mind/providers/<id>.key',
    label: 'Tencent (CodeBuddy)',
    envKey: 'CODEBUDDY_API_KEY',
    endpointKey: 'CODEBUDDY_BASE_URL',
    endpointLabel: 'Base URL',
    endpointPlaceholder: 'optional - leave empty to use the CLI built-in endpoint',
    authModes: ['api-key'],
    codexWireApi: 'chat',
    apiVersionHint: 'optional',
    docs: 'https://www.workbuddy.ai/docs/cli/env-vars',
    // Shown on the provider form. agent2mind never probes this key (src/provider-vault.mjs).
    warning: 'Tencent Token Plan terms: the key may be used only inside supported AI tools, not by automated scripts or non-interactive batch calls. Unattended codebuddy -p dispatch may break these terms; keep codebuddy on its native login for dispatch unless Tencent confirms. agent2mind never tests this key against the endpoint.'
  },
  // GitHub Copilot via the GitHub Models inference API: OpenAI-compatible and
  // keyed by a GitHub personal access token (fine-grained PAT with the
  // `models` scope, or GITHUB_TOKEN). Base URL verified against the GitHub
  // Models quickstart and published client samples.
  copilot: {
    registrationMethods: ['api-key', 'cli', 'browser', 'endpoint'],
    portalUrl: 'https://github.com/settings/tokens',
    cliHint: 'test -n "$GITHUB_TOKEN" && mkdir -p ~/.config/agent2mind/providers && (umask 077; printf "%s\\n" "$GITHUB_TOKEN" > ~/.config/agent2mind/providers/<id>.key) && chmod 600 ~/.config/agent2mind/providers/<id>.key',
    label: 'GitHub Copilot',
    envKey: 'GITHUB_TOKEN',
    endpointKey: 'COPILOT_BASE_URL',
    endpointLabel: 'Base URL (optional)',
    endpointPlaceholder: 'https://models.github.ai/inference',
    endpointDefault: 'https://models.github.ai/inference',
    baseUrl: 'https://models.github.ai/inference',
    authModes: ['api-key'],
    codexWireApi: 'chat',
    apiVersionHint: 'optional',
    docs: 'https://docs.github.com/en/github-models/quickstart'
  },
  // JEV decision checks via TypeSafe (api.typesafe.ai): the key the
  // supervisor already reads (TYPESAFE_API_KEY, else JEV_KEY_FILE) doubles
  // as the provider credential. GET <base>/models answers 403 without a key
  // (route exists, auth-gated), so the standard Bearer probe validates it.
  // No brand mark is vendored — the catalog letter tile applies.
  jev: {
    registrationMethods: ['api-key', 'cli', 'browser', 'endpoint'],
    portalUrl: '',
    cliHint: 'test -n "$TYPESAFE_API_KEY" && mkdir -p ~/.config/agent2mind/providers && (umask 077; printf "%s\\n" "$TYPESAFE_API_KEY" > ~/.config/agent2mind/providers/<id>.key) && chmod 600 ~/.config/agent2mind/providers/<id>.key',
    label: 'TypeSafe AI',
    envKey: 'TYPESAFE_API_KEY',
    endpointKey: 'JEV_BASE_URL',
    endpointLabel: 'Base URL (optional)',
    endpointPlaceholder: 'https://api.typesafe.ai/v1',
    endpointDefault: 'https://api.typesafe.ai/v1',
    baseUrl: 'https://api.typesafe.ai/v1',
    authModes: ['api-key'],
    codexWireApi: 'chat',
    apiVersionHint: 'optional',
    docs: ''
  },
  // Google Gemini via the AI Studio OpenAI-compatible layer
  // (GET <base>/models returns ids with the `models/` prefix; both
  // `gemini-x` and `models/gemini-x` are accepted, so ids pass through
  // untouched). The key comes from Google AI Studio and only GEMINI_API_KEY
  // is read (an older GOOGLE_API_KEY alias is not; the probe would not see
  // it). Vertex AI is a different auth surface (OAuth service account) and is
  // out of scope.
  gemini: {
    registrationMethods: ['api-key', 'cli', 'browser', 'endpoint'],
    portalUrl: 'https://aistudio.google.com/docs/openai',
    cliHint: 'test -n "$GEMINI_API_KEY" && mkdir -p ~/.config/agent2mind/providers && (umask 077; printf "%s\\n" "$GEMINI_API_KEY" > ~/.config/agent2mind/providers/<id>.key) && chmod 600 ~/.config/agent2mind/providers/<id>.key',
    label: 'Google Gemini (AI Studio)',
    envKey: 'GEMINI_API_KEY',
    endpointKey: 'GEMINI_BASE_URL',
    endpointLabel: 'Base URL (optional)',
    endpointPlaceholder: 'https://generativelanguage.googleapis.com/v1beta/openai',
    endpointDefault: 'https://generativelanguage.googleapis.com/v1beta/openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    authModes: ['api-key'],
    codexWireApi: 'chat',
    apiVersionHint: 'optional — key is from Google AI Studio; only GEMINI_API_KEY is read. Vertex AI (service-account OAuth) is a different surface',
    docs: 'https://ai.google.dev/gemini-api/docs/openai'
  }
};

// A first-party kind has a known API path (`/v1`, `/api/v1`, …). If the
// registry stores only the origin (the SumoPod entry did), adapters would call
// `https://ai.sumopod.com/chat/completions` instead of `/v1/...`. Fill in the
// known path only when the host is the kind's own host; a custom gateway on
// another host is left untouched.
export function canonicalEndpoint(kind, value) {
  const text = String(value || '').trim().replace(/\/+$/, '');
  const meta = PROVIDER_KINDS[canonicalKind(kind)];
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

// Old kind names still read from providers.json and API bodies, mapped to the current kind.
// `workbuddy` was the 2026-11-29 name of this kind; `codebuddy` predates it. Both now load as `tencent`.
export const KIND_ALIASES = Object.freeze({ codebuddy: 'tencent', workbuddy: 'tencent' });
export const canonicalKind = (kind) => (Object.prototype.hasOwnProperty.call(KIND_ALIASES, kind) ? KIND_ALIASES[kind] : kind);

export function kindMeta(kind) {
  kind = canonicalKind(kind);
  if (!Object.prototype.hasOwnProperty.call(PROVIDER_KINDS, kind)) {
    throw new Error(`unknown provider kind "${kind}" (known: ${PROVIDER_KIND_IDS.join(', ')})`);
  }
  return { id: kind, ...PROVIDER_KINDS[kind] };
}

export function providerEnvKey(provider) {
  return (provider && provider.auth && provider.auth.envKey) || kindMeta(provider && provider.kind).envKey;
}

export function scopedKeyEnvName(provider) {
  if (!provider?.id || (provider.kind !== 'azure-foundry' && provider.kind !== 'azure-openai')) return '';
  const override = provider.auth?.envKey;
  if (typeof override === 'string' && /^[A-Z_][A-Z0-9_]*$/.test(override)) return override;
  return `A2M_${String(provider.id).toUpperCase().replace(/-/g, '_')}_API_KEY`;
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

// Pi addresses each Azure Foundry resource as its own provider so two
// resources coexist in one models.json and a lane pin can name the resource
// (`azure-<resource>/<model>`). The resource is the first host label of an
// Azure endpoint (`malky-misqeot6-eastus2` of
// https://malky-misqeot6-eastus2.openai.azure.com, `fender-2765-resource` of
// https://fender-2765-resource.services.ai.azure.com/openai/v1). An empty,
// invalid or non-Azure host (`https://api.openai.com/v1`) yields '' and the
// provider keeps the shared `azure` pi provider.
export function azureResourceName(endpoint) {
  let labels = [];
  try { labels = new URL(String(endpoint || '')).hostname.split('.'); } catch { return ''; }
  const suffix = labels.slice(-2).join('.');
  if (suffix !== 'azure.com' || labels.length < 3) return '';
  return labels[0];
}

export function piAzureProviderKey(provider) {
  if (!provider || provider.kind !== 'azure-foundry') return '';
  const resource = azureResourceName(provider.endpoint || provider.baseUrl);
  return resource ? `azure-${resource}` : '';
}

// The env var name a resource-keyed pi launch exports and the models.json
// apiKey references: `azure-malky-misqeot6-eastus2` ->
// AZURE_OPENAI_API_KEY_MALKY_MISQEOT6_EASTUS2. The fixed prefix keeps the name
// a valid identifier even for a resource label that starts with a digit.
export function piAzureKeyEnvName(provider) {
  const key = piAzureProviderKey(provider);
  if (!key) return '';
  return `AZURE_OPENAI_API_KEY_${key.slice('azure-'.length).toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
}
