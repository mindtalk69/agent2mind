import { assessMai } from './mai-decision.mjs';
import { checkDecision } from './jev.mjs';

// Probability and confidence describe different evidence; neither supplies the other.
export const nullableScore = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;

export async function assess(input = {}, config = {}) {
  const provider = config.provider ?? 'jev';
  if (provider === 'mai-decision') return assessMai(input, config);
  if (provider === 'both') {
    const [primary, shadow] = await Promise.all([
      assess(input, { ...config, provider: 'jev' }),
      assess(input, { ...config, provider: 'mai-decision' })
    ]);
    return { ...primary, shadow };
  }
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
        try { result = await assessor(row.input); }
        catch { result = { outcome: 'unavailable', probability: null, confidence: null, detail: 'Assessor failed' }; }
        result = { ...result, fetchedAt: result?.fetchedAt ?? new Date(now()).toISOString() };
        cache.set(key, result);
      }
      const outcome = ['accept', 'escalate', 'unavailable'].includes(result?.outcome) ? result.outcome : 'unavailable';
      report.n += 1;
      report[outcome] += 1;
      const primary = row.primary?.outcome ?? row.assessments?.jev?.outcome;
      const id = row.id ?? index;
      report.assessments.push({ id, ...result, outcome });
      if (['accept', 'escalate', 'unavailable'].includes(primary)) {
        report.compared += 1;
        if (outcome === primary) agreed += 1;
        else report.disagreements.push({ id, primary, outcome });
      }
    }
    report.agreement = report.compared ? agreed / report.compared : null;
    reports[name] = report;
  }
  return reports;
}
