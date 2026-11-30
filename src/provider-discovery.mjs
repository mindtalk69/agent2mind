import { foundryBaseUrl, foundryEndpointKind, isV1Endpoint, kindMeta, canonicalEndpoint } from './provider-kinds.mjs';
import { fetchWithAuth } from './provider-http.mjs';

const clean = (v) => String(v == null ? '' : v).trim();

function endpointFor(provider, key) {
  const kind = provider.kind;
  const base = canonicalEndpoint(kind, clean(provider.endpoint || provider.baseUrl)).replace(/\/+$/, '');
  const version = clean(provider.apiVersion);
  const v1 = isV1Endpoint(base);
  switch (kind) {
    case 'azure-foundry':
      if (!base) throw new Error('endpoint is required to list Foundry deployments');
      if (foundryEndpointKind(base) === 'project') {
        return `${base}/deployments?api-version=${encodeURIComponent(version || 'v1')}`;
      }
      return foundryBaseUrl(base) + '/models';
    case 'azure-openai': {
      if (!base) throw new Error('endpoint is required to list Azure OpenAI deployments');
      if (v1) return base + '/models';
      const root = base.endsWith('/openai') ? base : base + '/openai';
      return `${root}/deployments?api-version=${encodeURIComponent(version || '2024-10-21')}`;
    }
    case 'openai': return (base || 'https://api.openai.com/v1') + '/models';
    case 'openrouter': return 'https://openrouter.ai/api/v1/models';
    case 'anthropic': return 'https://api.anthropic.com/v1/models';
    case 'opencode-go': {
      // Inference lives under /openai/v1; the models list is one level up.
      const root = (base || 'https://opencode.ai/inference/go/openai/v1')
        .replace(/\/openai\/v1\/?$/, '/v1')
        .replace(/\/+$/, '');
      return (root.endsWith('/v1') ? root : root + '/v1') + '/models';
    }
    case 'sumopod':
      return (base || 'https://ai.sumopod.com/v1') + '/models';
    case 'qwen':
      // Workspace- and region-specific: there is no safe default to guess.
      if (!base) throw new Error('endpoint is required to list Model Studio models; use the actual workspace-compatible base URL, not the {WorkspaceId} template');
      return base + '/models';
    case 'zai':
    case 'kimi':
    case 'deepseek':
    case 'gemini':
    case 'copilot':
    case 'jev':
      return (base || kindMeta(kind).endpointDefault) + '/models';
    case 'tencent':
    case 'workbuddy':
    case 'codebuddy':
      // Never called with a Tencent Token Plan key (terms: supported AI tools only).
      // workbuddy/codebuddy are the old kind names; KIND_ALIASES maps both to tencent.
      throw new Error('no model discovery for Tencent: its keys may only be used inside supported AI tools; codebuddy --help lists the models');
    case 'custom-openai':
      if (!base) throw new Error('endpoint is required to list models');
      return base + '/models';
    default:
      throw new Error(`no model discovery for provider kind "${kind}"`);
  }
}

// `/openai/v1/models` on an Azure resource is the whole deployable *catalog*,
// not what the operator deployed. The data-plane deployments list (only the
// 2022-12-01 api-version still serves it) returns just the deployments:
// `{data:[{id:<deployment>, model:<base model>, status}]}`. Project endpoints
// already list deployments; MaaS endpoints have no such list.
const DEPLOYMENTS_API_VERSION = '2022-12-01';
function deploymentListUrl(provider) {
  const base = clean(provider.endpoint || provider.baseUrl).replace(/\/+$/, '');
  if (!base) return null;
  if (provider.kind === 'azure-foundry' && foundryEndpointKind(base) !== 'resource') return null;
  if (provider.kind !== 'azure-foundry' && provider.kind !== 'azure-openai') return null;
  const root = base.replace(/\/openai(\/v1)?$/, '');
  return `${root}/openai/deployments?api-version=${DEPLOYMENTS_API_VERSION}`;
}

const deployed = (row) => !row || !row.status || String(row.status).toLowerCase() === 'succeeded';

function modelRows(body) {
  const rows = Array.isArray(body)
    ? body
    : Array.isArray(body && body.data) ? body.data
    : Array.isArray(body && body.models) ? body.models
    : Array.isArray(body && body.deployments) ? body.deployments
    : [];
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = clean(row.id || row.name || row.deployment);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const deployment = clean(row.name || row.deployment || row.id);
    const label = clean(
      (row.properties && row.properties.model && row.properties.model.name)
      || (row.model && row.model.name)
      || row.model
      || row.display_name
      || row.name
      || id
    );
    out.push({
      id,
      ...(deployment && deployment !== id ? { deployment } : {}),
      ...(label && label !== id ? { label } : {})
    });
  }
  return out;
}

// List deployments/models with the operator's key. This is read-only and never
// returns the key. The dashboard uses it to fill the model picker instead of
// asking the operator to type Azure deployment names.
export async function discoverProviderModels(provider, key, { fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  const kind = clean(provider && provider.kind);
  const meta = kindMeta(kind);
  const value = clean(key);
  if (!value && meta.authModes.includes('api-key')) throw new Error('API key is required to fetch models');
  const url = endpointFor(provider, value);
  const listUrl = deploymentListUrl(provider);
  if (listUrl) {
    let dep = null;
    try { dep = await fetchWithAuth(listUrl, kind, value, { fetchImpl, timeoutMs }); } catch {}
    if (dep && (dep.status === 401 || dep.status === 403)) {
      return { ok: false, error: `http_${dep.status}`, status: dep.status, endpoint: listUrl, hint: 'key rejected; tried api-key and Bearer. Check the key, resource and endpoint region.' };
    }
    if (dep && dep.ok) {
      let depBody = null;
      try { depBody = await dep.json(); } catch {}
      const rows = Array.isArray(depBody && depBody.data) ? depBody.data.filter(deployed) : [];
      const models = modelRows(rows);
      if (models.length) return { ok: true, count: models.length, models, endpoint: listUrl, source: 'deployments' };
    }
    // Not served (404) or empty: fall through to the catalog, and say so.
  }
  let res;
  try {
    if (kind === 'openrouter') {
      // /models is public, so validate the key against /key first.
      const check = await fetchWithAuth('https://openrouter.ai/api/v1/key', kind, value, { fetchImpl, timeoutMs });
      if (!check.ok) return { ok: false, error: `http_${check.status}`, status: check.status, endpoint: 'https://openrouter.ai/api/v1/key' };
    }
    res = await fetchWithAuth(url, kind, value, { fetchImpl, timeoutMs });
  } catch (e) {
    return { ok: false, error: 'api_unreachable', detail: String((e && e.message) || e), endpoint: url };
  }
  let body = null;
  try { body = await res.json(); } catch {}
  if (!res.ok) {
    const model = (provider.models && provider.models[0] && provider.models[0].id) || provider.deployment || '';
    if ((res.status === 404 || res.status === 405) && kind === 'azure-foundry' && model) {
      const fallbackUrl = foundryBaseUrl(provider.endpoint || provider.baseUrl) + '/responses';
      let fallback = null;
      try {
        fallback = await fetchWithAuth(fallbackUrl, kind, value, {
          fetchImpl, timeoutMs, method: 'POST',
          body: JSON.stringify({ model, input: 'ping', max_output_tokens: 16 })
        });
      } catch {}
      if (fallback && fallback.ok) {
        return { ok: true, count: 1, models: [{ id: model }], endpoint: fallbackUrl, source: 'responses', note: 'validated with a minimal (16-token) responses call' };
      }
    }
    const hint = res.status === 401 || res.status === 403
      ? 'key rejected; tried api-key and Bearer. Check the key, resource and endpoint region.'
      : res.status === 404 || res.status === 405
        ? 'this endpoint does not expose a deployment/model list; type the deployment name from the portal.'
        : null;
    return { ok: false, error: `http_${res.status}`, status: res.status, endpoint: url, ...(hint ? { hint } : {}) };
  }
  const models = modelRows(body);
  if (listUrl) {
    return { ok: true, count: models.length, models, endpoint: url, source: 'catalog', note: 'this endpoint lists every deployable model, not only your deployments; tick the ones you deployed' };
  }
  return { ok: true, count: models.length, models, endpoint: url, source: kind };
}
