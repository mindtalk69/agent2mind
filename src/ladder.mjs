import fs from 'node:fs';
import path from 'node:path';
import { parseRoutingLog, resultWeight } from './health.mjs';
import { defaultCoordinators } from './orchestrator-owner.mjs';

// The dispatch ladder: for each task type, the order in which the fleet should try
// workers. It is compiled from the routing logs the same way a wiki page is compiled
// from sources — the evidence is already on disk, it just was never written down as
// an ordered, citable answer.
//
// Two rules keep it honest:
//   1. a rung with no history is not "good", it is untested — it sits at the prior;
//   2. every rung carries the log lines it was built from, so the order can be argued with.

const DAY = 86400000;
export const PRIOR = 0.5;          // a lane with no evidence scores 50
export const PRIOR_WEIGHT = 3;     // "a lane exists only after ~3 logged dispatches"
export const HALF_LIFE_DAYS = 45;  // stale evidence fades, it never disappears

// The policy's task-type vocabulary, with the words the logs actually use for it.
// A dispatch can land in more than one bucket ("UI page + tests" exercised both).
export const TYPES = [
  { id: 'core', label: 'core implementation', re: /\bcore\b|engine|algorithm|logic|backend|\bfeature\b|implementation|worker|sweeper|matching/i },
  { id: 'ui', label: 'UI & frontend', re: /\bui\b|front[ -]?end|\bpages?\b|\bpanels?\b|\bscreens?\b|\bcomponents?\b|wiring|\bcss\b|layout|style/i },
  { id: 'tests', label: 'tests & CI', re: /\btests?\b|\bspec\b|\bci\b/i },
  { id: 'docs', label: 'docs & writing', re: /\bdocs?\b|readme|runbook|manual|guide|kunci/i },
  { id: 'perf', label: 'perf & refactor', re: /\bperf\b|refactor|optimi[sz]e|speed|latency/i },
  { id: 'api', label: 'API & integration', re: /\bapi\b|integration|endpoint|\broutes?\b|\bdb\b|\bsql\b|loader/i },
  { id: 'tail', label: 'long-tail fixes', re: /\btail\b|\bfix\b|\bbug\b/i },
  { id: 'migration', label: 'migration', re: /migrat/i },
  { id: 'research', label: 'research & spikes', re: /research|spike|riset|explor|prototype|\beval/i },
  { id: 'review', label: 'review & second opinion', re: /\breview\b|second[ -]?opinion|audit/i }
];

// Failures that are the worker's own doing. Billing/auth/model problems are the
// dispatcher's or the provider's, so they are reported but not scored against a lane.
const PENALTY = { scope: 0.6, timeout: 0.85, process: 0.85 };

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const oneLine = (s, max = 160) => String(s || '').replace(/\s+/g, ' ').replace(/[|`]/g, '/').trim().slice(0, max);

export function canonicalTypes(label) {
  const text = String(label || '');
  return TYPES.filter((t) => t.re.test(text)).map((t) => t.id);
}

export function recency(date, now = new Date()) {
  const t = Date.parse(`${date}T12:00:00Z`);
  if (!Number.isFinite(t)) return 0.2;
  const age = Math.max(0, (now.getTime() - t) / DAY);
  return clamp(Math.pow(0.5, age / HALF_LIFE_DAYS), 0.15, 1);
}

// "How cleanly did this dispatch land", 0..1. The result column is the outcome;
// the note only downgrades it for failures the worker owned.
export function quality(row) {
  const penalty = (row.classes || []).reduce((q, c) => q * (PENALTY[c] || 1), 1);
  return resultWeight(row.result) * penalty;
}

// Read every project's routing log once, tagged with the project it came from.
// Fleet-wide evidence matters: a stack with 0 local dispatches still has history
// elsewhere, and pretending otherwise is how a lane gets chosen on vibes.
export function collectRows(projects) {
  const rows = [];
  for (const p of projects || []) {
    let text = '';
    try { text = fs.readFileSync(path.join(p.dir, 'tasks', 'ROUTING-LOG.md'), 'utf8'); } catch { continue; }
    for (const r of parseRoutingLog(text)) rows.push({ ...r, project: p.name });
  }
  // The logs are append-only, but a backfill or a multi-project collect can put
  // a newer row before an older one. Evidence, "last" and the citation slice
  // must all read chronologically, so sort once here.
  rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return rows;
}

function scoreRung(agent, rows, { type, scope, policyOrder, now, laneCfg }) {
  const mine = rows.filter((r) => r.agent === agent.id);
  let weight = 0;
  let weighted = 0;
  for (const r of mine) {
    const w = recency(r.date, now);
    weight += w;
    weighted += w * quality(r);
  }
  const score = Math.round(100 * ((weighted + PRIOR * PRIOR_WEIGHT) / (weight + PRIOR_WEIGHT)));
  const clean = mine.filter((r) => resultWeight(r.result) >= 0.75 && quality(r) >= 0.75).length;
  const repairs = mine.filter((r) => (r.classes || []).includes('repair')).length;
  const last = mine.length ? mine[mine.length - 1].date : null;
  let confidence = mine.length >= 8 ? 'strong' : mine.length >= 3 ? 'evidence' : mine.length ? 'thin' : 'none';
  if (scope === 'fleet' && confidence === 'strong') confidence = 'evidence';

  const reasons = [];
  if (mine.length) {
    reasons.push(`${mine.length} ${type} dispatch${mine.length === 1 ? '' : 'es'} ${scope === 'project' ? 'in this project' : 'across the fleet'}`);
    reasons.push(`${clean} landed clean`);
    if (repairs) reasons.push(`${repairs} needed the owner to repair`);
    reasons.push(`last ${last}`);
  } else {
    reasons.push(`no ${type} history — placed by policy`);
  }

  const model = (agent.model && agent.model.value) || (agent.models || [])[0] || null;
  const fallbacks = (agent.models || []).filter((m) => m !== model).slice(0, 2);

  return {
    agent: agent.id,
    lane: agent.lane || '',
    score,
    confidence,
    basis: mine.length ? scope : 'policy',
    dispatches: mine.length,
    clean,
    repairs,
    last,
    model,
    fallbacks,
    // Effort is a configured value, not a guess derived from history. If the
    // project lane does not set one, the ladder does not invent one.
    effort: laneCfg && laneCfg.effort ? laneCfg.effort : '',
    policyRank: policyOrder,
    reasons,
    evidence: mine.slice(-2).map((r) => ({ date: r.date, result: r.result, note: oneLine(r.note, 140) }))
  };
}

export function buildLadder({ project, rows, scan, strategy, policy, now = new Date(), maxRungs = 6 } = {}) {
  const proj = (scan.projects || []).find((p) => p.name === project);
  if (!proj) throw new Error(`unknown project: ${project}`);
  // A caller may pass raw rows (CLI collects them, tests build them); make the
  // chronology an invariant here, not a convention of one caller.
  rows = [...(rows || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const agents = (scan.agents || []).filter((a) => a);
  const coordinators = new Set([...(policy?.coordinators || defaultCoordinators(policy)), 'lead']);
  const rules = (policy && policy.rules) || {};
  const typeIds = Object.keys(rules).length ? Object.keys(rules) : TYPES.map((t) => t.id);
  const labelOf = (id) => (TYPES.find((t) => t.id === id) || {}).label || id;
  const laneCfg = (strategy && strategy.projects && strategy.projects[project] && strategy.projects[project].lanes) || {};

  const buckets = new Map(typeIds.map((id) => [id, []]));
  const unknown = new Map();
  const observeUnknown = (key, r) => {
    const u = unknown.get(key) || { label: key, dispatches: 0, projects: new Set(), agents: new Set() };
    u.dispatches++;
    u.projects.add(r.project);
    u.agents.add(r.agent);
    unknown.set(key, u);
  };
  for (const r of rows || []) {
    const ids = canonicalTypes(r.lane);
    const matched = ids.filter((id) => buckets.has(id));
    // A label can exercise a known type and an unknown one ("UI page + tests"
    // with no tests rule). File it in both rather than silently dropping the
    // half the policy cannot order.
    for (const id of matched) buckets.get(id).push(r);
    const missed = ids.filter((id) => !buckets.has(id));
    if (missed.length) for (const id of missed) observeUnknown(id, r);
    else if (!ids.length) observeUnknown(oneLine(r.lane, 60) || '(blank)', r);
  }

  const active = agents.filter((a) => !coordinators.has(a.id) && a.ready && a.dispatchable !== false && (a.models || []).length);
  const excluded = agents
    .filter((a) => !active.includes(a))
    .map((a) => ({
      agent: a.id,
      lane: a.lane || '',
      reason: coordinators.has(a.id) ? 'coordinator, not a worker'
        : !a.ready ? 'binary not on PATH'
          : 'no switchable model catalog (vendor-locked)',
      dispatches: (rows || []).filter((r) => r.agent === a.id).length
    }));

  const types = typeIds.map((id) => {
    const all = buckets.get(id) || [];
    const here = all.filter((r) => r.project === project);
    const scope = here.length >= 2 ? 'project' : all.length ? 'fleet' : 'none';
    const used = scope === 'project' ? here : all;
    // An empty array is a real policy answer ("nobody"), not "no rule". Only a
    // missing rule falls back to the whole active roster.
    const order = Array.isArray(rules[id]) ? rules[id] : null;
    // The policy is the envelope: an agent outside it could not be dispatched to
    // this task type even if it had history, so it is a gap to report, not a rung.
    const allowed = new Set(order || active.map((a) => a.id));
    const eligible = active.filter((a) => allowed.has(a.id));
    const gaps = [...allowed]
      .filter((agentId) => !eligible.some((a) => a.id === agentId))
      .map((agentId) => {
        const a = agents.find((x) => x.id === agentId);
        return {
          agent: agentId,
          reason: !a ? 'not in the roster'
            : coordinators.has(agentId) ? 'coordinator, not a worker'
              : !a.ready ? 'binary not on PATH'
                : 'no switchable model catalog (vendor-locked)'
        };
      });
    const rungs = eligible
      .map((a) => scoreRung(a, used, { type: id, scope, policyOrder: order ? order.indexOf(a.id) : -1, now, laneCfg: laneCfg[a.id] }))
      .sort((x, y) => y.score - x.score
        || (x.policyRank < 0 ? 99 : x.policyRank) - (y.policyRank < 0 ? 99 : y.policyRank)
        || y.dispatches - x.dispatches
        || x.agent.localeCompare(y.agent))
      .slice(0, maxRungs);
    const history = {};
    for (const r of all) history[r.agent] = (history[r.agent] || 0) + 1;
    return {
      id, label: labelOf(id), scope, dispatches: all.length, projectDispatches: here.length,
      history,
      allowed: [...allowed], ignored: active.filter((a) => !allowed.has(a.id)).map((a) => a.id),
      gaps, rungs
    };
  });

  const leaders = types
    .filter((t) => t.rungs.length && t.rungs[0].dispatches)
    .map((t) => ({ type: t.label, agent: t.rungs[0].agent, score: t.rungs[0].score, dispatches: t.rungs[0].dispatches }));
  const unproven = types
    .filter((t) => t.rungs.length && t.rungs.every((r) => !r.dispatches))
    .map((t) => t.label);
  const concerns = [];
  for (const t of types) {
    if (!t.rungs.length) continue;
    const top = t.rungs[0];
    if (!top.dispatches) {
      const tested = t.rungs.find((r) => r.dispatches);
      if (tested) concerns.push(`${t.label}: ${top.agent} leads with no history while ${tested.agent} has ${tested.dispatches}`);
    } else if (top.score < PRIOR * 100) {
      concerns.push(`${t.label}: ${top.agent} leads at ${top.score}, below the ${PRIOR * 100} prior`);
    }
  }

  const projects = [...new Set((rows || []).map((r) => r.project))];
  const dates = (rows || []).map((r) => r.date).sort();
  const notes = [];
  if (!rows || !rows.length) notes.push('no routing history on this machine — this ladder is the policy, not evidence');
  if (types.every((t) => t.scope === 'none') && rows && rows.length) notes.push('no dispatch matched a policy task type; see "outside the policy vocabulary"');
  if (types.some((t) => t.scope === 'fleet')) notes.push('some rungs use fleet-wide history because this project has fewer than 2 dispatches for that task type');
  if (unknown.size) notes.push(`${[...unknown.values()].reduce((n, u) => n + u.dispatches, 0)} dispatches use task types the policy has no rule for`);
  notes.push('rung order is a recommendation; the dispatcher still owns the dispatch, and coordinators are never rungs');

  return {
    project,
    generated: now.toISOString(),
    strategy: { apply: !!(strategy?.projects?.[project]?.apply), lanes: strategy?.projects?.[project]?.agents || [] },
    evidence: {
      rows: (rows || []).length,
      projects,
      from: dates[0] || null,
      to: dates[dates.length - 1] || null
    },
    policy: { maxAgents: policy?.maxAgents ?? null, autoDispatch: policy?.autoDispatch?.enabled ?? false },
    types,
    summary: { leaders, unproven, concerns },
    excluded,
    unknown: [...unknown.values()].map((u) => ({
      label: u.label, dispatches: u.dispatches,
      projects: [...u.projects].sort(), agents: [...u.agents].sort()
    })).sort((a, b) => b.dispatches - a.dispatches || a.label.localeCompare(b.label)),
    notes
  };
}

export function renderMarkdown(ladder) {
  const L = [];
  const e = ladder.evidence;
  L.push(`# Dispatch ladder — ${ladder.project}`, '');
  L.push(`_Compiled by agent2mind from ${e.rows} routing-log line${e.rows === 1 ? '' : 's'}` +
    `${e.projects.length ? ` across ${e.projects.length} project${e.projects.length === 1 ? '' : 's'}` : ''}` +
    `${e.from ? `, ${e.from} → ${e.to}` : ''}._`);
  L.push('');
  L.push('Order is the fallback order: try rung 1, drop to rung 2 when it fails. `score` is the');
  L.push(`recency-weighted result quality (${HALF_LIFE_DAYS}-day half-life), shrunk toward ${Math.round(PRIOR * 100)} by a`);
  L.push(`${PRIOR_WEIGHT}-dispatch prior — so three clean dispatches are evidence, one is a hint.`);
  L.push('Each rung cites its two most recent log lines; edit the logs, not this file.', '');
  L.push('A dispatch can count toward more than one task type: "UI page + tests" is evidence for');
  L.push('both `ui` and `tests`, because it exercised both.', '');

  if (ladder.summary.leaders.length) {
    L.push('## Where the evidence points', '');
    for (const s of ladder.summary.leaders) L.push(`- ${s.type} → **${s.agent}** (${s.score}, ${s.dispatches} dispatch${s.dispatches === 1 ? '' : 'es'})`);
    if (ladder.summary.unproven.length) L.push(`- no evidence for any allowed rung: ${ladder.summary.unproven.join(', ')} — these ladders are policy, not history`);
    for (const c of ladder.summary.concerns) L.push(`- concern: ${c}`);
    L.push('');
  }

  for (const t of ladder.types) {
    const hasEvidence = t.scope !== 'none';
    L.push(`## ${t.label} — ${t.dispatches} logged`, '');
    if (!hasEvidence) L.push('_No evidence for this task type; this is policy order._', '');
    for (const g of t.gaps) L.push(`_Policy names ${g.agent} for this type, but it is not dispatchable: ${g.reason}._`, '');
    if (t.dispatches && t.rungs.every((r) => !r.dispatches)) {
      const who = Object.entries(t.history).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([a, n]) => `${a} ×${n}`).join(', ');
      L.push(`_History exists, but none for the agents this policy allows: ${who}._`, '');
    }
    for (const [i, r] of t.rungs.entries()) {
      const bits = [`score ${r.score}`, r.confidence === 'none' ? 'no history' : r.confidence];
      if (r.dispatches) bits.push(`${r.dispatches} dispatch${r.dispatches === 1 ? '' : 'es'}`);
      if (r.last) bits.push(`last ${r.last}`);
      if (r.effort) bits.push(`effort ${r.effort}`);
      L.push(`${i + 1}. **${r.agent}** — ${bits.join(' · ')}`);
      if (r.model) {
        L.push(`   model \`${r.model}\`${r.fallbacks.length ? `, fallback ${r.fallbacks.map((m) => `\`${m}\``).join(', ')}` : ''}`);
      }
      for (const ev of r.evidence) L.push(`   > ${ev.date} · ${oneLine(ev.result, 40)}${ev.note ? ` · ${ev.note}` : ''}`);
      if (!r.dispatches) L.push(`   > ${r.reasons[0]}`);
      L.push('');
    }
  }

  if (ladder.excluded.length) {
    L.push('## Not on the ladder', '');
    for (const x of ladder.excluded) L.push(`- **${x.agent}** — ${x.reason}${x.dispatches ? ` (${x.dispatches} logged dispatches)` : ''}`);
    L.push('');
  }
  if (ladder.unknown.length) {
    L.push('## Outside the policy vocabulary', '');
    L.push('These task types have history but no `routing-policy.json` rule, so no ladder can order them:', '');
    for (const u of ladder.unknown) L.push(`- \`${u.label}\` × ${u.dispatches} — ${u.agents.join(', ')}`);
    L.push('');
  }
  if (ladder.notes.length) {
    L.push('## Notes', '');
    for (const n of ladder.notes) L.push(`- ${n}`);
    L.push('');
  }
  L.push(`_Regenerate: \`node src/cli.mjs ladder ${ladder.project} --write\`. Do not hand-edit — this page is derived._`, '');
  return L.join('\n');
}
