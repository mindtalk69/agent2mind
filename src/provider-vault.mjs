import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';
import { backupFile } from './backup.mjs';
import { maskKey } from './keys.mjs';
import { PROVIDER_KINDS, canonicalEndpoint, foundryBaseUrl, foundryEndpointKind, isV1Endpoint } from './provider-kinds.mjs';
import { validateProvider, normalizeProvider } from './provider-registry.mjs';
import { fetchWithAuth } from './provider-http.mjs';

// Provider credentials live outside the repo, one 600-mode file per provider.
// The registry (data/providers.json) only holds non-secret metadata.
const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const ID_RE = /^[a-z][a-z0-9-]{1,31}$/;

export const providerId = (id) => {
  const value = String(id || '').trim().toLowerCase();
  if (!ID_RE.test(value)) throw new Error('provider id must be 2-32 chars: a-z, 0-9 or -');
  return value;
};

export function providerKeyFile(id, { stateDir = P.STATE_DIR } = {}) {
  return path.join(stateDir, 'providers', `${providerId(id)}.key`);
}

export function fingerprint(key) {
  const value = String(key || '');
  if (!value) return '';
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 12);
}

function envValue(name, env) {
  if (!name) return null;
  const value = env && env[name];
  return value ? String(value).trim() : null;
}

// Never return the key itself. The masked value is only for recognition; the
// fingerprint is what two accounts compare to prove they hold the same secret.
export function providerKeyInfo(id, { kind, envKey, stateDir = P.STATE_DIR, env = process.env } = {}) {
  const file = providerKeyFile(id, { stateDir });
  const fromEnv = envValue(envKey, env);
  if (fromEnv) {
    return { found: true, masked: maskKey(fromEnv), fingerprint: fingerprint(fromEnv), source: envKey + ' environment', file, kind: kind || null };
  }
  const raw = read(file);
  if (raw != null && raw.trim()) {
    const key = raw.trim();
    return { found: true, masked: maskKey(key), fingerprint: fingerprint(key), source: file, file, kind: kind || null };
  }
  return { found: false, masked: '', fingerprint: '', source: null, file, kind: kind || null };
}

// Only the dispatch boundary and the live probe should ask for the value.
export function readProviderKey(id, { envKey, stateDir = P.STATE_DIR, env = process.env } = {}) {
  const fromEnv = envValue(envKey, env);
  if (fromEnv) return fromEnv;
  const raw = read(providerKeyFile(id, { stateDir }));
  return raw != null && raw.trim() ? raw.trim() : null;
}

export function validateProviderKey(raw) {
  const key = String(raw || '').trim();
  if (!key) throw new Error('key is required');
  if (key.length < 8 || key.length > 512) throw new Error('key length is outside 8-512 characters');
  if (/[\s\r\n]/.test(key)) throw new Error('key must not contain whitespace or newlines');
  return key;
}

export function saveProviderKey(id, raw, { stateDir = P.STATE_DIR } = {}) {
  const key = validateProviderKey(raw);
  const file = providerKeyFile(id, { stateDir });
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const backup = backupFile(file);
  fs.writeFileSync(file, key + '\n', { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return { file, backup, masked: maskKey(key), fingerprint: fingerprint(key) };
}

export function removeProviderKey(id, { stateDir = P.STATE_DIR } = {}) {
  const file = providerKeyFile(id, { stateDir });
  let removed = false;
  try { fs.unlinkSync(file); removed = true; } catch {}
  return { file, removed };
}

// Tencent Token Plan (CodeBuddy Pro) keys may be used only inside supported AI tools, never by API calls from
// scripts or app backends (https://www.tencentcloud.com/document/product/1300/81315), so agent2mind never
// calls an endpoint with one; the codebuddy CLI is the only consumer.
// Kinds whose keys agent2mind stores for a CLI but never sends anywhere itself.
// tencent is the current kind; workbuddy/codebuddy are its old names (see KIND_ALIASES), covered raw.
export const neverProbed = (kind) => kind === 'tencent' || kind === 'workbuddy' || kind === 'codebuddy';
const TENCENT_NO_PROBE = 'not tested: Tencent Token Plan keys may only be used inside supported AI tools, so agent2mind never calls the endpoint with them; the codebuddy CLI uses the key';

function probeUrl(provider) {
  if (neverProbed(provider.kind)) throw new Error(TENCENT_NO_PROBE);
  let base = canonicalEndpoint(provider.kind, provider.endpoint || provider.baseUrl || PROVIDER_KINDS[provider.kind]?.endpointDefault || '').replace(/\/+$/, '');
  if (!base && provider.kind === 'openai') base = 'https://api.openai.com/v1';
  if (!base && provider.kind === 'openrouter') base = 'https://openrouter.ai/api/v1';
  const version = String(provider.apiVersion || '').trim();
  if (!base) throw new Error('endpoint is required for a live test');
  switch (provider.kind) {
    case 'azure-foundry': {
      // Project endpoints expose deployment discovery at /deployments. A
      // resource/MaaS endpoint uses the OpenAI-compatible v1 surface at
      // /openai/v1 and has no deployment list; /models is the closest probe.
      if (foundryEndpointKind(base) === 'project') {
        const url = base + '/deployments';
        return version ? `${url}?api-version=${encodeURIComponent(version)}` : `${url}?api-version=v1`;
      }
      return foundryBaseUrl(base) + '/models';
    }
    case 'azure-openai': {
      if (isV1Endpoint(base)) return base + '/models';
      const url = (base.endsWith('/openai') ? base : base + '/openai') + '/models';
      return version ? `${url}?api-version=${encodeURIComponent(version)}` : url;
    }
    case 'openrouter': return 'https://openrouter.ai/api/v1/key';
    case 'anthropic': return 'https://api.anthropic.com/v1/models';
    case 'opencode-go': return provider.modelsUrl || 'https://opencode.ai/inference/go/v1/models';
    case 'sumopod': return (base || 'https://ai.sumopod.com/v1') + '/models';
    // The six catalog kinds are OpenAI-compatible; base already falls back to
    // the kind's endpointDefault above, which qwen intentionally does not have.
    case 'qwen':
    case 'zai':
    case 'kimi':
    case 'deepseek':
    case 'gemini':
    case 'copilot':
    case 'jev': return base + '/models';
    case 'openai': return base + '/models';
    case 'custom-openai': return base + '/models';
    default: throw new Error(`no live probe for provider kind "${provider.kind}"`);
  }
}

// A read-only credential check. It never prints the key or the response body;
// callers get a status and a short class, which is enough for the form.
export async function testProviderCredential(provider, key, { fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  const value = String(key || '').trim();
  if (!value && !['none', 'azure-cli'].includes(provider.auth?.mode)) return { ok: false, error: 'key is required' };
  if (provider.auth && provider.auth.mode === 'azure-cli') return { ok: true, skipped: 'Azure CLI / Entra auth is app-managed; no key to test', at: new Date().toISOString() };
  let url;
  try { url = probeUrl(provider); } catch (e) { return { ok: false, error: String(e.message || e) }; }
  let res;
  try {
    res = provider.auth?.mode === 'none'
      ? await fetchImpl(url, { method: 'GET', headers: {}, signal: AbortSignal.timeout(timeoutMs) })
      : await fetchWithAuth(url, provider.kind, value, { fetchImpl, timeoutMs });
  } catch (e) {
    return { ok: false, error: 'api_unreachable', detail: String((e && e.message) || e) };
  }
  if (!res.ok) {
    // A Foundry resource /v1 endpoint may not publish /models. If the form
    // already has a deployment name, validate the key with a 1-token Responses
    // call instead, exactly like the OpenAI SDK sample.
    const model = (provider.models && provider.models[0] && provider.models[0].id) || provider.deployment || '';
    if ((res.status === 404 || res.status === 405) && provider.kind === 'azure-foundry' && model) {
      const fallbackUrl = foundryBaseUrl(provider.endpoint || provider.baseUrl) + '/responses';
      let fallback = null;
      try {
        fallback = await fetchWithAuth(fallbackUrl, provider.kind, value, {
          fetchImpl, timeoutMs, method: 'POST',
          body: JSON.stringify({ model, input: 'ping', max_output_tokens: 16 })
        });
      } catch {}
      if (fallback && fallback.ok) {
        return { ok: true, status: fallback.status, endpoint: fallbackUrl, method: 'responses', at: new Date().toISOString() };
      }
    }
    const hint = res.status === 401 || res.status === 403
      ? 'key rejected; tried api-key and Bearer. Check the key, resource and endpoint region.'
      : res.status === 404 || res.status === 405
        ? 'this endpoint does not expose a model/deployment list; type the deployment name and retry.'
        : null;
    return { ok: false, error: `http_${res.status}`, status: res.status, endpoint: url, ...(hint ? { hint } : {}), at: new Date().toISOString() };
  }
  return { ok: true, status: res.status, endpoint: url, at: new Date().toISOString() };
}

// Registration checks never persist credentials or return response bodies/secrets.
export async function validateProviderRegistration(provider, { key = '', method = 'api-key', stateDir = P.STATE_DIR, env = process.env, fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  const validatedAt = new Date().toISOString();
  const result = (ok, detail, probe) => ({ ok, valid: ok, status: ok ? 'accepted' : 'invalid', method, detail, ...(probe ? { probe } : {}), validatedAt });
  const errors = validateProvider(provider);
  if (!['api-key', 'cli', 'browser', 'endpoint'].includes(method)) errors.push('Unknown registration method');
  if (errors.length) return result(false, errors.join('; '));
  provider = normalizeProvider(provider);
  const secret = String(key || '').trim() || readProviderKey(provider.id || provider.kind, { envKey: provider.auth?.envKey, stateDir, env }) || '';
  if (method === 'cli' && provider.auth?.mode === 'azure-cli') {
    return result(true, 'Azure CLI / Entra authentication selected (app-managed)');
  }
  if (method === 'endpoint' && !secret && provider.auth?.mode === 'none') {
    // Structural validation above requires a credential-free http(s) endpoint.
    return result(true, 'Endpoint URL validated');
  }
  // Tencent Token Plan keys are never sent to an endpoint (TENCENT_NO_PROBE): registration checks that a key
  // is present and stores it for the codebuddy CLI, and says plainly that it was not tested.
  if (neverProbed(provider.kind)) {
    return secret
      ? result(true, 'Key present; it is saved for the codebuddy CLI next and is not tested against an endpoint (Tencent Token Plan terms)')
      : result(false, 'key is required');
  }
  const probe = await testProviderCredential(provider, secret, { fetchImpl, timeoutMs });
  return result(probe.ok, probe.ok
    ? method === 'cli' ? 'Vault/env key detected from command shell and verified against endpoint' : 'Credential and endpoint validated'
    : (probe.hint || probe.error || 'Validation failed'), probe);
}
