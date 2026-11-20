import { checkDecision } from './jev.mjs';

// Probability and confidence describe different evidence; neither supplies the other.
export const nullableScore = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;

export async function assess(input = {}, config = {}) {
  const provider = config.provider ?? 'jev';
  if (provider !== 'jev') return { ok: false, error: 'unknown-assessor' };
  let result;
  try { result = await (config.checkDecision || checkDecision)(input); }
  catch (error) { result = { ok: false, error: 'api_error', detail: String(error?.message || error) }; }
  const outcome = result?.ok && ['accept', 'escalate'].includes(result.verdict) ? result.verdict : 'unavailable';
  return {
    ...result,
    ok: outcome !== 'unavailable', outcome,
    probability: nullableScore(result?.probability), confidence: nullableScore(result?.confidence),
    provider: 'jev', model: 'jev-latest', via: 'jev',
    detail: typeof result?.detail === 'string' ? result.detail : result?.error || result?.reasons?.join('; ') || outcome,
    fetchedAt: new Date().toISOString()
  };
}
