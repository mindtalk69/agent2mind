import fs from 'node:fs';
import { assessH2o } from './h2o-decision.mjs';
import { assessMai } from './mai-decision.mjs';
import { checkDecision, DEFAULT_JEV_MODEL, redactKey } from './jev.mjs';
import { loadRoles, roleConfig } from './role-config.mjs';
import { resolveDecisionProfile, validateDecisionProfile } from './decision-profile.mjs';
import * as PR from './provider-registry.mjs';
import { readProviderKey } from './provider-vault.mjs';

// Probability and confidence describe different evidence; neither supplies the other.
export const nullableScore = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;

// Any evidence object with a capabilitySnapshot key is judged by the snapshot and its candidates,
// whatever other keys it carries. Routing and failure-advice both spread jevEvidence with lane facts.
// A null/empty snapshot, or no registered candidate, cannot support a JEV verdict; MS Decision
// (or unavailable) is the honest answer.
function capabilityEvidenceGap(evidence) {
  if (!evidence || typeof evidence !== 'object' || !('capabilitySnapshot' in evidence)) return null;
  const rows = Array.isArray(evidence.candidates) ? evidence.candidates : [];
  const registered = rows.some((row) => row && row.registered === true);
  const snapshot = evidence.capabilitySnapshot;
  const missing = snapshot == null || snapshot === '';
  if (!missing && registered) return null;
  return { ok: false, error: 'no_evidence', detail: `no capability evidence for JEV (snapshot ${missing ? 'missing' : snapshot}, registered candidates 0)` };
}

const withMsRole = (config) => {
  if (config.role !== undefined) return config;
  try { return { ...config, role: roleConfig(loadRoles().roles, 'ms-decision') }; } catch { return config; }
};

function readKeyFile(file) {
  if (!file) return null;
  try { return fs.readFileSync(file, 'utf8').trim(); }
  catch { return null; }
}

function layaOptions(provider, { endpoint, keyFile } = {}) {
  if (provider === 'laya-local') return {
    provider,
    endpoint: endpoint || process.env.LAYA_ENDPOINT || 'http://127.0.0.1:8765/v1/systemone',
    keyRequired: false,
    confidenceField: 'x_jev_confidence',
    key: readKeyFile(keyFile)
  };
  return {
    provider,
    endpoint: endpoint || 'https://api.typesafe.ai/v1/systemone',
    keyRequired: true,
    key: readKeyFile(keyFile || process.env.LAYA_KEY_FILE)
  };
}

export function jevOptions({ provider: id, endpoint, keyFile, model } = {}, readKey = readProviderKey) {
  if (id === undefined) return model === undefined ? undefined : { model };
  const provider = PR.loadProviders().providers.find((entry) => entry?.id === id);
  const unavailable = (error, detail) => ({ error, detail: `JEV provider "${id}" ${detail}` });
  if (!provider) return unavailable('provider_not_found', 'is not registered');
  if (provider.enabled === false) return unavailable('provider_disabled', 'is disabled');
  if (!['jev', 'sumopod'].includes(provider.kind)) return unavailable('unsupported_provider', 'has an unsupported kind (expected jev or sumopod)');
  if (!endpoint) {
    const base = typeof provider.endpoint === 'string' && URL.canParse(provider.endpoint)
      ? new URL(provider.endpoint) : null;
    if (!base || !['http:', 'https:'].includes(base.protocol)) {
      return unavailable('invalid_endpoint', 'has no valid HTTP(S) endpoint');
    }
    base.pathname = base.pathname.replace(/\/+$/, '') + '/systemone';
    endpoint = base.href;
  }
  let key;
  try { key = keyFile ? readKeyFile(keyFile) : readKey(id); }
  catch { /* An unreadable vault entry follows the missing-key path. */ }
  if (!key) return unavailable('no_api_key', keyFile ? 'key file is missing or unreadable' : 'vault key is missing or unreadable');
  return { endpoint, key, keyRequired: true, confidenceField: 'confidence', model: model ?? DEFAULT_JEV_MODEL };
}

export function profileJevOptions(roles, readKey) {
  const profile = resolveDecisionProfile(undefined, roles);
  if (!profile.ok || (profile.provider !== 'jev' && !profile.fallback.includes('jev'))) return undefined;
  return jevOptions(profile.options, readKey);
}

async function assessJevRoute(input, config, route, profileOptions) {
  const laya = route !== 'jev';
  let result = capabilityEvidenceGap(input.evidence);
  let options;
  if (!result) {
    options = laya ? layaOptions(route, profileOptions) : jevOptions(profileOptions, config.readProviderKey);
    if (options?.error) result = { ok: false, error: options.error, detail: options.detail };
    else {
      const check = config.checkDecision || checkDecision;
      try { result = options ? await check(input, options) : await check(input); }
      catch (error) { result = { ok: false, error: 'api_error', detail: String(error?.message || error) }; }
      result = redactKey(result, options?.key);
    }
  }
  const outcome = result?.ok && ['accept', 'escalate'].includes(result.verdict) ? result.verdict : 'unavailable';
  const model = laya ? 'laya' : result?.model ?? redactKey(profileOptions?.model ?? DEFAULT_JEV_MODEL, options?.key);
  return {
    ...result, ok: outcome !== 'unavailable', outcome,
    probability: nullableScore(result?.probability), confidence: nullableScore(result?.confidence),
    provider: route, model, via: route,
    detail: typeof result?.detail === 'string' ? result.detail : result?.error || result?.reasons?.join('; ') || outcome,
    fetchedAt: new Date().toISOString()
  };
}

async function assessProfile(input, config) {
  const profile = config.profile;
  const name = profile.name ?? profile.profile ?? profile.providerName ?? 'default';
  const valid = validateDecisionProfile(name, profile);
  if (!valid.ok) return { ok: false, outcome: 'unavailable', error: 'invalid_profile', detail: valid.errors.join('; '), profile: name };
  const run = async (route) => {
    if (route === 'jev' || route === 'laya-local' || route === 'laya-service') return assessJevRoute(input, config, route, profile.options);
    if (route === 'mai-decision') return (config.assessMai || assessMai)(input, withMsRole(config));
    if (route === 'h2o-lightning') return (config.assessH2o || assessH2o)(input, config);
    return { outcome: 'unavailable', detail: `Unknown decision provider ${route}` };
  };
  const attempted = [];
  let primaryFailure;
  let unavailableFallback;
  const routes = config.fallback === false || process.env.A2M_ASSESSOR_FALLBACK === 'off'
    ? [profile.provider] : [profile.provider, ...(profile.fallback || [])];
  for (const route of routes) {
    let result;
    try { result = await run(route); }
    catch (error) { result = { outcome: 'unavailable', detail: String(error?.message || error) }; }
    attempted.push(`${route}: ${result?.detail || result?.error || result?.outcome || 'unavailable'}`);
    const outcome = result?.outcome === 'accept' || result?.outcome === 'escalate' ? result.outcome
      : result?.ok && ['accept', 'escalate'].includes(result.verdict) ? result.verdict : 'unavailable';
    if (outcome === 'unavailable' && route === profile.provider) primaryFailure = result;
    else if (outcome === 'unavailable') unavailableFallback = result;
    if (outcome !== 'unavailable') return { ...result, outcome, decidedBy: route === 'mai-decision' ? 'ms-decision' : route, profile: name, ...(route !== profile.provider ? { fallback: true, primary: { provider: profile.provider, outcome: 'unavailable', detail: attempted[0]?.replace(`${profile.provider}: `, '') } } : {}) };
  }
  const primaryDetail = primaryFailure?.detail || primaryFailure?.error || primaryFailure?.outcome || 'unavailable';
  const fallbackDetail = unavailableFallback?.detail ?? unavailableFallback?.error;
  return {
    ...(primaryFailure || {}), provider: profile.provider, ok: false, outcome: 'unavailable',
    detail: attempted.join('; '),
    ...(fallbackDetail === undefined ? {} : { fallbackDetail }),
    primary: { provider: profile.provider, outcome: 'unavailable', detail: primaryDetail,
      ...(primaryFailure?.error ? { error: primaryFailure.error } : {}) },
    profile: name
  };
}


async function assessWithoutProfile(input = {}, config = {}) {
  const rawProvider = config.provider ?? process.env.A2M_ASSESSOR_PROVIDER ?? 'jev';
  const provider = rawProvider === 'h2o' ? 'h2o-lightning' : rawProvider;
  if (provider === 'mai-decision') return assessMai(input, withMsRole(config));
  if (provider === 'h2o-lightning') return assessH2o(input, config);
  if (provider === 'all' || provider === 'both' || (provider === 'jev' && config.shadow)) {
    // Clear shadow on recursive calls so JEV remains the sole primary.
    const primaryConfig = { ...config, provider: 'jev', shadow: false, fallback: false };
    const names = provider === 'all' ? ['mai-decision', 'h2o-lightning']
      : [typeof config.shadow === 'string' ? config.shadow : 'mai-decision'];
    const [primary, ...results] = await Promise.all([
      assess(input, primaryConfig),
      ...names.map(name => assess(input, { ...config, provider: name, shadow: false }))
    ]);
    return provider === 'all'
      ? { ...primary, shadow: results[0], shadows: Object.fromEntries(names.map((name, i) => [name, results[i]])) }
      : { ...primary, shadow: results[0] };
  }
  if (provider !== 'jev') return { ok: false, error: 'unknown-assessor' };
  const primary = await assessJevRoute(input, config, 'jev');
  if (primary.outcome !== 'unavailable') return { ...primary, decidedBy: 'jev' };
  if (config.fallback === false || process.env.A2M_ASSESSOR_FALLBACK === 'off') return primary;

  let fallbackResult;
  try { fallbackResult = await (config.assessMai || assessMai)(input, withMsRole(config)); }
  catch (error) { fallbackResult = { outcome: 'unavailable', detail: String(error?.message || error) }; }
  const fallbackOutcome = ['accept', 'escalate'].includes(fallbackResult?.outcome)
    ? fallbackResult.outcome : 'unavailable';
  if (fallbackOutcome !== 'unavailable') {
    return {
      ...fallbackResult,
      decidedBy: 'ms-decision', fallback: true,
      primary: {
        provider: 'jev', outcome: 'unavailable', detail: primary.detail,
        ...(primary.error === 'no_evidence' ? { error: primary.error } : {})
      }
    };
  }
  const fallbackDetail = typeof fallbackResult?.detail === 'string'
    ? fallbackResult.detail : fallbackResult?.error || fallbackOutcome;
  return {
    ...primary,
    detail: `JEV: ${primary.detail}; MS Decision: ${fallbackDetail}`,
    fallbackDetail
  };
}

export async function assess(input = {}, config = {}) {
  return config.profile ? assessProfile(input, config) : assessWithoutProfile(input, config);
}

// Rows: { id?, input, primary?, assessments?: { [assessorName]: result } }.
// A caller-owned Map caches by the full input and assessor name; no disk writes.
export async function replay(decisions, assessors, { cache = new Map(), now = Date.now } = {}) {
  const reports = {};
  for (const [name, assessor] of Object.entries(assessors)) {
    const report = { n: 0, accept: 0, escalate: 0, unavailable: 0, compared: 0, agreement: null, disagreements: [], assessments: [] };
    let agreed = 0;
    for (const [index, row] of decisions.entries()) {
      const key = JSON.stringify([name, row.input]);
      let result = row.assessments?.[name] ?? cache.get(key);
      if (!result) {
        try { result = await assessor(row.input); } catch { result = { outcome: 'unavailable', probability: null, confidence: null, detail: 'Assessor failed' }; }
        result = { ...result, fetchedAt: result?.fetchedAt ?? new Date(now()).toISOString() };
        cache.set(key, result);
      }
      const outcome = ['accept', 'escalate', 'unavailable'].includes(result?.outcome) ? result.outcome : 'unavailable';
      report.n += 1; report[outcome] += 1;
      const primary = row.primary?.outcome ?? row.assessments?.jev?.outcome;
      const id = row.id ?? index;
      report.assessments.push({ id, ...result, outcome });
      if (['accept', 'escalate', 'unavailable'].includes(primary)) {
        report.compared += 1;
        if (outcome === primary) agreed += 1; else report.disagreements.push({ id, primary, outcome });
      }
    }
    report.agreement = report.compared ? agreed / report.compared : null;
    reports[name] = report;
  }
  return reports;
}
