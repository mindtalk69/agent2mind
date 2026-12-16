import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseRoutingLog } from './health.mjs';
import { canonicalTypes } from './ladder.mjs';
import { defaultCoordinationLog, recordCoordination } from './coordination.mjs';
import { withFileLock } from './file-lock.mjs';

const SYSTEMONE_ENDPOINT = 'https://api.typesafe.ai/v1/systemone';
export const DEFAULT_JEV_MODEL = 'jev-latest';

function keyPath() {
  return process.env.JEV_KEY_FILE || '/etc/jev/api-key';
}

function readKey() {
  if (process.env.TYPESAFE_API_KEY) return { key: process.env.TYPESAFE_API_KEY.trim(), source: 'env', path: null };
  const file = keyPath();
  try { return { key: fs.readFileSync(file, 'utf8').trim(), source: 'file', path: file }; }
  catch (e) { return { key: null, source: 'file', path: file, readError: (e && e.code) || 'read_error' }; }
}

function payloadLogPath(coordinationFile) {
  const override = process.env.AGENT2MIND_JEV_PAYLOADS;
  if (override) return override === 'off' ? null : override;
  if (process.env.AGENT2MIND_COORDINATION === 'off') return null;
  return path.join(path.dirname(coordinationFile || defaultCoordinationLog()), 'jev-payloads.jsonl');
}

function readPayloadLog(file) {
  if (!file) return '';
  try { return fs.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return ''; }
}

function keepPayload(file, entry, key) {
  if (!file) return;
  try {
    const line = JSON.stringify(entry) + '\n';
    // If a caller included the credential in the input, preserve wire fidelity by skipping the record.
    if (key && (line.includes(JSON.stringify(key).slice(1, -1)) || entry.payload.includes(key))) {
      console.error('JEV payload log skipped an entry containing the API key');
      return;
    }
    withFileLock(file, { method: 'append', label: 'JEV payload log' }, () => {
      const raw = readPayloadLog(file);
      const lines = raw.split('\n').filter(Boolean);
      if (lines.length >= 500) {
        const tmp = `${file}.${randomUUID()}.tmp`;
        try {
          fs.writeFileSync(tmp, lines.slice(-399).join('\n') + '\n' + line, { flag: 'wx', mode: 0o600 });
          fs.renameSync(tmp, file);
        } finally {
          try { fs.unlinkSync(tmp); } catch {}
        }
        return;
      }
      const fd = fs.openSync(file, 'a', 0o600);
      try {
        fs.fchmodSync(fd, 0o600);
        fs.writeFileSync(fd, raw && !raw.endsWith('\n') ? '\n' + line : line);
      } finally {
        fs.closeSync(fd);
      }
    });
  } catch (error) {
    console.error(`JEV payload log write failed (${error.code || 'write_error'})`);
  }
}

// Keep an echoed authorization value out of diagnostics and persisted metadata.
export function redactKey(value, key) {
  if (!key) return value;
  if (typeof value === 'string') return value.replaceAll(key, '[redacted]');
  if (Array.isArray(value)) return value.map((item) => redactKey(item, key));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [redactKey(name, key), redactKey(item, key)]));
  }
  return value;
}

// Independent probability check for a routing decision. This is deliberately
// separate from gate-push: that binary scores a git diff against a brief, not
// an arbitrary "which agent/model should take this task" decision.
export async function checkDecision({ task, decision, candidates = [], coordination = null, evidence = null } = {},
  { endpoint, key: configuredKey, keyRequired, confidenceField, provider = 'jev',
    model = DEFAULT_JEV_MODEL, fetch: fetchImpl, error, detail } = {}) {
  if (!task || !decision) return { ok: false, error: 'task and decision are required' };
  // Provider resolution failures must never proceed to hosted key lookup.
  if (error) return { ok: false, error, detail };
  const label = provider === 'jev' ? 'JEV' : provider;
  const context = coordination && typeof coordination === 'object' ? coordination : {};
  const hasSnapshotEvidence = !!(evidence && typeof evidence === 'object' && ('capabilitySnapshot' in evidence || 'candidates' in evidence));
  const snapshotOnly = !!(hasSnapshotEvidence && !('lanes' in evidence) && !('taskType' in evidence));
  const shownEvidence = decisionEvidence(evidence || {});
  const evidenceJson = evidence && typeof evidence === 'object' && Object.keys(evidence).length ? JSON.stringify(shownEvidence) : null;
  const base = {
    project: context.project || null,
    objective: between(task),
    objectiveId: context.objectiveId || null,
    correlationId: context.correlationId || null,
    handoffId: context.handoffId || null,
    taskId: context.taskId || null,
    attemptId: context.attemptId || null,
    agent: context.agent || null,
    actor: context.actor || 'hermes',
    capabilitySnapshot: context.capabilitySnapshot || null,
    from: context.from || 'hermes',
    to: context.to || provider
  };
  const useJevKey = configuredKey === undefined && keyRequired !== false && provider === 'jev' && endpoint === undefined;
  const found = useJevKey ? readKey() : { key: configuredKey };
  const { key } = found;
  const record = (event, options) => recordCoordination(redactKey(event, key), options);
  const requested = record({
    type: 'jev.check.requested',
    ...base,
    status: 'requested',
    detail: context.detail || `routing check requested for ${between(decision, 240)}`,
    data: {
      model,
      task: between(task, 2000),
      decision: between(decision, 1000),
      candidates: (Array.isArray(candidates) ? candidates : []).slice(0, 20),
      // What JEV was shown, so the decision can be audited against the same facts.
      evidence: evidenceJson ? { capabilitySnapshot: evidence.capabilitySnapshot || null, candidates: (evidence.candidates || []).length, sha256: createHash('sha256').update(evidenceJson).digest('hex') } : null
    }
  }, context.recordOptions || undefined);
  const correlationId = (requested.event && requested.event.correlationId) || context.correlationId || null;
  const handoffId = (requested.event && requested.event.handoffId) || context.handoffId || null;
  const recorded = (event) => ({ correlationId, handoffId, requestedEventId: requested.event ? requested.event.id : null, resultEventId: event && event.id ? event.id : null, recorded: !!requested.ok });
  if (!key && keyRequired !== false) {
    const uid = typeof process.getuid === 'function' ? process.getuid() : null;
    const detail = useJevKey ? 'JEV key is not readable for this account' : `${label} key is not configured or readable`;
    const failed = record({
      type: 'jev.check.failed', ...base, correlationId, handoffId, from: provider, to: 'hermes', status: 'failed',
      detail, data: { error: 'no_api_key', uid, model }
    });
    if (!useJevKey) return { ok: false, error: 'no_api_key', detail, model, coordination: recorded(failed.event) };
    return {
      ok: false, error: 'no_api_key', model,
      uid, keyPath: found.path || keyPath(), keySource: found.source, readError: found.readError || null,
      hint: `No readable JEV key for uid ${uid} at ${found.path || keyPath()}. Set TYPESAFE_API_KEY in the MCP env, or grant this account read access to that file.`,
      coordination: recorded(failed.event)
    };
  }
  const payload = {
    model,
    state: {
      task: String(task).slice(0, 20000),
      decision: String(decision).slice(0, 10000),
      candidates: Array.isArray(candidates) ? candidates.slice(0, 20) : [],
      evidence: snapshotOnly ? evidenceJson : shownEvidence
    },
    questions: {
      best: {
        type: 'score',
        instructions: hasSnapshotEvidence
          ? 'Which candidate agent/model is the best fit for this task? Judge from state.evidence, the measured facts per candidate (canRunConfiguredModel, ready, facts, conflictingFacts, catalogChecks, loggedOutcomes). null means unknown, not false; a candidate that cannot run its configured model or is not ready is wrong. Which model a candidate runs does not matter as long as it can run and is ready; prefer candidates whose logged outcomes show completed work.'
          : 'Which candidate agent/model is the best fit for this task, given capability, readiness, health, context and cost?',
        criteria: ['wrong', 'risky', 'plausible', 'best']
      },
      safe: {
        type: 'noul',
        instructions: 'Is this decision within the current capability and routing policy, with no unsupported or unavailable worker?'
      }
    }
  };
  const wire = JSON.stringify(payload);
  // The payload log feeds replay, which always sends to hosted JEV.
  const payloadFile = provider === 'jev' && (endpoint ?? SYSTEMONE_ENDPOINT) === SYSTEMONE_ENDPOINT
    ? payloadLogPath(context.recordOptions?.file) : null;
  const { result, failure } = await sendDecision(wire, key, { endpoint, confidenceField, fetchImpl });
  if (failure) {
    const failed = record({
      type: 'jev.check.failed', ...base, correlationId, handoffId, from: provider, to: 'hermes', status: 'failed',
      ...failure, data: { ...failure.data, model }
    });
    return redactKey({ ...result, model, coordination: recorded(failed.event) }, key);
  }

  const sha256 = createHash('sha256').update(wire).digest('hex');
  // Section sizes include JSON quoting and escaping, as they appear in the wire body.
  const sizes = Object.fromEntries(Object.entries(JSON.parse(wire).state)
    .map(([field, value]) => [field, Buffer.byteLength(JSON.stringify(value))]));
  sizes.total = Buffer.byteLength(wire);
  const { verdict, level, probability, confidence, inScope, reasons, usage } = result;
  keepPayload(payloadFile, {
    ts: new Date().toISOString(), taskId: base.taskId, agent: base.agent, correlationId,
    sha256, sizes, payload: wire, result: { verdict, level, probability, confidence, inScope }
  }, key);
  const completed = record({
    type: 'jev.check.completed', ...base, correlationId, handoffId, from: provider, to: 'hermes', status: 'completed',
    detail: verdict === 'accept' ? `${label} accepted the routing check` : `${label} requires review`,
    data: { model, verdict, level, probability, confidence, inScope, reasons, usage, sha256, sizes }
  });
  return redactKey({ ...result, model, coordination: recorded(completed.event) }, key);
}

async function sendDecision(payload, key, {
  endpoint = SYSTEMONE_ENDPOINT, confidenceField = 'confidence', fetchImpl = globalThis.fetch
} = {}) {
  const fail = (error, detail, data = {}, fields = {}) => ({
    result: { ok: false, error, ...fields }, failure: { detail, data: { error, ...data } }
  });
  let res;
  try {
    res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), 'content-type': 'application/json' },
      body: payload,
      signal: AbortSignal.timeout(60000)
    });
  } catch (e) {
    const detail = redactKey(String((e && e.message) || e), key);
    return fail('api_error', detail, {}, { detail });
  }
  let body;
  try { body = await res.json(); }
  catch {
    const status = res.status;
    return fail('bad_response', `JEV returned HTTP ${status} without JSON`, { status }, { status });
  }
  if (!res.ok) {
    const status = res.status;
    const detail = redactKey(body, key);
    return fail('api_error', `JEV returned HTTP ${status}`, { status, body: detail }, { status, detail });
  }
  const a = body?.answers || {};
  const best = a.best || {};
  const probs = best.probabilities || {};
  // A reply without both answers is a failed check, never an approval or a verdict.
  if (!Object.keys(probs).length || !a.safe || !Number.isFinite(Number(a.safe.noul))) {
    return fail('malformed_reply', 'JEV reply is missing the best or safe answer', { keys: Object.keys(a).slice(0, 10) });
  }
  const top = Object.entries(probs).sort((x, y) => Number(y[1]) - Number(x[1]))[0] || [null, null];
  const level = best.legend?.[top[0]] || top[0] || null;
  const rawConfidence = best[confidenceField] ?? best.confidence;
  const confidence = rawConfidence != null && rawConfidence !== '' && Number.isFinite(Number(rawConfidence)) ? Number(rawConfidence) : null;
  const inScope = a.safe && Number.isFinite(Number(a.safe.noul)) ? Number(a.safe.noul) : null;
  const verdict = confidence != null && confidence >= 0.6
    && inScope != null && inScope >= 0.7
    && (level === 'best' || level === 'plausible')
    ? 'accept' : 'escalate';
  return { result: redactKey({
    ok: true,
    verdict,
    level,
    probability: top[1] ?? null,
    confidence,
    inScope,
    reasons: verdict === 'accept' ? ['JEV probability and scope checks pass'] : ['JEV confidence/scope/criteria require review'],
    usage: body.usage || null
  }, key) };
}

export async function replayDecisions({ limit = 5, taskId, dry = false, onRow } = {}) {
  const rows = [];
  for (const line of readPayloadLog(payloadLogPath()).split('\n').reverse()) {
    if (!line) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; } // A partial append may leave a torn line.
    if (typeof row?.payload !== 'string' || !row.result || (taskId !== undefined && row.taskId !== taskId)) continue;
    rows.push(row);
    if (rows.length === Math.min(limit, 20)) break;
  }
  if (dry || !rows.length) return rows;

  const { key } = readKey();
  if (!key) throw new Error('JEV API key is not readable');
  for (const row of rows) {
    const { result } = await sendDecision(row.payload, key);
    row.replayed = result;
    onRow?.(row);
  }
  return rows;
}

function between(value, max = 4000) {
  return String(value == null ? '' : value).slice(0, max);
}

// Use the supplied live snapshot, and make every missing input explicit.
export function decisionEvidence(evidence = {}) {
  const e = evidence && typeof evidence === 'object' ? evidence : {};
  let rows = null;
  if (e.projectRoot) {
    try { rows = parseRoutingLog(fs.readFileSync(path.join(e.projectRoot, 'tasks', 'ROUTING-LOG.md'), 'utf8')); }
    catch { /* unavailable is evidence too */ }
  }
  const limit = Number.isInteger(e.historyLimit) && e.historyLimit > 0 ? e.historyLimit : 5;
  return budgetEvidence({
    ...Object.fromEntries(['capabilitySnapshot', 'candidates', 'project', 'superseded', 'note']
      .filter((key) => key in e).map((key) => [key, e[key]])),
    taskType: e.taskType ?? 'unavailable',
    capabilities: e.capabilities?.length ? e.capabilities : 'unavailable',
    lanes: Array.isArray(e.lanes) && e.lanes.length ? e.lanes.map((lane) => {
      const agent = (e.agents || []).find((a) => a.id === lane.agent) || {};
      const capacity = agent.capacity || {};
      const types = canonicalTypes(lane.lane);
      const history = rows?.filter((r) => r.agent === lane.agent
        && (r.lane === lane.lane || canonicalTypes(r.lane).some((type) => types.includes(type))))
        .sort((a, b) => a.date.localeCompare(b.date)).slice(-limit);
      return {
        agent: lane.agent ?? 'unavailable', lane: lane.lane ?? 'unavailable',
        model: agent.currentModel ?? 'unavailable',
        pinnedModel: lane.model ?? 'unavailable',
        capabilities: lane.capabilities?.length ? lane.capabilities : 'unavailable',
        provider: capacity.provider ?? agent.provider ?? 'unavailable',
        ready: agent.ready ?? 'unavailable', health: agent.health ?? 'unavailable',
        capacity: {
          status: lane.busy === true ? 'busy' : capacity.status ?? 'unavailable',
          activeRuns: capacity.activeRuns ?? 'unavailable',
          tokenHeadroom: capacity.tokenHeadroom ?? 'unavailable'
        },
        dispatchOutcomes: history?.length ? history : 'unavailable'
      };
    }) : 'unavailable'
  });
}

// Trim whole optional fields, never serialized JSON or candidate safety facts.
// Normal-sized evidence is unchanged; verbose explanations/history go first.
function budgetEvidence(evidence) {
  const fits = () => JSON.stringify(evidence).length <= 12000;
  if (fits()) return evidence;
  evidence = structuredClone(evidence);
  evidence.truncated = true;
  const candidates = Array.isArray(evidence.candidates) ? evidence.candidates : [];
  const lanes = Array.isArray(evidence.lanes) ? evidence.lanes : [];
  const history = lanes.flatMap((lane) => Array.isArray(lane.dispatchOutcomes) ? lane.dispatchOutcomes : []);
  for (const [objects, fields] of [
    [[evidence], ['note']],
    [candidates, ['untested', 'caveats']],
    [history, ['files', 'note']],
    [lanes, ['health']]
  ]) {
    for (const field of fields) {
      for (const object of objects) delete object[field];
      if (fits()) return evidence;
    }
  }
  // Keep the latest outcome per lane before sacrificing measured candidate facts.
  for (const lane of lanes) {
    while (Array.isArray(lane.dispatchOutcomes) && lane.dispatchOutcomes.length > 1) {
      lane.dispatchOutcomes.shift();
      if (fits()) return evidence;
    }
  }
  for (const [objects, fields] of [
    [lanes, ['dispatchOutcomes', 'capacity']],
    [candidates, ['reasoning', 'loggedOutcomes', 'facts', 'providerFactsUnknown',
      'catalogFacts', 'catalogChecks', 'staleFacts', 'conflictingFacts']]
  ]) {
    for (const field of fields) {
      for (const object of objects) delete object[field];
      if (fits()) return evidence;
    }
  }
  // Do not turn an oversized, irreducible set of safety facts into partial evidence.
  throw new RangeError('JEV evidence exceeds 12000 characters after trimming optional fields');
}
