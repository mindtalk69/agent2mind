// JEV-R1-fix2: reproduce every number in docs/research/jev-escalations-2026-12-01.md.
//
// Streams ~/.config/agent2mind/coordination.jsonl and assessments.jsonl line by
// line (never loads either file whole) and prints one JSON object. Every number
// the report uses appears under a named key. Bases:
//   rawRows               - every jev.check.completed row, no dedupe
//   latestPerCorrelation  - latest completion row per correlationId (log order)
//   pairedRequestCompletion - each completion paired FIFO with its request
//   latestPerAssessmentId - latest assessments.jsonl record per id (updatedAt)
// Per-project breakdowns ride on the same keys under `byProject`/suffix keys.
//
// Pinned cutoff for this report revision: the default run reproduces every cited
// number. Pass an explicit --before only to re-cut the logs to a different slice.
// Filters (all optional):
//   --coordination <path>  (default ~/.config/agent2mind/coordination.jsonl)
//   --assessments <path>   (default ~/.config/agent2mind/assessments.jsonl)
//   --before <ISO ts>      (default DEFAULT_BEFORE) include only rows with
//                          at/updatedAt <= ts, so the report's numbers regenerate
//                          after the logs grow
const DEFAULT_BEFORE = '2026-12-02T06:42:53.212Z';
//
// Prints counts and aggregates only: no task text, prompts, payloads, secrets,
// hashes, or emails. Row-level detail is limited to ids, enums, and numbers.
import fs from 'node:fs';
import os from 'node:os';
import readline from 'node:readline';

const args = process.argv.slice(2);
function flag(name, def) {
  const i = args.indexOf(name);
  return i === -1 ? def : args[i + 1];
}
const coordPath = flag('--coordination', os.homedir() + '/.config/agent2mind/coordination.jsonl');
const assessPath = flag('--assessments', os.homedir() + '/.config/agent2mind/assessments.jsonl');
const before = flag('--before', DEFAULT_BEFORE);

const r3 = (x) => (x === null || x === undefined || Number.isNaN(x) ? null : Math.round(x * 1000) / 1000);
function stats(xs) {
  const s = xs.filter((x) => typeof x === 'number' && !Number.isNaN(x)).sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return { n: 0, mean: null, med: null, p10: null, p90: null };
  const mean = s.reduce((a, b) => a + b, 0) / n;
  const med = n % 2 === 1 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  const q = (p) => s[Math.floor(p * (n - 1))];
  return { n, mean: r3(mean), med: r3(med), p10: r3(q(0.1)), p90: r3(q(0.9)) };
}
const median = (xs) => stats(xs).med;
const day = (ts) => (typeof ts === 'string' ? ts.slice(0, 10) : null);
const inWindow = (ts) => (typeof ts !== 'string' ? true : before === null || ts <= before);

async function* jsonLines(path) {
  const rl = readline.createInterface({ input: fs.createReadStream(path), crlfDelay: Infinity });
  for await (const line of rl) {
    const t = line.trim();
    if (!t) continue;
    try { yield JSON.parse(t); } catch { /* skip malformed lines */ }
  }
}

const out = { generatedAt: new Date().toISOString(), coordPath, assessPath, before };

// ---- coordination: jev.check.* ----
let coordLines = 0;
const requests = []; // {corr, at, project, taskLen, decLen, candLen, ev: 'none'|'null'|'present', evCands}
const terminals = []; // {corr, kind, data}
const lastReqByCorr = new Map();
for await (const o of jsonLines(coordPath)) {
  coordLines++;
  if (typeof o.type !== 'string' || !o.type.startsWith('jev.check.')) continue;
  if (!inWindow(o.at)) continue;
  if (o.type === 'jev.check.requested') {
    const d = o.data || {};
    const ev = d.evidence == null ? 'none' : (d.evidence.capabilitySnapshot == null ? 'null' : 'present');
    const r = {
      corr: o.correlationId, at: o.at, project: o.project,
      taskLen: typeof d.task === 'string' ? d.task.length : null,
      decLen: typeof d.decision === 'string' ? d.decision.length : null,
      candLen: Array.isArray(d.candidates) ? d.candidates.length : null,
      ev, evCands: d.evidence != null && typeof d.evidence.candidates === 'number' ? d.evidence.candidates : null,
    };
    requests.push(r);
    lastReqByCorr.set(o.correlationId, r);
  } else if (o.type === 'jev.check.completed' || o.type === 'jev.check.failed') {
    terminals.push({ corr: o.correlationId, kind: o.type === 'jev.check.completed' ? 'completed' : 'failed', o });
  }
}
const completions = terminals.filter((t) => t.kind === 'completed');
const failures = terminals.filter((t) => t.kind === 'failed');
const failedErrors = {};
for (const t of failures) {
  const e = t.o.data && t.o.data.error !== undefined ? String(t.o.data.error) : 'unknown';
  failedErrors[e] = (failedErrors[e] || 0) + 1;
}
const jevAts = [...requests.map((r) => r.at), ...terminals.map((t) => t.o.at)].filter((x) => typeof x === 'string').sort();
const reqByProject = {}, compByProject = {};
for (const r of requests) reqByProject[r.project] = (reqByProject[r.project] || 0) + 1;
for (const t of completions) compByProject[t.o.project] = (compByProject[t.o.project] || 0) + 1;
out.corpus = {
  coordLines, jevRequested: requests.length, jevCompleted: completions.length,
  jevFailed: failures.length, failedErrors,
  firstAt: jevAts[0] ?? null, lastAt: jevAts[jevAts.length - 1] ?? null,
  reqByProject, compByProject,
};

const verdicts = { escalate: 0, accept: 0 };
const verdictsByProject = {};
const levels = { best: 0, plausible: 0, risky: 0, wrong: 0 };
for (const t of completions) {
  const d = t.o.data || {};
  if (d.verdict === 'escalate' || d.verdict === 'accept') {
    verdicts[d.verdict]++;
    const p = t.o.project;
    verdictsByProject[p] = verdictsByProject[p] || { escalate: 0, accept: 0 };
    verdictsByProject[p][d.verdict]++;
  }
  if (levels[d.level] !== undefined) levels[d.level]++;
}
const agree = levels.best + levels.plausible;
out.verdicts = { ...verdicts, byProject: verdictsByProject };
out.levels = { ...levels, agree, agreeShare: r3(agree / completions.length) };
out.scores = {
  n: completions.length,
  probability: stats(completions.map((t) => t.o.data.probability)),
  confidence: stats(completions.map((t) => t.o.data.confidence)),
  inScope: stats(completions.map((t) => t.o.data.inScope)),
};

// gate table (rawRows): accept iff conf>=0.6 AND inScope>=0.7 AND level in best/plausible
const gates = { confOnly: 0, confInScope: 0, confInScopeLevel: 0, inScopeOnly: 0, inScopeLevel: 0, confLevel: 0 };
let confFails = 0, inScopeFails = 0, levelFails = 0, escFull = 0;
const agreeEsc = [], escConfs = [], escInScopes = [], escProbs = [];
for (const t of completions) {
  const d = t.o.data || {};
  if (d.verdict !== 'escalate') continue;
  const cf = typeof d.confidence === 'number' && d.confidence < 0.6;
  const sf = typeof d.inScope === 'number' && d.inScope < 0.7;
  const lf = d.level !== 'best' && d.level !== 'plausible';
  if (d.level !== undefined && d.probability !== undefined && d.confidence !== undefined && d.inScope !== undefined) escFull++;
  if (cf) confFails++;
  if (sf) inScopeFails++;
  if (lf) levelFails++;
  const k = `${cf ? 'c' : ''}${sf ? 's' : ''}${lf ? 'l' : ''}`;
  if (k === 'c') gates.confOnly++;
  else if (k === 'cs') gates.confInScope++;
  else if (k === 'csl') gates.confInScopeLevel++;
  else if (k === 's') gates.inScopeOnly++;
  else if (k === 'sl') gates.inScopeLevel++;
  else if (k === 'cl') gates.confLevel++;
  if (!lf) {
    agreeEsc.push(t);
    escConfs.push(d.confidence); escInScopes.push(d.inScope); escProbs.push(d.probability);
  }
}
const nEsc = verdicts.escalate;
out.gates = {
  ...gates,
  confFails, confFailShare: r3(confFails / nEsc),
  inScopeFails, inScopeFailShare: r3(inScopeFails / nEsc),
  levelFails, levelFailShare: r3(levelFails / nEsc),
};
out.escFieldsComplete = escFull;
out.agreeRaw = {
  escalates: agreeEsc.length, share: r3(agreeEsc.length / nEsc),
  confMed: median(escConfs), confGe060: escConfs.filter((x) => x >= 0.6).length,
  inScopeMed: median(escInScopes), inScopeGe070: escInScopes.filter((x) => x >= 0.7).length,
  probMed: median(escProbs), probGe060: escProbs.filter((x) => x >= 0.6).length,
};

// latest completion per correlationId (log order)
const latestByCorr = new Map();
for (const t of completions) latestByCorr.set(t.corr, t);
{
  let esc = 0, agr = 0, cf = 0, sf = 0, lf = 0;
  for (const t of latestByCorr.values()) {
    const d = t.o.data || {};
    if (d.verdict !== 'escalate') continue;
    esc++;
    const c = typeof d.confidence === 'number' && d.confidence < 0.6;
    const s = typeof d.inScope === 'number' && d.inScope < 0.7;
    const l = d.level !== 'best' && d.level !== 'plausible';
    if (c) cf++;
    if (s) sf++;
    if (l) lf++;
    if (!l) agr++;
  }
  out.latestPerCorrelation = {
    correlations: latestByCorr.size, escalates: esc,
    agree: agr, agreeShare: r3(agr / esc),
    confFails: cf, inScopeFails: sf, levelFails: lf,
  };
}

// MAI rule mirror image: level in (best,plausible) AND prob>=0.6 AND inScope>=0.7
{
  let flips = 0; const flipsByGate = {};
  for (const t of agreeEsc) {
    const d = t.o.data || {};
    if (d.probability >= 0.6 && d.inScope >= 0.7) {
      flips++;
      const cf = d.confidence < 0.6, sf = d.inScope < 0.7, lf = false;
      const k = `${cf ? 'c' : ''}${sf ? 's' : ''}${lf ? 'l' : ''}` || 'none';
      flipsByGate[k] = (flipsByGate[k] || 0) + 1;
    }
  }
  const rem = nEsc - flips;
  let remInScopeFails = 0;
  for (const t of completions) {
    const d = t.o.data || {};
    if (d.verdict !== 'escalate') continue;
    if (typeof d.inScope === 'number' && d.inScope < 0.7) {
      const agreeRow = d.level === 'best' || d.level === 'plausible';
      const flipped = agreeRow && d.probability >= 0.6 && d.inScope >= 0.7;
      if (!flipped) remInScopeFails++;
    }
  }
  out.maiRule = { flips, flipsByGate, remainingEscalates: rem, remainingShare: r3(rem / completions.length), remainingInScopeFails: remInScopeFails };
}

// FIFO pairing: requests and terminals in log order per correlation
const queues = new Map(); // corr -> array of requests
const pairs = []; // {req, comp}
let unpairedComp = 0;
{
  const evts = [];
  for await (const o of jsonLines(coordPath)) {
    if (typeof o.type !== 'string' || !o.type.startsWith('jev.check.')) continue;
    if (!inWindow(o.at)) continue;
    evts.push(o);
  }
  for (const o of evts) {
    if (o.type === 'jev.check.requested') {
      const d = o.data || {};
      const ev = d.evidence == null ? 'none' : (d.evidence.capabilitySnapshot == null ? 'null' : 'present');
      const r = {
        corr: o.correlationId,
        taskLen: typeof d.task === 'string' ? d.task.length : null,
        decLen: typeof d.decision === 'string' ? d.decision.length : null,
        candLen: Array.isArray(d.candidates) ? d.candidates.length : null,
        ev, evCands: d.evidence != null && typeof d.evidence.candidates === 'number' ? d.evidence.candidates : null,
        at: o.at,
      };
      if (!queues.has(o.correlationId)) queues.set(o.correlationId, []);
      queues.get(o.correlationId).push(r);
    } else if (o.type === 'jev.check.completed') {
      const q = queues.get(o.correlationId);
      if (q && q.length > 0) pairs.push({ req: q.shift(), comp: o });
      else unpairedComp++;
    } else if (o.type === 'jev.check.failed') {
      const q = queues.get(o.correlationId);
      if (q && q.length > 0) q.shift();
    }
  }
}
let unpairedReq = 0;
for (const q of queues.values()) unpairedReq += q.length;
const pairedTaskAcc = [], pairedTaskEsc = [], pairedDecAcc = [], pairedDecEsc = [];
const pairedCandAcc = [], pairedCandEsc = [];
const allTaskLens = [];
let trunc2000 = 0;
for (const p of pairs) {
  const v = p.comp.data.verdict;
  if (p.req.taskLen !== null) {
    allTaskLens.push(p.req.taskLen);
    if (p.req.taskLen === 2000) trunc2000++;
    (v === 'accept' ? pairedTaskAcc : pairedTaskEsc).push(p.req.taskLen);
  }
  if (p.req.decLen !== null) (v === 'accept' ? pairedDecAcc : pairedDecEsc).push(p.req.decLen);
  if (p.req.candLen !== null) (v === 'accept' ? pairedCandAcc : pairedCandEsc).push(p.req.candLen);
}
// naive join: last request per correlation, every completion paired to it
const naiveTaskAcc = [], naiveTaskEsc = [], naiveCandAcc = [], naiveCandEsc = [];
for (const t of completions) {
  const r = lastReqByCorr.get(t.corr);
  if (!r) continue;
  const v = t.o.data.verdict;
  if (r.taskLen !== null) (v === 'accept' ? naiveTaskAcc : naiveTaskEsc).push(r.taskLen);
  if (r.candLen !== null) (v === 'accept' ? naiveCandAcc : naiveCandEsc).push(r.candLen);
}
out.pairing = {
  requests: requests.length, terminals: terminals.length,
  pairedCompletions: pairs.length, unpairedRequests: unpairedReq, unpairedCompletions: unpairedComp,
  taskLenMedAccept: median(pairedTaskAcc), taskLenMedEscalate: median(pairedTaskEsc),
  taskLenP90All: stats(allTaskLens).p90, taskLenTrunc2000: trunc2000,
  decisionMedAccept: median(pairedDecAcc), decisionMedEscalate: median(pairedDecEsc),
  candMedAccept: median(pairedCandAcc), candMedEscalate: median(pairedCandEsc),
  naiveTaskLenMedAccept: median(naiveTaskAcc), naiveTaskLenMedEscalate: median(naiveTaskEsc),
  naiveCandMedAccept: median(naiveCandAcc), naiveCandMedEscalate: median(naiveCandEsc),
};

// snapshot presence (paired basis)
let pEscNo = 0, pEscNoNone = 0, pEscNoNull = 0, pAccNo = 0, pAccNoNone = 0, pAccNoNull = 0;
let pWith = 0, pWithAcc = 0;
const accNoEvDates = {}, accNullDates = {};
for (const p of pairs) {
  const v = p.comp.data.verdict;
  if (p.req.ev === 'present') {
    pWith++;
    if (v === 'accept') pWithAcc++;
  } else {
    if (v === 'escalate') {
      pEscNo++;
      if (p.req.ev === 'none') pEscNoNone++; else pEscNoNull++;
    } else if (v === 'accept') {
      pAccNo++;
      const d = day(p.comp.at);
      if (p.req.ev === 'none') { pAccNoNone++; accNoEvDates[d] = (accNoEvDates[d] || 0) + 1; }
      else { pAccNoNull++; accNullDates[d] = (accNullDates[d] || 0) + 1; }
    }
  }
}
out.snapshot = {
  reqNoEvidence: requests.filter((r) => r.ev === 'none').length,
  reqNullSnapshot: requests.filter((r) => r.ev === 'null').length,
  reqSnapshotPresent: requests.filter((r) => r.ev === 'present').length,
  reqZeroEvidenceCands: requests.filter((r) => r.evCands === 0).length,
  reqZeroCandidates: requests.filter((r) => r.candLen === 0).length,
  pairedEscNoSnapshot: pEscNo, pairedEscNoSnapshotNoEv: pEscNoNone, pairedEscNoSnapshotNull: pEscNoNull,
  pairedAccNoSnapshot: pAccNo, pairedAccNoSnapshotNoEv: pAccNoNone, pairedAccNoSnapshotNull: pAccNoNull,
  pairedWithSnapshot: pWith, pairedWithSnapshotAccepts: pWithAcc,
  acceptRateWithSnapshot: r3(pWithAcc / pWith),
  acceptRateNoSnapshot: r3((pAccNo) / (pEscNo + pAccNo)),
  accNoSnapshotNoEvByDate: accNoEvDates, accNoSnapshotNullByDate: accNullDates,
};

// no-evidence pairs by completion date (S4): each completion paired FIFO with
// its own request; basis is paired rows, keyed by completion day
const noEvByDate = {};
for (const p of pairs) {
  if (p.req.ev !== 'none') continue;
  const d = day(p.comp.at);
  const e = noEvByDate[d] || (noEvByDate[d] = { count: 0, levels: {}, taskLens: [], confs: [] });
  e.count++;
  const lv = p.comp.data.level;
  e.levels[lv] = (e.levels[lv] || 0) + 1;
  if (p.req.taskLen !== null) e.taskLens.push(p.req.taskLen);
  if (typeof p.comp.data.confidence === 'number') e.confs.push(r3(p.comp.data.confidence));
}
for (const e of Object.values(noEvByDate)) {
  e.taskLenMin = e.taskLens.length ? Math.min(...e.taskLens) : null;
  e.taskLenMax = e.taskLens.length ? Math.max(...e.taskLens) : null;
  e.confs.sort((a, b) => a - b);
  delete e.taskLens;
}
out.noEvidenceByDate = noEvByDate;

// completions by date + latest-date accept detail
const byDate = {};
for (const t of completions) {
  const d = day(t.o.at);
  byDate[d] = byDate[d] || { completed: 0, escalate: 0, accept: 0 };
  byDate[d].completed++;
  if (t.o.data.verdict === 'escalate') byDate[d].escalate++;
  else if (t.o.data.verdict === 'accept') byDate[d].accept++;
}
const reqByDate = {};
for (const r of requests) {
  const d = day(r.at);
  reqByDate[d] = (reqByDate[d] || 0) + 1;
}
for (const [d, n] of Object.entries(reqByDate)) {
  byDate[d] = byDate[d] || { completed: 0, escalate: 0, accept: 0 };
  byDate[d].requested = n;
}
out.byDate = byDate;
{
  const dates = Object.keys(byDate).sort();
  const latest = dates[dates.length - 1];
  const acc = [];
  for (const p of pairs) {
    if (day(p.comp.at) !== latest || p.comp.data.verdict !== 'accept') continue;
    acc.push({
      agent: p.comp.agent ?? null,
      candidates: p.req.candLen, snapshot: p.req.ev === 'present',
      evCands: p.req.evCands, conf: r3(p.comp.data.confidence), inScope: r3(p.comp.data.inScope),
    });
  }
  out.latestDateSlice = { date: latest, ...byDate[latest], accepts: acc };
}

// most-checked correlation (worked-example basis)
{
  const byCorr = new Map();
  for (const t of completions) {
    if (!byCorr.has(t.corr)) byCorr.set(t.corr, []);
    byCorr.get(t.corr).push(t);
  }
  let top = [];
  for (const arr of byCorr.values()) if (arr.length > top.length) top = arr;
  const pairByRaw = new Map(pairs.map((p) => [p.comp.id, p.req]));
  out.mostChecked = {
    completions: top.length,
    projects: [...new Set(top.map((t) => t.o.project))],
    agents: [...new Set(top.map((t) => t.o.agent))],
    firstAt: top[0].o.at, lastAt: top[top.length - 1].o.at,
    rows: top.map((t) => ({
      verdict: t.o.data.verdict, level: t.o.data.level, p: r3(t.o.data.probability),
      conf: r3(t.o.data.confidence), inScope: r3(t.o.data.inScope),
      taskLen: pairByRaw.has(t.o.id) ? pairByRaw.get(t.o.id).taskLen : null,
    })),
  };
}

// ---- assessments: latest record per id ----
const byId = new Map();
let assessLines = 0;
for await (const o of jsonLines(assessPath)) {
  if (o.id === undefined) continue;
  if (before !== null && typeof o.updatedAt === 'string' && o.updatedAt > before) continue;
  assessLines++;
  const p = byId.get(o.id);
  if (!p || String(o.updatedAt) > String(p.updatedAt)) byId.set(o.id, o);
}
const idsByProject = {};
const outcome = { accept: 0, escalate: 0, unavailable: 0 };
const outcomeByProject = {};
const viaCounts = {};
const prov = { override: 0, direct: 0, policy: 0, mai: 0 };
const provA2m = { override: 0, direct: 0, policy: 0, mai: 0 };
let noJevStep = 0;
const noJevByProject = {};
let providerMissing = 0, providerJev = 0, providerMai = 0;
const providerMissingOutcomes = {};
const byType = {}, byTypeA2m = {}, byImpact = {}, byImpactA2m = {};
const bump = (m, k, f) => { m[k] = m[k] || { accept: 0, escalate: 0 }; m[k][f]++; };
const overrides = [];
const maiRows = [];
for (const o of byId.values()) {
  idsByProject[o.project] = (idsByProject[o.project] || 0) + 1;
  const j = o.steps && o.steps.jev;
  if (!j) {
    noJevStep++;
    noJevByProject[o.project] = (noJevByProject[o.project] || 0) + 1;
    continue;
  }
  const v = j.via === undefined || j.via === null ? 'null' : String(j.via);
  viaCounts[v] = (viaCounts[v] || 0) + 1;
  if (j.outcome === 'accept' || j.outcome === 'escalate' || j.outcome === 'unavailable') {
    outcome[j.outcome]++;
    outcomeByProject[o.project] = outcomeByProject[o.project] || { accept: 0, escalate: 0, unavailable: 0 };
    outcomeByProject[o.project][j.outcome]++;
  }
  const tt = (o.task && o.task.taskType) || 'unknown';
  const im = (o.task && o.task.impact) || 'unknown';
  if (j.outcome === 'accept' || j.outcome === 'escalate') {
    bump(byType, tt, j.outcome);
    bump(byImpact, im, j.outcome);
    if (o.project === 'agent2mind') { bump(byTypeA2m, tt, j.outcome); bump(byImpactA2m, im, j.outcome); }
  }
  if (j.provider === undefined || j.provider === null) {
    providerMissing++;
    providerMissingOutcomes[j.outcome] = (providerMissingOutcomes[j.outcome] || 0) + 1;
  } else if (j.provider === 'mai-decision') providerMai++;
  else if (j.provider === 'jev') providerJev++;
  if (j.outcome === 'accept') {
    let k;
    if (j.overriddenBy !== undefined && j.overriddenBy !== null) k = 'override';
    else if (v === 'policy') k = 'policy';
    else if (j.provider === 'mai-decision') k = 'mai';
    else k = 'direct';
    prov[k]++;
    if (o.project === 'agent2mind') provA2m[k]++;
  }
  if (j.overriddenBy !== undefined && j.overriddenBy !== null) {
    overrides.push({
      taskId: o.taskId ?? null, project: o.project, taskType: tt, impact: im,
      corr: o.correlationId, p: j.probability, conf: j.confidence,
      state: o.state, at: j.at, jevOutcome: j.jevOutcome ?? null,
    });
  }
  if (j.provider === 'mai-decision') {
    maiRows.push({
      taskId: o.taskId ?? null, taskType: tt, impact: im,
      p: r3(j.probability), conf: r3(j.confidence), state: o.state, at: j.at,
    });
  }
}

// join overrides to completions on (correlationId, probability, confidence)
const compByCorr = new Map();
for (const t of completions) {
  if (!compByCorr.has(t.corr)) compByCorr.set(t.corr, []);
  compByCorr.get(t.corr).push(t);
}
let joinMatched = 0, joinAmbiguous = 0, joinAgree = 0, joinObject = 0;
let joinAgreeA2m = 0, joinObjectA2m = 0;
for (const ovr of overrides) {
  const arr = compByCorr.get(ovr.corr) || [];
  const hits = arr.filter((t) => t.o.data.probability === ovr.p && t.o.data.confidence === ovr.conf);
  const classes = new Set(hits.map((t) => (t.o.data.level === 'best' || t.o.data.level === 'plausible') ? 'agree' : 'object'));
  if (hits.length >= 1 && classes.size === 1) {
    joinMatched++;
    if (classes.has('agree')) { joinAgree++; if (ovr.project === 'agent2mind') joinAgreeA2m++; }
    else { joinObject++; if (ovr.project === 'agent2mind') joinObjectA2m++; }
  } else {
    joinAmbiguous++;
  }
}
const ovStates = {}, ovStatesA2m = {}, ovByProject = {};
for (const ovr of overrides) {
  ovStates[ovr.state] = (ovStates[ovr.state] || 0) + 1;
  ovByProject[ovr.project] = (ovByProject[ovr.project] || 0) + 1;
  if (ovr.project === 'agent2mind') ovStatesA2m[ovr.state] = (ovStatesA2m[ovr.state] || 0) + 1;
}
const ovByDate = {};
for (const ovr of overrides) {
  const d = day(ovr.at);
  ovByDate[d] = ovByDate[d] || [];
  ovByDate[d].push({ taskId: ovr.taskId, taskType: ovr.taskType, impact: ovr.impact, p: r3(ovr.p), conf: r3(ovr.conf), state: ovr.state });
}

// N2 context: conf-only escalates are coordination rows (no impact field), so a
// routine-impact slice of them is unmeasurable here; ge030 counts conf-only
// rows already at/above the 0.3 bar R1(b) names.
out.assessments = {
  lines: assessLines, ids: byId.size, idsByProject,
  noJevStep, noJevStepByProject: noJevByProject,
  outcome, outcomeByProject, via: viaCounts,
  provenance: prov, provenanceAgent2mind: provA2m,
  providerMissing, providerMissingOutcomes, providerJevStored: providerJev, providerMai,
  byType, byTypeAgent2mind: byTypeA2m, byImpact, byImpactAgent2mind: byImpactA2m,
  overrides: {
    total: overrides.length, byProject: ovByProject,
    joinMatched, joinAmbiguous, agree: joinAgree, object: joinObject,
    agreeAgent2mind: joinAgreeA2m, objectAgent2mind: joinObjectA2m,
    states: ovStates, statesAgent2mind: ovStatesA2m, byDate: ovByDate,
  },
  maiRows,
  confOnly: {
    count: gates.confOnly, ge030: agreeEsc.filter((t) => {
      const d = t.o.data; return d.confidence >= 0.3 && d.inScope >= 0.7;
    }).length,
  },
};

console.log(JSON.stringify(out, null, 1));