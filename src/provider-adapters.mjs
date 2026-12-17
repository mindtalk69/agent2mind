import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { foundryBaseUrl, foundryGooseEndpoint, isV1Endpoint, kindMeta, piAzureKeyEnvName, piAzureProviderKey, providerEnvKey, providerGooseId, providerLabel, providerEndpointKey, canonicalEndpoint, canonicalKind, scopedKeyEnvName } from './provider-kinds.mjs';

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
// Keep this module dependency-free apart from node/providers so it can be used
// by the CLI, the plan builder and the dashboard without a service context.

const q = (s) => String(s ?? '');
const toml = (s) => q(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
const yaml = (s) => {
  const v = q(s);
  return /^[A-Za-z0-9._/@:+-]+$/.test(v) ? v : JSON.stringify(v);
};
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const indentOf = (line) => (line.match(/^\s*/) || [''])[0].length;
const isSkippable = (line) => !line.trim() || /^\s*#/.test(line);

export const ADAPTERS = {
  codex: {
    id: 'codex',
    label: 'Codex CLI',
    supports: ['native', 'openai', 'azure-openai', 'azure-foundry', 'openrouter', 'custom-openai'],
    experimental: ['azure-foundry', 'openrouter', 'custom-openai'],
    writes: 'codex profile',
    note: 'Base ~/.codex/config.toml stays the primary; each provider gets its own profile selected with --profile.'
  },
  goose: {
    id: 'goose',
    label: 'Goose',
    supports: ['native', 'azure-foundry', 'azure-openai', 'openai', 'openrouter', 'anthropic', 'opencode-go', 'sumopod'],
    experimental: [],
    writes: 'goose config.yaml + env',
    note: 'Provider/model live in ~/.config/goose/config.yaml; the key is injected through the provider env variable.'
  },
  pi: {
    id: 'pi',
    label: 'Pi',
    supports: ['native', 'openrouter', 'azure-foundry'],
    experimental: [],
    writes: 'pi settings.json + models.json',
    note: 'Pi uses its native azure provider for Foundry: settings.json selects azure, models.json registers the deployment.'
  },
  opencode: {
    id: 'opencode',
    label: 'OpenCode',
    supports: ['native', 'openrouter', 'azure-foundry', 'opencode-go', 'sumopod'],
    experimental: [],
    writes: 'opencode config + env',
    note: 'Foundry is registered as an OpenAI-compatible provider in opencode.json and reads its key from a provider-specific environment variable.'
  },
  cline: {
    id: 'cline',
    label: 'Cline',
    supports: ['native', 'openai', 'custom-openai', 'opencode-go', 'sumopod', 'openrouter', 'anthropic'],
    experimental: ['opencode-go', 'sumopod'],
    writes: '~/.cline/data/settings/providers.json + env',
    note: 'Custom OpenAI-compatible providers use Cline\'s openai-native id; the key is stored once per account by `cline auth` (or supplied through the provider env).'
  },
  // CodeBuddy CLI 2.187.0: native = the account login (default); a Tencent (CodeBuddy Pro / Token Plan)
  // key is read from CODEBUDDY_API_KEY in -p mode, CODEBUDDY_BASE_URL only when the operator set one
  // (env-var docs: the old-name workbuddy.ai host, see KIND_ALIASES).
  codebuddy: {
    id: 'codebuddy',
    label: 'CodeBuddy CLI',
    supports: ['native', 'tencent'],
    experimental: [],
    writes: 'env only (CODEBUDDY_API_KEY, CODEBUDDY_BASE_URL when set)',
    note: 'Native uses the codebuddy account login; binding a Tencent provider makes -p runs use its key instead.'
  },
  // DSH runs `--profile headless` with its own credentials store disabled
  // (@deepseek-ai/dsh-credentials-local disabled: true), so a DeepSeek provider
  // binding is read from the environment only. Like CodeBuddy, the base URL is
  // an override of the CLI's built-in endpoint and is exported only when the
  // provider record sets one that differs from the kind default (the bare
  // default would 404); native means dsh's own credentials store.
  dsh: {
    id: 'dsh',
    label: 'DSH',
    supports: ['native', 'deepseek'],
    experimental: [],
    writes: 'env only (DEEPSEEK_API_KEY, DEEPSEEK_BASE_URL when set)',
    note: 'Native uses dsh\'s own credentials store; binding a DeepSeek provider makes headless runs read the key from the environment.'
  },
  aider: {
    id: 'aider',
    label: 'Aider',
    supports: ['native', 'azure-foundry'],
    experimental: ['azure-foundry'],
    writes: 'aider config cleanup + env',
    note: 'The key comes from the launch environment; Foundry models use the openai/ route.'
  },
  qwen: {
    id: 'qwen',
    label: 'Qwen Code',
    // Verified on Qwen Code 0.26.1: `--auth-type openai` and the CLI's own hint
    // ("set environment variables: OPENAI_API_KEY, OPENAI_BASE_URL,
    // OPENAI_MODEL"). Azure and Anthropic auth paths are not verified, so they
    // are refused rather than offered and tested later.
    supports: ['native', 'openai', 'custom-openai', 'openrouter', 'opencode-go', 'sumopod'],
    experimental: [],
    writes: 'env only (OPENAI_API_KEY, OPENAI_BASE_URL, OPENAI_MODEL); ~/.qwen/settings.json is not written',
    note: 'Qwen Code reads an OpenAI-compatible provider from the environment, so one triple serves every supported kind. Provider files stay manual.'
  }
};

export function adapterFor(agentId) {
  return ADAPTERS[String(agentId || '')] || null;
}

export function canBind(agentId, provider) {
  const adapter = adapterFor(agentId);
  if (!adapter) return { ok: false, reason: `no provider adapter for "${agentId}"` };
  if (!provider || provider === 'native') {
    return adapter.supports.includes('native')
      ? { ok: true, experimental: false, adapter, reason: 'native app-managed provider' }
      : { ok: false, reason: `${agentId} has no native provider mode` };
  }
  if (!provider.kind) return { ok: false, reason: 'provider has no kind' };
  if (!adapter.supports.includes(canonicalKind(provider.kind))) {
    return { ok: false, reason: `${adapter.label} does not support ${provider.kind} (supports: ${adapter.supports.join(', ')})` };
  }
  const experimental = (adapter.experimental || []).includes(provider.kind);
  return {
    ok: true,
    experimental,
    adapter,
    reason: experimental ? `${adapter.label} support for ${provider.kind} is experimental` : null
  };
}

export function codexProfileSlug(provider) {
  const id = String((provider && provider.id) || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!id) throw new Error('provider id is required for a Codex profile');
  return id;
}

function codexBaseUrl(provider) {
  let base = String(provider.baseUrl || provider.endpoint || '').replace(/\/+$/, '');
  if (!base && provider.kind === 'openai') base = 'https://api.openai.com/v1';
  if (!base && provider.kind === 'openrouter') base = 'https://openrouter.ai/api/v1';
  if (!base) throw new Error('endpoint/baseUrl is required for a Codex provider profile');
  if (provider.kind === 'azure-foundry') return foundryBaseUrl(base);
  if (provider.kind === 'azure-openai' && !/\/openai$/.test(base)) base += '/openai';
  if (provider.kind === 'openai' && !/\/v1$/.test(base)) base += '/v1';
  if (provider.kind === 'openrouter' && !/\/api\/v1$/.test(base)) base += '/api/v1';
  return base;
}

function scopedBindingKeyEnvName(provider) {
  const name = scopedKeyEnvName(provider);
  // The registry persists the kind's default in auth.envKey even when no override was supplied.
  if (name && name === kindMeta(provider.kind).envKey) {
    return scopedKeyEnvName({ id: provider.id, kind: provider.kind });
  }
  return name;
}

export function codexProfile(provider, { model = '', home = process.env.HOME } = {}) {
  const slug = codexProfileSlug(provider);
  const meta = kindMeta(provider.kind);
  const envKey = scopedBindingKeyEnvName(provider) || providerEnvKey(provider);
  const wire = provider.wireApi || meta.codexWireApi || 'responses';
  const v1 = isV1Endpoint(provider.endpoint || provider.baseUrl);
  const apiVersion = v1 ? '' : (provider.apiVersion || (provider.kind === 'azure-openai' ? '2025-04-01-preview' : ''));
  const modelId = model || (provider.models && provider.models[0] && provider.models[0].id) || '';
  const lines = [
    `# generated by agent2mind for ${providerLabel(provider)} (${provider.kind})`,
    `model_provider = "${toml(slug)}"`
  ];
  if (modelId) lines.push(`model = "${toml(modelId)}"`);
  lines.push(
    '',
    `[model_providers.${slug}]`,
    `name = "${toml(providerLabel(provider))}"`,
    `base_url = "${toml(codexBaseUrl(provider))}"`,
    `env_key = "${toml(envKey)}"`,
    `wire_api = "${toml(wire)}"`
  );
  if (apiVersion) lines.push(`query_params = { api-version = "${toml(apiVersion)}" }`);
  lines.push('');
  return {
    file: path.join(home, '.codex', `${slug}.config.toml`),
    after: lines.join('\n'),
    kind: 'codex profile',
    profile: slug,
    flags: ['--profile', slug]
  };
}

function setTopLevelScalar(raw, key, value) {
  const lines = String(raw || '').split('\n');
  const re = new RegExp(`^${escapeRe(key)}\\s*:`);
  const idx = lines.findIndex((l) => re.test(l));
  if (idx >= 0) lines[idx] = `${key}: ${yaml(value)}`;
  else lines.unshift(`${key}: ${yaml(value)}`);
  return lines;
}

function updateLegacy(raw, gooseId, model) {
  const lines = String(raw || '').split('\n');
  for (const [key, value] of [['GOOSE_PROVIDER', gooseId], ['GOOSE_MODEL', model]]) {
    const re = new RegExp(`^${key}\\s*:`);
    const idx = lines.findIndex((l) => re.test(l));
    if (idx >= 0) lines[idx] = `${key}: ${yaml(value)}`;
  }
  return lines;
}

// Merge only the keys agent2mind owns. Everything else in config.yaml
// (extensions, permissions, search paths) stays byte-for-byte intact.
export function gooseConfig(raw, provider, { model = '', home = process.env.HOME } = {}) {
  const gooseId = providerGooseId(provider);
  const modelId = model || (provider.models && provider.models[0] && provider.models[0].id) || '';
  if (!modelId) throw new Error('a model/deployment is required for a Goose provider binding');
  let lines = String(raw || '').replace(/\r\n/g, '\n').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  lines = setTopLevelScalar(lines.join('\n'), 'active_provider', gooseId).join('\n').split('\n');

  let pIdx = lines.findIndex((l) => /^providers\s*:\s*$/.test(l));
  if (pIdx < 0) {
    if (lines.some((l) => /^providers\s*:/.test(l))) {
      throw new Error('config.yaml has an inline providers value; refusing to rewrite it');
    }
    lines.push('providers:');
    pIdx = lines.length - 1;
  }
  let end = lines.length;
  for (let i = pIdx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (isSkippable(line)) continue;
    if (indentOf(line) === 0) { end = i; break; }
  }
  const entryRe = new RegExp(`^  ${escapeRe(gooseId)}\\s*:`);
  let start = -1;
  for (let i = pIdx + 1; i < end; i += 1) if (entryRe.test(lines[i])) { start = i; break; }
  const wanted = [
    ['enabled', 'true'],
    ['model', yaml(modelId)],
    ['configured', 'true']
  ];
  if (start < 0) {
    const block = [`  ${gooseId}:`, ...wanted.map(([k, v]) => `    ${k}: ${v}`)];
    lines.splice(end, 0, ...block);
  } else {
    let entryEnd = start + 1;
    for (let i = start + 1; i < end; i += 1) {
      const line = lines[i];
      if (isSkippable(line)) { entryEnd = i + 1; continue; }
      if (indentOf(line) <= 2) break;
      entryEnd = i + 1;
    }
    for (const [key, value] of wanted) {
      const re = new RegExp(`^    ${key}\\s*:`);
      let found = -1;
      for (let i = start + 1; i < entryEnd; i += 1) if (re.test(lines[i])) { found = i; break; }
      if (found >= 0) lines[found] = `    ${key}: ${value}`;
      else { lines.splice(start + 1, 0, `    ${key}: ${value}`); entryEnd += 1; }
    }
  }
  lines = updateLegacy(lines.join('\n'), gooseId, modelId);
  return {
    file: path.join(home || '', '.config', 'goose', 'config.yaml'),
    after: lines.join('\n').replace(/\n*$/, '\n'),
    kind: 'goose config',
    gooseId
  };
}

export function piSettings(raw, provider, { model = '' } = {}) {
  if (provider.kind !== 'openrouter' && provider.kind !== 'azure-foundry') {
    throw new Error('the pi adapter supports openrouter and azure-foundry');
  }
  let j = {};
  if (raw) {
    try { j = JSON.parse(raw); } catch { throw new Error('pi settings.json is not valid JSON; refusing to rewrite it'); }
  }
  j.defaultProvider = provider.kind === 'azure-foundry' ? (piAzureProviderKey(provider) || 'azure') : 'openrouter';
  if (model) j.defaultModel = model;
  return { after: JSON.stringify(j, null, 2) + '\n', kind: 'pi settings' };
}

// Pi's native `azure` provider reads a deployment from models.json. Azure gpt-*/o*
// deployments reject function tools with reasoning_effort on Chat Completions
// (HTTP 400, "use /v1/responses") and plain openai-responses 404s, so they need
// azure-openai-responses; other deployments (e.g. grok-4.7) use openai-completions.
// Each Azure Foundry resource writes its own provider entry (`azure-<resource>`)
// with its own baseUrl and key reference, so two resources coexist and applying
// one never overwrites the other; a provider whose endpoint names no resource
// keeps the shared `azure` entry.
export function piModels(raw, provider, { model = '', home = process.env.HOME } = {}) {
  if (provider.kind !== 'azure-foundry') throw new Error('piModels is only used for azure-foundry');
  const id = String(model || '').trim();
  if (!id) throw new Error('a model/deployment is required for the Pi azure provider');
  let j = {};
  if (raw) {
    try { j = JSON.parse(raw); } catch { throw new Error('pi models.json is not valid JSON; refusing to rewrite it'); }
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) j = {};
  if (!j.providers || typeof j.providers !== 'object' || Array.isArray(j.providers)) j.providers = {};
  const providerKey = piAzureProviderKey(provider) || 'azure';
  const keyEnv = piAzureKeyEnvName(provider) || 'AZURE_OPENAI_API_KEY';
  const azure = j.providers[providerKey] && typeof j.providers[providerKey] === 'object' && !Array.isArray(j.providers[providerKey])
    ? j.providers[providerKey] : {};
  azure.baseUrl = foundryGooseEndpoint(provider.endpoint || provider.baseUrl);
  // A resource entry must reference its own key variable: a stale copy of the
  // shared reference would go unanswered now that a resource-keyed launch
  // exports only the per-resource name. An operator-set literal or other
  // reference is preserved.
  if (!azure.apiKey || azure.apiKey === '$AZURE_OPENAI_API_KEY') azure.apiKey = `$${keyEnv}`;
  const models = Array.isArray(azure.models) ? azure.models.filter((m) => m && m.id !== id) : [];
  const api = /^(gpt-|o\d)/i.test(id) ? 'azure-openai-responses' : 'openai-completions';
  models.push({ id, name: id, api });
  azure.models = models;
  j.providers[providerKey] = azure;
  return { file: path.join(home, '.pi', 'agent', 'models.json'), after: JSON.stringify(j, null, 2) + '\n', kind: 'pi models' };
}

// OpenCode custom OpenAI-compatible provider. The key is an env expression so
// the secret stays in the agent2mind vault rather than opencode.json.
const OPENCODE_KINDS = {
  'azure-foundry': {
    baseUrl: (provider) => foundryBaseUrl(provider.endpoint || provider.baseUrl),
    envKey: 'AZURE_FOUNDRY_API_KEY'
  },
  'opencode-go': {
    baseUrl: (provider) => String(provider.endpoint || provider.baseUrl || 'https://opencode.ai/inference/go/openai/v1').replace(/\/+$/, ''),
    envKey: 'OPENCODE_GO_API_KEY'
  },
  sumopod: {
    baseUrl: (provider) => String(provider.endpoint || provider.baseUrl || 'https://ai.sumopod.com/v1').replace(/\/+$/, ''),
    envKey: 'SUMOPOD_API_KEY'
  }
};

export function opencodeConfig(raw, provider, { model = '', home = process.env.HOME } = {}) {
  const cfg = OPENCODE_KINDS[provider.kind];
  if (!cfg) throw new Error('the opencode adapter supports azure-foundry, opencode-go and sumopod');
  const providerId = String(provider.id || provider.kind);
  const rawId = String(model || '').trim();
  if (!rawId) throw new Error('a model/deployment is required for the OpenCode provider');
  // The agent flag uses <provider>/<model>; the config models map holds the bare id.
  const id = rawId.startsWith(providerId + '/') ? rawId.slice(providerId.length + 1) : rawId;
  let j = {};
  if (raw) {
    try { j = JSON.parse(raw); } catch { throw new Error('opencode.json is not valid JSON; refusing to rewrite it'); }
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) j = {};
  if (!j.provider || typeof j.provider !== 'object' || Array.isArray(j.provider)) j.provider = {};
  const prior = j.provider[providerId] && typeof j.provider[providerId] === 'object' ? j.provider[providerId] : {};
  const models = prior.models && typeof prior.models === 'object' && !Array.isArray(prior.models) ? { ...prior.models } : {};
  models[id] = { ...(models[id] || {}), name: models[id]?.name || id };
  j.provider[providerId] = {
    ...prior,
    npm: provider.wireApi === 'responses' ? '@ai-sdk/openai' : '@ai-sdk/openai-compatible',
    name: prior.name || provider.label || providerId,
    options: {
      ...(prior.options || {}),
      baseURL: cfg.baseUrl(provider),
      apiKey: `{env:${scopedBindingKeyEnvName(provider) || cfg.envKey}}`
    },
    models
  };
  j.model = `${providerId}/${id}`;
  if (!j.$schema) j.$schema = 'https://opencode.ai/config.json';
  return { file: path.join(home, '.config', 'opencode', 'opencode.json'), after: JSON.stringify(j, null, 2) + '\n', kind: 'opencode config' };
}

// Cline's provider ids are its own vocabulary. Custom OpenAI-compatible
// endpoints are registered as `openai-native` with a base URL; the key is kept
// by Cline's own auth store, so a binding updates provider/model/baseUrl and
// preserves an existing apiKey.
const CLINE_PROVIDER_IDS = {
  openai: 'openai',
  'custom-openai': 'openai-native',
  'opencode-go': 'openai-native',
  sumopod: 'openai-native',
  openrouter: 'openrouter',
  anthropic: 'anthropic'
};

export function clineProviderId(provider) {
  const id = CLINE_PROVIDER_IDS[String((provider && provider.kind) || '')];
  if (!id) throw new Error(`cline has no provider mapping for "${provider && provider.kind}"`);
  return id;
}

function clineBaseUrl(provider) {
  if (['openai', 'openrouter', 'anthropic'].includes(provider.kind)) return '';
  return canonicalEndpoint(provider.kind, provider.endpoint || provider.baseUrl || kindMeta(provider.kind).baseUrl);
}

function clineEnvKey(kind) {
  return {
    openai: 'OPENAI_API_KEY',
    'custom-openai': 'OPENAI_API_KEY',
    'opencode-go': 'OPENAI_API_KEY',
    sumopod: 'OPENAI_API_KEY',
    openrouter: 'OPENROUTER_API_KEY',
    anthropic: 'ANTHROPIC_API_KEY'
  }[kind] || '';
}

export function clineConfig(raw, provider, { model = '', home = process.env.HOME } = {}) {
  const id = clineProviderId(provider);
  const modelId = String(model || '').trim();
  if (!modelId) throw new Error('a model is required for the Cline provider binding');
  let j = {};
  if (raw) {
    try { j = JSON.parse(raw); } catch { throw new Error('cline providers.json is not valid JSON; refusing to rewrite it'); }
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) j = {};
  if (!j.providers || typeof j.providers !== 'object' || Array.isArray(j.providers)) j.providers = {};
  const prior = j.providers[id] && typeof j.providers[id] === 'object' ? j.providers[id] : {};
  const priorSettings = prior.settings && typeof prior.settings === 'object' ? prior.settings : {};
  const baseUrl = clineBaseUrl(provider);
  j.providers[id] = {
    ...prior,
    settings: {
      ...priorSettings, // preserves apiKey written by `cline auth`
      provider: id,
      model: modelId,
      ...(baseUrl ? { baseUrl } : {})
    },
    tokenSource: prior.tokenSource || 'manual'
  };
  j.version = Number.isFinite(j.version) ? j.version : 1;
  j.modes = j.modes && typeof j.modes === 'object' && !Array.isArray(j.modes) ? j.modes : {};
  j.lastUsedProvider = id;
  return { file: path.join(home, '.cline', 'data', 'settings', 'providers.json'), after: JSON.stringify(j, null, 2) + '\n', kind: 'cline provider config' };
}

// dsh compares its endpoint with the kind default. The Settings form prefill
// can come back with a different host case or an explicit default port
// (`https://API.DEEPSEEK.COM`, `https://api.deepseek.com:443/`), and
// `canonicalEndpoint` returns the given text unchanged for those, so the
// final comparison uses URL's own normalization: the host is lowercased and
// a scheme's default port is dropped. The normalized `URL.href`s (trailing
// slashes removed) are compared whole, so a query or fragment difference
// counts as different — an endpoint that differs from the kind default only
// by a query is still an override. Unparseable input falls back to the
// trimmed string comparison. Other kinds keep comparing through
// `canonicalEndpoint` alone. `envFileContent` reuses this to decide whether
// a preserved endpoint line is the stale kind default or an operator value.
export function sameEndpoint(a, b) {
  const ta = String(a || '').trim().replace(/\/+$/, '');
  const tb = String(b || '').trim().replace(/\/+$/, '');
  if (ta === tb) return true;
  try {
    return new URL(ta).href.replace(/\/+$/, '') === new URL(tb).href.replace(/\/+$/, '');
  } catch { return false; }
}

// The endpoint a dsh-style adapter treats as "no override": the kind's own
// default. `providerEnv` compares against it and exports nothing when the
// configured endpoint matches; `providerEnvExportInfo` records the same pair
// as `defaultOnly` so a preserved line for that variable is dropped only when
// its value is exactly this default.
export function kindDefaultEndpoint(kind) {
  const meta = kindMeta(kind);
  return canonicalEndpoint(kind, meta.endpointDefault || meta.baseUrl || '');
}

export function azureOpenAIResourceRoot(endpoint) {
  return String(endpoint || '').replace(/\/+$/, '').replace(/\/openai(\/v1)?$/, '');
}

export function providerEnv(provider, { keyFile = '', keyValue = '', model = '', agentId = '' } = {}) {
  const out = {};
  const meta = kindMeta(provider.kind);
  if (agentId === 'aider' && provider.kind === 'azure-foundry') {
    const base = foundryBaseUrl(provider.endpoint || provider.baseUrl);
    if (keyValue) out.OPENAI_API_KEY = keyValue;
    else if (keyFile) out.OPENAI_API_KEY = `$(cat "${keyFile}" 2>/dev/null)`;
    out.OPENAI_API_BASE = base;
    out.OPENAI_BASE_URL = base;
    return out;
  }
  // Qwen Code consumes one OpenAI-compatible triple from the environment; the
  // kind-specific names (OPENROUTER_HOST, SUMOPOD_BASE_URL, …) are not read.
  if (agentId === 'qwen') {
    const base = canonicalEndpoint(provider.kind, provider.endpoint || provider.baseUrl || meta.baseUrl || meta.endpointDefault);
    if (base) out.OPENAI_BASE_URL = base;
    if (keyValue) out.OPENAI_API_KEY = keyValue;
    else if (keyFile) out.OPENAI_API_KEY = `$(cat "${keyFile}" 2>/dev/null)`;
    if (model) out.OPENAI_MODEL = model;
    return out;
  }
  // dsh (headless profile) reads a DeepSeek binding from the environment. The
  // kind's default base URL is not written: dsh has its own built-in endpoint,
  // and overriding it with the bare host breaks every request with HTTP_404
  // (DSH1b). The Settings form prefills the kind default, so a cleared field
  // can come back as that default — with or without a trailing slash it is
  // canonicalized away and exports nothing, the same "override only" rule
  // CodeBuddy's tencent kind follows.
  if (agentId === 'dsh') {
    const base = provider.endpoint || provider.baseUrl
      ? canonicalEndpoint(provider.kind, provider.endpoint || provider.baseUrl)
      : '';
    const builtIn = kindDefaultEndpoint(provider.kind);
    if (base && !sameEndpoint(base, builtIn)) out[providerEndpointKey(provider)] = base;
    if (keyValue) out[providerEnvKey(provider)] = keyValue;
    else if (keyFile) out[providerEnvKey(provider)] = `$(cat "${keyFile}" 2>/dev/null)`;
    return out;
  }
  let endpoint = provider.kind === 'azure-foundry'
    ? foundryGooseEndpoint(provider.endpoint || provider.baseUrl)
    : canonicalEndpoint(provider.kind, provider.endpoint || provider.baseUrl || meta.baseUrl);
  if (provider.kind === 'azure-openai') endpoint = azureOpenAIResourceRoot(endpoint);
  if (endpoint) out[providerEndpointKey(provider)] = endpoint;
  if (keyValue || keyFile) {
    const scoped = agentId === 'codex' || agentId === 'opencode' ? scopedBindingKeyEnvName(provider) : '';
    out[scoped || providerEnvKey(provider)] = keyValue || `$(cat "${keyFile}" 2>/dev/null)`;
  }
  if (provider.kind === 'azure-foundry' && model) out.AZURE_FOUNDRY_MODEL = model;
  if (provider.apiVersion && !isV1Endpoint(provider.endpoint)) {
    if (provider.kind === 'azure-foundry') out.AZURE_FOUNDRY_API_VERSION = provider.apiVersion;
    if (provider.kind === 'azure-openai') out.AZURE_OPENAI_API_VERSION = provider.apiVersion;
  }
  const deployment = provider.deployment || (provider.models && provider.models[0] && provider.models[0].deployment);
  if (provider.kind === 'azure-openai' && deployment) out.AZURE_OPENAI_DEPLOYMENT_NAME = deployment;
  // Pi's native azure provider uses the AZURE_OPENAI_* names. Each Azure
  // Foundry resource is its own pi provider whose baseUrl lives in that
  // resource's models.json entry, and Pi 1.10.0 gives a shared
  // AZURE_OPENAI_BASE_URL environment variable precedence over the selected
  // provider's baseUrl — with two resources that sent one resource's key to
  // the other's endpoint. A resource-keyed launch therefore exports only the
  // per-resource key variable and never the shared URL; a provider whose
  // endpoint names no resource keeps the shared names.
  if (agentId === 'pi' && provider.kind === 'azure-foundry') {
    const keyEnv = piAzureKeyEnvName(provider);
    if (keyEnv) {
      if (keyValue) out[keyEnv] = keyValue;
      else if (keyFile) out[keyEnv] = `$(cat "${keyFile}" 2>/dev/null)`;
    } else {
      const root = foundryGooseEndpoint(provider.endpoint || provider.baseUrl);
      if (root) out.AZURE_OPENAI_BASE_URL = root;
      if (keyValue) out.AZURE_OPENAI_API_KEY = keyValue;
      else if (keyFile) out.AZURE_OPENAI_API_KEY = `$(cat "${keyFile}" 2>/dev/null)`;
    }
    if (provider.apiVersion) out.AZURE_OPENAI_API_VERSION = provider.apiVersion;
  }
  // Cline reads its provider keys from the same env names its README documents.
  if (agentId === 'cline') {
    const keyName = clineEnvKey(provider.kind);
    if (keyName) {
      if (keyValue) out[keyName] = keyValue;
      else if (keyFile) out[keyName] = `$(cat "${keyFile}" 2>/dev/null)`;
    }
  }
  return out;
}

export function providerFlags(agentId, provider) {
  if (agentId === 'codex' && provider && provider !== 'native') return ['--profile', codexProfileSlug(provider)];
  if (agentId === 'cline' && provider && provider !== 'native') return ['-P', clineProviderId(provider)];
  return [];
}

// The model flag value the launcher passes for a bound provider. OpenCode
// selects its config entry as `<provider id>/<model>`; pi selects a
// resource-keyed Azure provider the same way (`azure-<resource>/<model>`),
// because the bare deployment id cannot say which resource's models.json
// entry to run. Aider uses the OpenAI route to avoid Azure deployment paths.
export function agentModelFlag(agentId, provider, model) {
  const id = String(model || '').trim();
  if (!id || !provider || provider === 'native') return id;
  if (agentId === 'aider' && provider.kind === 'azure-foundry') {
    return id.startsWith('openai/') ? id : 'openai/' + id;
  }
  if (agentId === 'opencode') return `${provider.id || provider.kind}/${id}`;
  if (agentId === 'pi' && provider.kind === 'azure-foundry' && piAzureProviderKey(provider)) {
    return `${piAzureProviderKey(provider)}/${id}`;
  }
  return id;
}

const aiderOverrides = new Set([
  'AZURE_API_BASE', 'AZURE_API_VERSION', 'AZURE_API_KEY',
  'OPENAI_API_BASE', 'OPENAI_BASE_URL', 'OPENAI_API_KEY'
]);

// Aider applies set-env after launch. Drop only conflicting assignments from
// a top-level block list, retaining original line endings and operator comments.
export function aiderConfig(raw, provider, { home = process.env.HOME } = {}) {
  const lines = q(raw).split(/(?<=\n)/);
  const start = lines.findIndex(line => /^set-env:\s*(?:#.*)?\s*$/.test(line));
  if (start !== -1 && provider?.kind === 'azure-foundry') {
    let indent;
    let kept = false;
    for (let i = start + 1; i < lines.length; i++) {
      const line = lines[i];
      if (isSkippable(line)) continue;
      const item = /^( *)-\s+['"]?(?:(\w+)=)?/.exec(line);
      if (!item || (indent !== undefined && item[1].length !== indent)) break;
      indent = item[1].length;
      if (aiderOverrides.has(item[2])) {
        lines[i] = '';
      } else {
        kept = true;
      }
    }
    if (indent !== undefined && !kept) lines[start] = '';
  }
  return { file: path.join(home, '.aider.conf.yml'), after: lines.join(''), kind: 'aider config' };
}

// Returns a file change or null. A binding with no writer is still recorded,
// but Apply will report it as manual instead of pretending to configure it.
export function providerConfigChange(agentId, provider, { model = '', home = process.env.HOME, readFile = read } = {}) {
  if (agentId === 'codex') {
    const change = codexProfile(provider, { model, home });
    const before = readFile(change.file) || '';
    return { ...change, before };
  }
  if (agentId === 'aider') {
    const before = readFile(path.join(home, '.aider.conf.yml')) || '';
    return { ...aiderConfig(before, provider, { model, home }), before };
  }
  if (agentId === 'goose') {
    const file = path.join(home, '.config', 'goose', 'config.yaml');
    const before = readFile(file) || '';
    const change = gooseConfig(before, provider, { model, home });
    return { ...change, file, before };
  }
  if (agentId === 'pi') {
    const file = path.join(home, '.pi', 'agent', 'settings.json');
    const before = readFile(file) || '';
    const change = piSettings(before, provider, { model });
    return { ...change, file, before };
  }
  if (agentId === 'opencode') {
    const file = path.join(home, '.config', 'opencode', 'opencode.json');
    const before = readFile(file) || '';
    const change = opencodeConfig(before, provider, { model, home });
    return { ...change, file, before };
  }
  if (agentId === 'cline') {
    const file = path.join(home, '.cline', 'data', 'settings', 'providers.json');
    const before = readFile(file) || '';
    const change = clineConfig(before, provider, { model, home });
    return { ...change, file, before };
  }
  return null;
}

// Some agents own more than one file. Pi writes settings.json plus models.json
// for the native azure provider; OpenCode writes one config.
export function providerConfigChanges(agentId, provider, { model = '', home = process.env.HOME, readFile = read } = {}) {
  if (agentId === 'pi') {
    const settingsFile = path.join(home, '.pi', 'agent', 'settings.json');
    const before = readFile(settingsFile) || '';
    const out = [{ ...piSettings(before, provider, { model }), file: settingsFile, before }];
    if (provider.kind === 'azure-foundry') {
      const modelsFile = path.join(home, '.pi', 'agent', 'models.json');
      const mBefore = readFile(modelsFile) || '';
      out.push({ ...piModels(mBefore, provider, { model, home }), file: modelsFile, before: mBefore });
    }
    return out;
  }
  if (agentId === 'opencode') return [providerConfigChange(agentId, provider, { model, home, readFile })];
  const one = providerConfigChange(agentId, provider, { model, home, readFile });
  return one ? [one] : [];
}

// Renderers only read the supplied target's files; applying changes is the caller's job.
for (const adapter of Object.values(ADAPTERS)) {
  adapter.managed = adapter.id !== 'qwen' && adapter.id !== 'dsh';
  adapter.reason = adapter.managed ? null : 'env-only adapter; configuration is app-managed';
  adapter.render = ({ provider, model, target, fs: fileSystem = fs }) => {
    if (!adapter.managed || !provider || provider === 'native' || provider.kind === 'native') {
      const changes = [];
      Object.defineProperty(changes, 'reason', { value: adapter.reason || 'native app-managed provider' });
      return changes;
    }
    if (!target || !path.isAbsolute(target.home || '')) throw new Error('target home must be absolute');
    const selected = typeof model === 'object' && model ? model : null;
    const effective = selected?.wireApi ? { ...provider, wireApi: selected.wireApi } : provider;
    const readFile = (file) => {
      try { return fileSystem.readFileSync(file, 'utf8'); }
      catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    };
    return providerConfigChanges(adapter.id, effective, {
      model: selected ? selected.deployment || selected.id : model || '', home: target.home, readFile
    }).map((change) => ({ ...change,
      hash: createHash('sha256').update(change.before).digest('hex') }));
  };
}
