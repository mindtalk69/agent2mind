import { assessH2o } from './h2o-decision.mjs';
import { assessMai } from './mai-decision.mjs';
import { checkDecision } from './jev.mjs';
import { loadRoles, roleConfig } from './role-config.mjs';

// Probability and confidence describe different evidence; neither supplies the other.
export const nullableScore = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;

// Pure jevEvidence ({ capabilitySnapshot, candidates }) with a null/empty snapshot, or with no
// registered candidate, cannot support a JEV verdict. Assignment and failure-advice spread that
// object together with lane facts (taskType, lanes); those inputs are not this shape and still call JEV.
function capabilityEvidenceGap(evidence) {
  if (!evidence || typeof evidence !== 'object' || !('capabilitySnapshot' in evidence)) return null;
  if ('lanes' in evidence || 'taskType' in evidence) return null;
  const rows = Array.isArray(evidence.candidates) ? evidence.candidates : [];
  const registered = rows.some((row) => row && row.registered === true);
  const snapshot = evidence.capabilitySnapshot;
  const missing = snapshot == null || snapshot === '';
  if (!missing && registered) return null;
  return {
    ok: false,
    error: 'no_evidence',
    detail: `no capability evidence for JEV (snapshot ${missing ? 'missing' : snapshot}, registered candidates 0)`
  };
}

// MS Decision runs with its Settings role (deployment, timeout, fallback deployments) unless the
// caller supplied one. A roles file that cannot be read leaves the built-in defaults.
const withMsRole = (config) => {
  if (config.role !== undefined) return config;
  try { return { ...config, role: roleConfig(loadRoles().roles, 'ms-decision') }; } catch { return config; }
};

export async function assess(input = {}, config = {}) {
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
  let result = capabilityEvidenceGap(input.evidence);
  if (!result) {
    try { result = await (config.checkDecision || checkDecision)(input); }
    catch (error) { result = { ok: false, error: 'api_error', detail: String(error?.message || error) }; }
  }
  const outcome = result?.ok && ['accept', 'escalate'].includes(result.verdict) ? result.verdict : 'unavailable';
  const primary = {
    ...result,
    ok: outcome !== 'unavailable', outcome,
    probability: nullableScore(result?.probability), confidence: nullableScore(result?.confidence),
    provider: 'jev', model: 'jev-latest', via: 'jev',
    detail: typeof result?.detail === 'string' ? result.detail : result?.error || result?.reasons?.join('; ') || outcome,
    fetchedAt: new Date().toISOString()
  };
  if (outcome !== 'unavailable') return { ...primary, decidedBy: 'jev' };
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
