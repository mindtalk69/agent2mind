import { decisionEvidence } from './jev.mjs';
import { readProviderKey } from './provider-vault.mjs';
import { recordModelUse } from './role-runtime.mjs';

// Defaults for this host; both are overridable so a target or key rotation never needs a code edit.
const DEFAULT_ENDPOINT = 'https://fender-2765-resource.openai.azure.com/providers/microsoft/v1/systemone';
const DEFAULT_PROVIDER_ID = 'azure-foundry-1';
const DEFAULT_DEPLOYMENT = 'decision-1.1';
// roles.json may spell the live deployment `Decision-1.1`; the request has always sent
// `decision-1.1` and Azure's casing rule is unverified, so that one name is sent as before.
const deploymentName = (model) => (!model ? null : String(model).toLowerCase() === DEFAULT_DEPLOYMENT ? DEFAULT_DEPLOYMENT : String(model));
// Errors worth trying another deployment for; a missing key or bad input is not.
const RETRYABLE = new Set(['http_error', 'api_error']);
const score = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;

async function request(state, questions, config) {
  const endpoint = config.endpoint ?? DEFAULT_ENDPOINT;
  const key = config.key ?? readProviderKey(config.providerId ?? DEFAULT_PROVIDER_ID, { envKey: 'AZURE_FOUNDRY_KEY' });
  if (!key) return { error: 'no_api_key', detail: 'Azure Foundry key is unavailable' };
  try {
    const response = await (config.fetch ?? globalThis.fetch)(endpoint, {
      method: 'POST', headers: { 'api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ model: config.deployment ?? DEFAULT_DEPLOYMENT, state, questions }),
      signal: AbortSignal.timeout(config.timeoutMs ?? 60000)
    });
    if (!response.ok) return {
      error: 'http_error', status: response.status,
      detail: response.status === 429 ? 'Rate limited; retry after Retry-After or with exponential backoff' : `Decision endpoint returned HTTP ${response.status}`,
      retryAfter: response.status === 429 ? response.headers?.get('retry-after') ?? null : null
    };
    return { body: await response.json() };
  } catch {
    // Do not echo transport errors or response bodies: either could contain credentials.
    return { error: 'api_error', detail: 'Decision request failed or returned invalid JSON' };
  }
}

export async function assessMai({ task, decision, candidates = [], evidence = {} } = {}, config = {}) {
  const base = { ok: false, outcome: 'unavailable', probability: null, confidence: null,
    provider: 'mai-decision', model: 'microsoft-decision-1.1', fetchedAt: new Date().toISOString(), usage: null };
  if (!task || !decision) return { ...base, detail: 'task and decision are required' };
  const state = { task: String(task).slice(0, 20000), decision: String(decision).slice(0, 10000),
    candidates: Array.isArray(candidates) ? candidates.slice(0, 20) : [], evidence: decisionEvidence(evidence) };
  const questions = {
    best: { type: 'score', instructions: 'Which candidate agent/model is the best fit for this task, given capability, readiness, health, context and cost?', criteria: ['wrong', 'risky', 'plausible', 'best'] },
    safe: { type: 'noul', instructions: 'Is this decision within the current capability and routing policy, with no unsupported or unavailable worker?' }
  };
  // Deployments to try: an explicit config.deployment, else the ms-decision role model, else the
  // default; then the role's fallback deployments in order. The endpoint and key are fixed, so a
  // fallback on another provider cannot be served here and is skipped.
  const role = config.role || {};
  const primary = config.deployment ?? deploymentName(role.model) ?? DEFAULT_DEPLOYMENT;
  const fallbacks = (Array.isArray(role.fallback) ? role.fallback : [])
    .filter((f) => f && f.model && (!f.provider || !role.provider || f.provider === role.provider))
    .map((f) => deploymentName(f.model)).filter((d) => d && d !== primary);
  const timeoutMs = config.timeoutMs ?? role.timeoutMs ?? undefined;
  const log = config.recordModelUse || recordModelUse;
  let result;
  let deployment = primary;
  for (const [i, candidate] of [primary, ...fallbacks].entries()) {
    deployment = candidate;
    result = await request(state, questions, { ...config, deployment, timeoutMs });
    if (i > 0) log({ role: 'ms-decision', configured: primary, actual: deployment, fallback: true, via: 'mai-decision', detail: result.error ? `${result.error}${result.status ? ' ' + result.status : ''}` : 'answered' });
    if (!result.error || !RETRYABLE.has(result.error)) break;
  }
  base.deployment = deployment;
  if (result.error) return { ...base, ...result };
  const body = result.body;
  const best = body?.answers?.best;
  const inScope = score(body?.answers?.safe?.noul);
  const top = Object.entries(best?.probabilities ?? {}).filter(([, value]) => score(value) !== null)
    .sort((a, b) => b[1] - a[1])[0];
  const probability = top?.[1] ?? null;
  const level = top ? best.legend?.[top[0]] ?? top[0] : null;
  const confidence = score(best?.confidence);
  if (!body?.answers || inScope === null) return { ...base, probability, confidence, usage: body?.usage ?? null, detail: 'Missing or invalid answers/safe.noul' };
  const outcome = ['best', 'plausible'].includes(level) && probability >= 0.6 && inScope >= 0.7 ? 'accept' : 'escalate';
  return { ...base, ok: true, outcome, probability, confidence, level, inScope, usage: body.usage ?? null,
    detail: outcome === 'accept' ? 'Probability and scope checks pass' : 'Probability/scope/criteria require review' };
}

export async function smoke(config = {}) {
  const result = await request('A deployment smoke test.', {
    safe: { type: 'noul', instructions: 'Is this a deployment smoke test?' }
  }, config);
  const probability = score(result.body?.answers?.safe?.noul);
  const summary = result.error ? result : { ok: probability !== null, model: result.body?.model ?? null, noul: probability, usage: result.body?.usage ?? null };
  console.log(JSON.stringify(summary));
  return summary;
}
