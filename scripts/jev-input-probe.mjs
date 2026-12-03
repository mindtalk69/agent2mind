// JV1 probe: what does JEV actually read for a routing decision?
//
// Read-only by design: it reads the assessment store and the coordination log,
// rebuilds the exact `checkDecision` input the assessor builds in
// src/assessment.mjs (~1404-1412), and either measures section sizes (--sizes)
// or makes ONE live systemone call (--live <variant>).
//
// It never writes to the assessment store or the coordination log:
//   - the store is only ever read (no `store.put` anywhere in this file);
//   - `AGENT2MIND_COORDINATION=off` disables all coordination recording, and
//     live calls additionally carry `recordOptions` pointing at a temp file;
//   - the stub path below goes through the real `assess()` from
//     src/assessor.mjs with a stub `checkDecision` (the `overrides.jev`
//     mechanism in `createAssessor`, ~1042), so no network and no logging.
//
// It never prints the JEV key; it only reports whether the key file is readable.
//
// Usage:
//   node scripts/jev-input-probe.mjs --sizes [--jobs 3]
//   node scripts/jev-input-probe.mjs --live as-is|trimmed|shortlist --job <taskId|correlationId>
//
// Variants (--live):
//   as-is     the rebuilt input unchanged (today's behaviour)
//   trimmed   decision + proposed-agent facts first, task text cut to 1500 chars
//   shortlist evidence.agents reduced to the shortlisted lanes only

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Read-only: disable every coordination write in this process, including the
// writes `checkDecision` in src/jev.mjs would otherwise make.
process.env.AGENT2MIND_COORDINATION = 'off';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { createAssessmentStore, interpretationText } = await import('../src/assessment.mjs');
const { createRegistryStore, jevEvidence } = await import('../src/capability-registry.mjs');
const { decisionEvidence } = await import('../src/jev.mjs');
const { assess } = await import('../src/assessor.mjs');

const HOME = process.env.HOME || os.homedir();
const COORD_LOG = process.env.AGENT2MIND_COORDINATION_LOG || path.join(HOME, '.config/agent2mind/coordination.jsonl');

// Approximation used for every "~tokens" figure in this probe.
const TOKENS_PER_CHAR = 1 / 4;
const toks = (chars) => Math.round(chars * TOKENS_PER_CHAR);

function readJsonl(file) {
  const out = [];
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return out; }
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try { const e = JSON.parse(line); if (e) out.push(e); } catch { /* torn tail line */ }
  }
  return out;
}

// Latest stored row per assessment id (the store appends one row per stage).
function latestJobs() {
  const store = createAssessmentStore();
  const byId = new Map();
  for (const line of readJsonl(store.file)) {
    if (line && line.id) byId.set(line.id, line);
  }
  return [...byId.values()];
}

function jevAt(job) {
  return job.steps?.jev?.at || job.reportedAt || '';
}

// Rebuild the exact `deps.jev({...})` input from src/assessment.mjs ~1400-1412
// for a stored job, using the live capability/registry snapshots (approximation
// noted in the report: Dec 3-4 snapshots are not retained).
function rebuildInput(job, caps, snapshot) {
  const t = job.task;
  const local = job.steps.local;
  const interp = job.steps.interpretation;
  if (!t || !local || !interp || !local.proposed) {
    throw new Error(`job ${job.taskId} lacks task/local-proposed/interpretation steps`);
  }
  const evidenceRecords = job.steps.evidence?.records || [];
  const externalMissing = !evidenceRecords.some(
    (r) => r.requested?.agent === local.proposed.agent && r.status !== 'unavailable'
  );
  const decision =
    `Assign ${local.proposed.agent}/${local.proposed.model}` +
    `${local.proposed.reasoning ? ' (' + local.proposed.reasoning + ')' : ''}` +
    ` through ${local.proposed.runtime || local.proposed.mode || 'agent-dispatch'}. ` +
    `Only assigned, ready, dispatchable lanes were considered; external evidence is advisory.` +
    `${externalMissing ? ' External evidence was unavailable for this candidate.' : ''}`;
  const evidence = {
    ...jevEvidence(snapshot, t.project, (local.shortlist || []).map((s) => s.agent),
      { requiredTools: t.tools || [] }),
    projectRoot: t.projectRoot,
    taskType: t.taskType,
    capabilities: t.capabilities,
    lanes: local.shortlist,
    agents: caps?.agents,
    historyLimit: 5
  };
  return {
    task: interpretationText(t, interp),
    decision,
    candidates: (local.shortlist || []).map((s) => `${s.agent}/${s.model}`),
    evidence,
    coordination: {
      project: t.project,
      correlationId: job.correlationId,
      taskId: job.taskId,
      agent: local.proposed.agent,
      actor: 'hermes',
      objectiveId: String(t.id || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60),
      capabilitySnapshot: local.registryVersion || null,
      // Belt and suspenders with AGENT2MIND_COORDINATION=off above: even if
      // recording were enabled, probe calls would land in temp files.
      recordOptions: {
        file: path.join(os.tmpdir(), 'jev-probe-coordination.jsonl'),
        shared: path.join(os.tmpdir(), 'jev-probe-coordination-shared.jsonl')
      }
    }
  };
}

// What src/jev.mjs checkDecision actually puts on the wire (slicing + budget).
function wirePayload(input) {
  const shown = decisionEvidence(input.evidence || {});
  const hasSnap = !!(input.evidence && typeof input.evidence === 'object' &&
    ('capabilitySnapshot' in input.evidence || 'candidates' in input.evidence));
  const snapshotOnly = !!(hasSnap && !('lanes' in input.evidence) && !('taskType' in input.evidence));
  const evidenceJson = input.evidence && typeof input.evidence === 'object' && Object.keys(input.evidence).length
    ? JSON.stringify(shown) : null;
  return {
    task: String(input.task).slice(0, 20000),
    decision: String(input.decision).slice(0, 10000),
    candidates: (Array.isArray(input.candidates) ? input.candidates : []).slice(0, 20),
    evidence: snapshotOnly ? evidenceJson : shown
  };
}

function sectionSizes(text) {
  const lines = String(text).split('\n');
  const sections = {};
  for (const line of lines) {
    const m = line.match(/^([A-Za-z ]+): /);
    const key = m ? m[1] : '(cont)';
    sections[key] = (sections[key] || 0) + line.length + 1;
  }
  return sections;
}

async function readCapsSnapshot() {
  // Same source the assessor reads: the live capability snapshot on disk.
  const { readCapabilitiesSnapshot } = await import('../src/assessment.mjs');
  let caps = null;
  try { caps = readCapabilitiesSnapshot(); } catch { caps = null; }
  if (!caps) {
    // A repo checkout resolves dataFile() into the repo (no capabilities.json
    // there); production supervisors read the installed state-dir snapshot.
    // Fall back to that file read-only so the rebuild matches production.
    try { caps = JSON.parse(fs.readFileSync(path.join(HOME, '.config/agent2mind/data/capabilities.json'), 'utf8')); } catch { caps = null; }
  }
  let snapshot = null;
  try { snapshot = createRegistryStore().current(); } catch { snapshot = null; }
  return { caps, snapshot };
}

function pickJobs(jobs, agent, n, since) {
  return jobs
    .filter((j) => (j.steps?.local?.proposed?.agent === agent) && j.steps?.interpretation && jevAt(j) >= since)
    .sort((a, b) => String(jevAt(a)).localeCompare(String(jevAt(b))))
    .slice(-n);
}

function printSizes(label, input) {
  const wire = wirePayload(input);
  console.log(`\n### ${label}`);
  console.log(`taskId=${input.coordination.taskId} agent=${input.coordination.agent}`);
  const taskSecs = sectionSizes(input.task);
  console.log('task sections (chars | ~tokens):');
  for (const [k, v] of Object.entries(taskSecs)) console.log(`  ${k}: ${v} | ~${toks(v)}`);
  console.log(`  TOTAL task: ${input.task.length} chars | ~${toks(input.task.length)} tokens`);
  console.log(`decision: ${input.decision.length} chars | ~${toks(input.decision.length)} tokens`);
  console.log(`candidates: ${input.candidates.length} [${input.candidates.join(', ')}]`);
  const evJson = JSON.stringify(wire.evidence);
  console.log(`evidence (as sent): ${evJson.length} chars | ~${toks(evJson.length)} tokens`);
  try {
    const lanes = wire.evidence?.lanes;
    if (Array.isArray(lanes)) {
      for (const lane of lanes) {
        const s = JSON.stringify(lane).length;
        console.log(`  lane ${lane.agent}: ${s} chars | ~${toks(s)} tokens`);
      }
    }
    const cands = wire.evidence?.candidates;
    if (Array.isArray(cands)) console.log(`  registry candidates: ${JSON.stringify(cands).length} chars`);
  } catch { /* evidence shape varies */ }
  const wireTotal = wire.task.length + wire.decision.length +
    JSON.stringify(wire.candidates).length + evJson.length;
  console.log(`WIRE TOTAL state: ${wireTotal} chars | ~${toks(wireTotal)} tokens`);
  return { task: input.task.length, decision: input.decision.length, evidence: evJson.length, total: wireTotal };
}

// --live variants for H4: same decision, three input shapes.
function applyVariant(input, variant) {
  if (variant === 'as-is') return input;
  if (variant === 'trimmed') {
    const facts = `Decision: ${input.decision}\nProposed: ${input.candidates[0] || 'unknown'}\n---\n`;
    return { ...input, task: facts + String(input.task).slice(0, 1500) };
  }
  if (variant === 'shortlist') {
    const keep = new Set((input.candidates || []).map((c) => String(c).split('/')[0]));
    const agents = Array.isArray(input.evidence?.agents)
      ? input.evidence.agents.filter((a) => keep.has(a.id || a.agent))
      : input.evidence?.agents;
    return { ...input, evidence: { ...input.evidence, agents } };
  }
  throw new Error(`unknown variant: ${variant} (want as-is|trimmed|shortlist)`);
}

const args = process.argv.slice(2);
const mode = args[0];
if (!['--sizes', '--live'].includes(mode)) {
  console.error('usage: jev-input-probe.mjs --sizes [--jobs N] | --live <as-is|trimmed|shortlist> --job <taskId|correlationId>');
  process.exit(2);
}

const { caps, snapshot } = await readCapsSnapshot();
const jobs = latestJobs();

if (mode === '--sizes') {
  const per = Number(args[args.indexOf('--jobs') + 1]) || 3;
  const SINCE = '2026-12-03';
  const codex = pickJobs(jobs, 'codex', per, SINCE);
  const buddy = pickJobs(jobs, 'codebuddy', per, SINCE);
  console.log(`rebuilt checkDecision inputs (live snapshots; Dec-03/04 snapshots are not retained)`);
  console.log(`codex jobs: ${codex.map((j) => j.taskId).join(', ') || '(none)'}`);
  console.log(`codebuddy jobs: ${buddy.map((j) => j.taskId).join(', ') || '(none)'}`);
  // Every input goes through the real assessor with a stub transport that only
  // captures: proves the shape below is what the assessor would send.
  const captured = [];
  const stub = async (input) => {
    captured.push(input);
    return { ok: true, verdict: 'escalate', level: 'risky', probability: 0.5, confidence: 0.1, inScope: 0.5 };
  };
  for (const job of [...codex, ...buddy]) {
    const input = rebuildInput(job, caps, snapshot);
    const res = await assess(input, { provider: 'jev', fallback: false, checkDecision: stub });
    if (captured.length === 0 || res?.outcome === 'unavailable') {
      console.log(`\n### ${job.taskId}: assess() did NOT reach checkDecision (${res?.detail || res?.error}); measuring rebuilt input directly`);
    }
    printSizes(`${job.taskId} [${job.steps?.local?.proposed?.agent}]`, captured[captured.length - 1] || input);
  }
  const events = readJsonl(COORD_LOG).filter((e) => e.type === 'jev.check.requested' && (e.at || '') >= '2026-12-03');
  console.log(`\ncoordination log jev.check.requested since 2026-12-03: ${events.length}`);
  process.exit(0);
}

if (mode === '--live') {
  const variant = args[1];
  const jobRef = args[args.indexOf('--job') + 1];
  if (!['as-is', 'trimmed', 'shortlist'].includes(variant) || !jobRef) {
    console.error('usage: jev-input-probe.mjs --live <as-is|trimmed|shortlist> --job <taskId|correlationId>');
    process.exit(2);
  }
  const job = jobs.find((j) => j.taskId === jobRef || j.correlationId === jobRef);
  if (!job) { console.error(`job not found: ${jobRef}`); process.exit(1); }
  let keyReadable = false, keyLength = 0;
  try { keyLength = fs.readFileSync('/etc/jev/api-key', 'utf8').trim().length; keyReadable = keyLength > 0; } catch { /* reported, never printed */ }
  console.log(`key readable: ${keyReadable}${keyReadable ? ` (length ${keyLength}; value never printed)` : ''}`);
  if (!keyReadable) { console.error('no readable JEV key; refusing live call'); process.exit(1); }
  const { checkDecision } = await import('../src/jev.mjs');
  const input = applyVariant(rebuildInput(job, caps, snapshot), variant);
  const wire = wirePayload(input);
  console.log(`live call: variant=${variant} taskId=${job.taskId} agent=${input.coordination.agent}`);
  console.log(`wire sizes: task=${wire.task.length} decision=${wire.decision.length} evidence=${JSON.stringify(wire.evidence).length}`);
  const res = await checkDecision(input);
  console.log(JSON.stringify({ ok: res.ok, verdict: res.verdict ?? null, level: res.level ?? null, probability: res.probability ?? null, confidence: res.confidence ?? null, inScope: res.inScope ?? null, error: res.error ?? null }));
  process.exit(0);
}
