import fs from 'node:fs';
import { decisionEvidence } from './jev.mjs';

export const H2O_MODEL_ID = 'h2o-lightning-4b-v1.1';
export const H2O_HF_REPO = 'h2oai/h2o-lightning-4b';
export const H2O_HF_COMMIT = '193ad740925b176a3b70a5a13a7cff2f2fadd01e';
const score = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;

export function checkH2oEnv(config = {}) {
  const endpoint = config.endpoint ?? process.env.H2O_DECISION_ENDPOINT ?? process.env.H2O_LIGHTNING_ENDPOINT ?? null;
  const modelPath = config.modelPath ?? process.env.H2O_MODEL_PATH ?? null;
  let modelDownloaded = false;
  try { modelDownloaded = Boolean(modelPath && fs.statSync(modelPath).isDirectory()); }
  catch { /* Missing or inaccessible weights are not download evidence. */ }
  const hasApiKey = Boolean(config.key ?? process.env.H2O_API_KEY);
  const reason = endpoint ? null : modelDownloaded
    ? 'H2O model weights found at H2O_MODEL_PATH, but H2O_DECISION_ENDPOINT is not set (start serve.sh / h2o_lightning_shim.py and set H2O_DECISION_ENDPOINT)'
    : 'H2O optional assessor is not configured: set H2O_DECISION_ENDPOINT (or download h2oai/h2o-lightning-4b to H2O_MODEL_PATH and start the local server)';
  return { ready: Boolean(endpoint), endpoint, modelPath, modelDownloaded, hasApiKey, repo: H2O_HF_REPO, commit: H2O_HF_COMMIT, reason };
}

export async function assessH2o({ task, decision, candidates = [], evidence = {} } = {}, config = {}) {
  const base = { ok: false, outcome: 'unavailable', probability: null, confidence: null,
    provider: 'h2o-lightning', model: config.model ?? process.env.H2O_DECISION_MODEL ?? H2O_MODEL_ID,
    via: 'h2o-lightning', fetchedAt: new Date().toISOString(), usage: null };
  if (!task || !decision) return { ...base, detail: 'task and decision are required' };
  const env = checkH2oEnv(config);
  if (!env.ready) return { ...base, error: env.modelDownloaded ? 'no_endpoint' : 'not_configured', modelDownloaded: env.modelDownloaded, detail: env.reason };
  let body;
  try {
    const key = config.key ?? process.env.H2O_API_KEY;
    const headers = { 'content-type': 'application/json' };
    if (key) { headers.Authorization = `Bearer ${key}`; headers['api-key'] = key; }
    const response = await (config.fetch ?? globalThis.fetch)(env.endpoint, {
      method: 'POST', headers, signal: AbortSignal.timeout(60000),
      body: JSON.stringify({ model: config.deployment ?? process.env.H2O_DECISION_MODEL ?? H2O_MODEL_ID,
        state: { task: String(task).slice(0, 20000), decision: String(decision).slice(0, 10000),
          candidates: Array.isArray(candidates) ? candidates.slice(0, 20) : [], evidence: decisionEvidence(evidence) },
        questions: {
          best: { type: 'score', instructions: 'Which candidate agent/model is the best fit for this task, given capability, readiness, health, context and cost?', criteria: ['wrong', 'risky', 'plausible', 'best'] },
          safe: { type: 'noul', instructions: 'Is this decision within the current capability and routing policy, with no unsupported or unavailable worker?' }
        } })
    });
    if (!response.ok) return { ...base, error: 'http_error', status: response.status,
      detail: response.status === 429 ? 'Rate limited; retry after Retry-After or with exponential backoff' : `H2O decision endpoint returned HTTP ${response.status}` };
    body = await response.json();
  } catch {
    // Transport errors and response bodies can contain credentials; never echo them.
    return { ...base, error: 'api_error', detail: 'H2O decision request failed or returned invalid JSON' };
  }
  const best = body?.answers?.best;
  const inScope = score(body?.answers?.safe?.noul);
  const top = Object.entries(best?.probabilities ?? {}).filter(([, value]) => score(value) !== null)
    .sort((a, b) => b[1] - a[1])[0];
  const probability = score(top?.[1]);
  const level = top ? best.legend?.[top[0]] ?? top[0] : null;
  const confidence = score(best?.confidence);
  if (!body?.answers || inScope === null) return { ...base, probability, confidence, usage: body?.usage ?? null, detail: 'Missing or invalid answers/safe.noul' };
  const outcome = ['best', 'plausible'].includes(level) && probability >= 0.6 && inScope >= 0.7 ? 'accept' : 'escalate';
  return { ...base, ok: true, outcome, probability, confidence, level, inScope, usage: body.usage ?? null,
    detail: outcome === 'accept' ? 'Probability and scope checks pass' : 'Probability/scope/criteria require review' };
}
