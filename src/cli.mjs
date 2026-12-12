import { scanAll, scanProjectInventory } from './scan.mjs';
import { fleetHealth, parseRoutingLog, spendFromSessions, gateStats } from './health.mjs';
import * as S from './strategy.mjs';
import { scaffold, scaffoldStacks, bootstrapPlan, bootstrapApply } from './scaffold.mjs';
import { toolingPlan, toolingApply } from './tooling.mjs';
import { planMcpRegistration, applyMcpRegistration } from './mcp-register.mjs';
import { thirdPartyText } from './third-party.mjs';
import { collectRows, buildLadder, renderMarkdown } from './ladder.mjs';
import { loadRoutingPolicy } from './routing.mjs';
import { scanProject, lintDocs, renderAgents, renderClaude, renderGemini } from './context.mjs';
import { docsOwner, ORCHESTRATOR_START, upsertOrchestrator } from './orchestrator.mjs';
import { renderPolicy, upsertPolicyPointer, upsertPolicyDoc, POLICY_REL } from './policy.mjs';
import { validateLane, readFleet, selectLane, laneRunModel, pinRunEvidence, probeLane } from './lane.mjs';
import { loadRoles, roleConfig } from './role-config.mjs';
import { resolveOwner } from './orchestrator-owner.mjs';
import { orchestratorLaunchCommand } from './role-apply.mjs';
import { auditMarkdown, dispatchRuns } from './fleet-audit.mjs';
import { runFleetAudit } from './audit-schedule.mjs';
import { evaluateAssignment, assignmentRecord, appendAssignmentRecord, defaultAssignmentLog, completeException, isPreparationTask } from './delegation.mjs';
import {
  createPlanStore, draftPlan, startPreparation, submitPlan, validatePlan, applyValidation, finalizePlan,
  authorizePlan, dispatchGate, markDispatched, markTaskAccepted, amendPlan, cancelPlan, recordDecisionReview,
  recordSkillUse, recordReview, planSummary, acceptPlan, defaultPlanStore
} from './plan.mjs';
import { recordCoordination, readCoordination, deriveCoordination, readCoordinationInbox } from './coordination.mjs';
import { planSweeps, sweepShellScript, sweepSummary } from './sweeps.mjs';
import { buildCapacity, laneFreshness, laneModelAvailability } from './capacity.mjs';
import { modelRowFromScan } from './capabilities.mjs';
import { backupFile } from './backup.mjs';
import * as OR from './openrouter.mjs';
import * as AA from './keys.mjs';
import * as PR from './provider-registry.mjs';
import { providerKeyInfo, readProviderKey, saveProviderKey, removeProviderKey, testProviderCredential } from './provider-vault.mjs';
import { providerEnvKey } from './provider-kinds.mjs';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { parseArgs } from 'node:util';
import * as P from './paths.mjs';

async function readLaneRunEvidence(projectRoot, scan, found, lane, routerModels) {
  let runs = [];
  // Reuse the audit's history location and flag cutoff while loading only this agent's runs.
  const { report, error } = await runFleetAudit({ projectRoot, scan, deps: {
    readFleet: () => ({ ...found, fleet: { ...found.fleet, lanes: [lane] } }),
    dispatchRuns: async (options) => {
      runs = await dispatchRuns(options);
      return runs;
    }
  } });
  if (error) return { error };
  const { flagsChangedAt } = report.summary;
  return { flagsChangedAt, evidence: pinRunEvidence(lane, runs, { flagsChangedAt, routerModels }) };
}

const cmd = process.argv[2] || 'scan';
if (cmd === 'hermes') await import('./hermes-cli.mjs'); // exits; needs no machine scan
if (cmd === 'claude-hooks') { // exits; needs no machine scan
  const { runClaudeHooksCli } = await import('./claude-hooks.mjs');
  process.exit(runClaudeHooksCli(process.argv.slice(3), { home: P.HOME }));
}
let cachedScan;
const getScan = () => (cachedScan ??= scanAll());
let cachedStrategy;
const getStrategy = () => (cachedStrategy ??= S.loadStrategy(getScan()));

function getHealth() {
  const rows = [];
  for (const p of getScan().projects) { try { rows.push(...parseRoutingLog(fs.readFileSync(path.join(p.dir, 'tasks', 'ROUTING-LOG.md'), 'utf8'))); } catch {} }
  return fleetHealth(rows);
}

if (cmd === 'scan') {
  const scan = getScan();
  const health = getHealth();
  console.log(`home ${scan.home} · orca ${scan.orca || 'n/a'}`);
  for (const a of scan.agents) {
    const h = health.agents[a.id] || {};
    console.log(`${(a.ready ? 'ON ' : 'off')} ${a.id.padEnd(9)} ${String(a.model.value || '—').padEnd(34)} score ${String(h.score ?? '—').padStart(3)}  dispatches ${String(h.dispatches ?? 0).padStart(3)}  ${h.lastDate || ''}`);
  }
  const t = health.totals;
  const coords = scan.coordinators || [];
  if (coords.length) {
    console.log(`\ncoordinators (account ${scan.account || '?'}; observed, never workers)`);
    for (const c of coords) {
      const where = c.bin ? (c.found ? c.path : 'not on PATH') : 'service · no CLI';
      console.log(`     ${c.id.padEnd(8)} ${String(c.role).padEnd(21)} ${where}`);
    }
  }
  console.log(`\nfailures: ${Object.entries(t).filter(([k]) => k !== 'dispatches' && t[k]).map(([k, v]) => `${k}=${v}`).join(' ') || 'none'}`);
  const sp = spendFromSessions();
  console.log(`tokens: ${sp.total.total.toLocaleString()} total (${sp.total.input.toLocaleString()} in / ${sp.total.output.toLocaleString()} out) from ${sp.scanned} session files`);
  const g = gateStats();
  console.log(`gate: ${g ? `${g.runs} runs, ${g.accept} accept / ${g.escalate} escalate` : 'no log'}`);
  process.exit(0);
}
if (cmd === 'plan') {
  const plan = S.buildPlan(getStrategy(), getScan(), { updateClaudeMd: process.argv.includes('--claude-md') });
  for (const c of plan.changes) {
    console.log(`\n[${c.kind}] ${c.file}`);
    const b = c.before.split('\n').length, a = c.after.split('\n').length;
    console.log(`  ${b} → ${a} lines`);
  }
  console.log(`\n${plan.changes.length} file(s) would change; ${plan.privileged.length} privileged item(s) need sudo.`);
  for (const w of plan.warnings || []) console.log(`warning: ${w}`);
  process.exit(0);
}
if (cmd === 'apply') {
  const yes = process.argv.includes('--yes');
  const plan = S.buildPlan(getStrategy(), getScan(), { updateClaudeMd: process.argv.includes('--claude-md') });
  const res = S.applyPlan(plan, { confirm: yes });
  console.log(JSON.stringify(res, null, 2));
  process.exit(res.applied ? 0 : 1);
}
if (cmd === 'orchestrator') {
  const name = process.argv[3];
  if (!name) { console.error('usage: node src/cli.mjs orchestrator <project>'); process.exit(2); }
  const project = (await scanProjectInventory()).find((p) => p.name === name);
  if (!project) { console.error(`unknown project: ${name}`); process.exit(2); }
  if (!Array.isArray(project.fleet?.lanes)) {
    console.error(`missing or invalid fleet.json at ${project.fleetPath}`);
    process.exit(2);
  }
  const owner = resolveOwner(project.fleet.policy);
  if (!owner.ok) { console.error(owner.error); process.exit(2); }
  try {
    const launch = orchestratorLaunchCommand(owner, path.resolve(project.dir));
    console.log(`Profile: ${owner.profile}`);
    console.log(launch);
  } catch (e) { console.error(e.message); process.exit(2); }
  process.exit(0);
}
if (cmd === 'key') {
  const sub = process.argv[3] || 'show';
  if (sub === 'aa') {
    const action = process.argv[4] || 'show';
    if (action === 'show') {
      const info = AA.aaKeyInfo();
      console.log(info.found ? `AA key: ${info.masked}  from ${info.source}` : 'no AA key (env AA_API_KEY, ~/.config/agent2mind/aa.key, ~/.hermes/.env)');
      console.log(`hermes config: ${info.hermesConfig} ${info.configHasAA ? 'has artificial-analysis' : 'MISSING artificial-analysis'}`);
      process.exit(0);
    }
    if (action === 'set') {
      try {
        const raw = fs.readFileSync(0, 'utf8');
        const saved = AA.saveAaKey(raw);
        console.log(`saved AA key ${saved.masked} to ${saved.stateFile} (mode 600); synced ${saved.sync.file}`);
        process.exit(0);
      } catch (e) { console.error(String((e && e.message) || e)); process.exit(1); }
    }
    if (action === 'test') {
      const key = AA.readAaKey();
      if (!key) { console.error('no AA key found'); process.exit(1); }
      const t = await AA.testAaKey(key);
      console.log(JSON.stringify(t, null, 2));
      process.exit(t.ok ? 0 : 1);
    }
    if (action === 'rm') {
      const r = AA.removeAaKey();
      console.log(r.removed ? 'AA key file removed; AA_API_KEY removed from ~/.hermes/.env' : 'no stored AA key file; AA_API_KEY removed from ~/.hermes/.env if present');
      process.exit(0);
    }
    console.error('usage: node src/cli.mjs key aa show|set|test|rm');
    process.exit(2);
  }
  if (sub === 'show') {
    const info = OR.keyInfo();
    console.log(info.found ? `key: ${info.masked}  from ${info.source}` : 'no key found (env OPENROUTER_API_KEY, ~/.config/agent2mind/openrouter.key, pi auth.json, opencode auth.json)');
    const cr = OR.creditsCache();
    if (cr.ok) console.log(`credits: ${cr.remaining ?? '?'} of ${cr.limit ?? 'no cap'} (used ${cr.usage ?? 0})`);
    process.exit(0);
  }
  if (sub === 'set') {
    try {
      const raw = fs.readFileSync(0, 'utf8'); // stdin, so the secret never enters shell history
      const r = OR.saveKey(raw);
      console.log('saved ' + r.masked + ' to ' + r.source + ' (mode 600)');
      process.exit(0);
    } catch (e) { console.error(String((e && e.message) || e)); process.exit(1); }
  }
  if (sub === 'rm') { console.log(OR.removeKey() ? 'key file removed (pi/opencode auth untouched)' : 'no key file to remove'); process.exit(0); }
}
if (cmd === 'lane') {
  const scan = getScan();
  // `lane <project>` takes a project name (as every other command does) or a path.
  const arg = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : '';
  const project = arg ? ((scan.projects || []).find((p) => p.name === arg)?.dir || path.resolve(arg)) : process.cwd();
  const lane = process.argv.includes('--lane') ? process.argv[process.argv.indexOf('--lane') + 1] || '' : '';
  const agent = process.argv.includes('--agent') ? process.argv[process.argv.indexOf('--agent') + 1] || '' : '';
  const dispatcher = process.argv.includes('--dispatcher') ? process.argv[process.argv.indexOf('--dispatcher') + 1] || '' : '';
  const found = readFleet(project);
  const picked = found.error ? { error: found.error } : selectLane(found.fleet, { lane, agent });
  const observed = scan.agents.find((a) => a.id === picked.lane?.agent);
  const reverify = process.argv.includes('--reverify');
  const probe = process.argv.includes('--probe');
  let verificationBackup = null;
  let runEvidence = null;
  let runModel = picked.lane ? laneRunModel(picked.lane, observed) : null;
  if (reverify && (picked.error || !observed?.ready)) {
    console.error('lane: cannot reverify: ' + (picked.error || 'ready agent with an observed model required'));
    process.exit(2);
  }
  if (probe) {
    if (picked.error || !observed) {
      console.error(`probe failed: ${picked.error || `agent "${picked.lane.agent}" is not registered`}`);
      process.exit(2);
    }
    const result = probeLane(picked.lane, observed);
    if (!result.ok) {
      console.error(`probe failed: ${result.reason}`);
      process.exit(2);
    }
    if (!reverify) {
      console.log(`probe ok: ${observed.id} ${result.used}`);
      process.exit(0);
    }
    runEvidence = { branch: 'probe', at: result.at, used: result.used, via: 'probe' };
    runModel = result.used;
  } else if (reverify) {
    const { model: pin, flags } = picked.lane;
    const modelFlags = String(flags || '').matchAll(/(?:^|\s)(?:--model|-m)\s+(?:"([^"]*)"|'([^']*)'|([^\s'"]+))(?=\s|$)/g);
    if (pin && !observed.advertised?.includes(pin) && [...modelFlags].some(([, double, single, bare]) => (double ?? single ?? bare) === pin)) {
      const { flagsChangedAt, evidence, error } = await readLaneRunEvidence(project, scan, found, picked.lane, observed.routerModels);
      if (!evidence) {
        console.error('lane: cannot reverify: ' + (error || `${observed.id} does not list ${pin} and no run since ${flagsChangedAt ?? 'ever'} used it`));
        process.exit(2);
      }
      runEvidence = evidence;
      runModel = pin;
    }
  }
  if (reverify) {
    if (!runModel) {
      console.error('lane: cannot reverify: ready agent with an observed model required');
      process.exit(2);
    }
    verificationBackup = backupFile(found.file);
    picked.lane.model = runModel;
    picked.lane.verifiedAt = new Date().toISOString();
    if (runEvidence) picked.lane.verifiedBy = probe ? `probe ${runEvidence.at}` : `run ${runEvidence.branch} ${runEvidence.at}`;
    delete picked.lane.staleReason;
    fs.writeFileSync(found.file, JSON.stringify(found.fleet, null, 2) + '\n');
    if (runEvidence) {
      const used = runEvidence.used ?? 'unknown';
      const message = `verified from run evidence: ${runEvidence.branch} ${runEvidence.at}${runEvidence.via
        ? ` via ${runEvidence.via} (used ${used})`
        : ` used ${used}`}`;
      if (process.argv.includes('--json')) console.error(message);
      else console.log(message);
    }
  }
  const freshness = picked.lane ? laneFreshness(picked.lane, { liveModel: runModel, freshnessDays: found.fleet.policy?.freshnessDays }) : null;
  const modelMismatch = !!(freshness && picked.lane?.model && freshness.liveModel && picked.lane.model !== freshness.liveModel);
  const staleReason = freshness?.stale ? freshness.reasons.join('; ') : null;
  // Lane validation reads via as a router model. For a probe, only used names a model.
  const modelEvidence = probe ? { used: runEvidence.used } : runEvidence;
  const r = validateLane({ projectRoot: project, lane, agent, dispatcher, scan: scan.agents, runEvidence: modelEvidence });
  const view = {
    ok: r.ok, projectRoot: r.projectRoot, fleetPath: r.fleetPath, lane: r.lane, agent: r.agent,
    capabilities: r.lane?.capabilities || [], generalist: !!r.lane?.generalist, coverage: r.coverage,
    freshness, modelMismatch, staleReason, verificationBackup, model: r.model, flags: r.flags, envVar: r.envVar, checks: r.checks, errors: r.errors, warnings: r.warnings
  };
  if (process.argv.includes('--json')) { console.log(JSON.stringify(view, null, 2)); process.exit(r.ok ? 0 : 2); }
  console.log(`${r.ok ? 'ok' : 'blocked'}  ${r.lane ? `${r.lane.agent} / ${r.lane.lane || '(lane)'}` : '(no lane)'}  ${r.model || '(no model)'}`);
  console.log(`fleet: ${r.fleetPath}`);
  console.log(`capabilities: ${r.lane?.generalist ? 'generalist (explicit opt-in)' : r.lane?.capabilities?.length ? r.lane.capabilities.join(', ') : '(none declared — ineligible for typed tasks)'}`);
  console.log(`coverage: ${Object.entries(r.coverage.coverage).map(([cap, covered]) => `${cap}=${covered ? 'yes' : 'no'}`).join(' ')}`);
  if (freshness) {
    console.log(`model: ${freshness.model || '(missing)'} · verifiedAt: ${freshness.verifiedAt || '(missing)'} · live model: ${freshness.liveModel || '(unknown)'}`);
    console.log(`freshness: ${freshness.stale ? freshness.reasons.join('; ') : 'fresh'}`);
    console.log(`modelMismatch: ${modelMismatch} · staleReason: ${staleReason ?? '(none)'}`);
  }
  if (verificationBackup) console.log('backup: ' + verificationBackup);
  for (const [k, v] of Object.entries(r.checks)) console.log(`  ${v ? 'yes' : 'no '} ${k}`);
  for (const e of r.errors) console.log('  error: ' + e);
  for (const w of r.warnings) console.log('  warn:  ' + w);
  process.exit(r.ok ? 0 : 2);
}
if (cmd === 'audit') {
  // Only a project name needs a lookup. The audit uses the saved capabilities snapshot.
  const arg = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : '';
  const project = arg && path.basename(arg) === arg ? getScan().projects.find((p) => p.name === arg) : null;
  const projectRoot = path.resolve(project?.dir || arg || process.cwd());
  const sinceArg = process.argv.includes('--since') ? process.argv[process.argv.indexOf('--since') + 1] : null;
  const since = sinceArg == null || sinceArg === '' || !Number.isFinite(Number(sinceArg)) ? undefined : Number(sinceArg);
  const { ok, report, error } = await runFleetAudit({ projectRoot, since, refreshCredits: process.argv.includes('--credits') });
  if (!ok) { console.error('audit: ' + error); process.exit(2); }
  if (process.argv.includes('--json')) { console.log(JSON.stringify(report, null, 2)); process.exit(0); }
  console.log(auditMarkdown(report));
  process.exit(0);
}
if (cmd === 'sweeps') {
  const scan = getScan();
  const valueOf = (flag) => (process.argv.includes(flag) ? process.argv[process.argv.indexOf(flag) + 1] || '' : '');
  const target = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : '';
  const projects = target ? scan.projects.filter((project) => project.name === target) : scan.projects;
  if (target && !projects.length) { console.error(`unknown project: ${target}`); process.exit(2); }
  const plan = planSweeps(projects, {
    interval: valueOf('--interval') || undefined,
    brief: valueOf('--brief') || undefined,
    briefRoot: valueOf('--brief-root') || undefined
  });
  if (process.argv.includes('--script')) { process.stdout.write(sweepShellScript(plan)); process.exit(0); }
  if (process.argv.includes('--json')) { console.log(JSON.stringify({ ...plan, summary: sweepSummary(plan) }, null, 2)); process.exit(plan.ready ? 0 : 4); }
  console.log(`sweeps   ${plan.ready} ready · ${plan.missing} missing · every ${plan.interval}`);
  for (const row of plan.projects) {
    console.log(`\n[${row.status}] ${row.project}`);
    if (row.brief) console.log(`  brief    ${row.brief}`);
    if (row.reason) console.log(`  reason   ${row.reason}`);
    if (row.command) {
      console.log(`  start    ${row.command}`);
      console.log(`  pause    ${row.stop}`);
    }
  }
  if (process.argv.includes('--apply')) {
    if (!process.argv.includes('--yes')) { console.error('\n--apply creates persistent Hermes cron jobs; re-run with --yes after reviewing the commands above.'); process.exit(2); }
    if (!plan.ready) { console.error('\nno project has a readable sweep brief; nothing to apply.'); process.exit(4); }
    for (const row of plan.projects.filter((candidate) => candidate.status === 'ready')) {
      const run = spawnSync('hermes', row.args, { stdio: 'inherit' });
      if (run.error) { console.error(`\n${row.project}: cannot run hermes: ${run.error.message}`); process.exit(2); }
      if (run.status !== 0) { console.error(`\n${row.project}: hermes exited ${run.status}`); process.exit(run.status || 1); }
    }
    console.log('\nafter the gateway reloads: hermes cron list   # verify names, pause with the printed command');
  } else {
    console.log('\nThis is a dry run. Add --script for a reviewable shell script, or --apply --yes to create the jobs.');
  }
  process.exit(plan.ready ? 0 : 4);
}
if (cmd === 'coordinate') {
  const usage = 'usage: node src/cli.mjs coordinate --type <event> [--project p] [--objective text] [--correlation id] [--handoff id] [--task id] [--agent id] [--detail text] [--actor who] [--json]';
  const valueOf = (flag) => (process.argv.includes(flag) ? process.argv[process.argv.indexOf(flag) + 1] || '' : '');
  const type = valueOf('--type');
  if (!type) { console.error(usage); process.exit(2); }
  const result = recordCoordination({
    type,
    project: valueOf('--project') || null,
    objective: valueOf('--objective') || null,
    objectiveId: valueOf('--objective-id') || null,
    correlationId: valueOf('--correlation') || null,
    handoffId: valueOf('--handoff') || null,
    taskId: valueOf('--task') || null,
    attemptId: valueOf('--attempt') || null,
    agent: valueOf('--agent') || null,
    from: valueOf('--from') || null,
    to: valueOf('--to') || null,
    status: valueOf('--status') || null,
    detail: valueOf('--detail') || null,
    requires: valueOf('--requires') ? valueOf('--requires').split(',') : [],
    actor: valueOf('--actor') || 'orchestrator'
  });
  if (process.argv.includes('--json')) { console.log(JSON.stringify(result, null, 2)); process.exit(result.ok ? 0 : 2); }
  if (!result.ok) { console.error(`coordinate: ${result.error || 'could not record event'}`); for (const warning of result.warnings || []) console.error(`  warn: ${warning}`); process.exit(2); }
  console.log(`recorded ${result.event.type}  ${result.event.correlationId}`);
  console.log(`handoff  ${result.event.handoffId}`);
  if (result.event.project) console.log(`project  ${result.event.project}`);
  for (const warning of result.warnings || []) console.log(`warn     ${warning}`);
  process.exit(0);
}
if (cmd === 'coordination') {
  const project = process.argv.includes('--project') ? process.argv[process.argv.indexOf('--project') + 1] || null : null;
  const events = readCoordination({ project, limit: 1000 }).events;
  const derived = deriveCoordination(events, { project });
  const inbox = readCoordinationInbox({ limit: 20 });
  if (process.argv.includes('--json')) { console.log(JSON.stringify({ ...derived, inbox: inbox.events }, null, 2)); process.exit(0); }
  console.log(`observed ${derived.observed ? 'yes' : 'no'}  handoffs ${derived.counts.handoffs}  notifications ${derived.counts.notifications}`);
  console.log(`Hermes   ${derived.hermes.stateLabel} — ${derived.hermes.detail}`);
  console.log(`JEV      ${derived.jev.stateLabel} — ${derived.jev.detail}`);
  for (const handoff of derived.handoffs.slice(0, 10)) {
    console.log(`handoff  ${handoff.objective || handoff.id} — ${handoff.stateLabel}${handoff.requires.length ? '  [' + handoff.requires.join(', ') + ']' : ''}`);
  }
  for (const note of inbox.events.slice(0, 10)) console.log(`inbox    ${note.at} ${note.severity || ''} ${note.detail || ''}`);
  process.exit(0);
}
async function runJevReplay(args) {
  const usage = 'usage: node src/cli.mjs jev replay [--limit N] [--task <id>] [--dry] (--limit max 20)';
  let values, limit;
  try {
    if (args[0] !== 'replay') throw new Error();
    ({ values } = parseArgs({ args: args.slice(1), options: {
      limit: { type: 'string', default: '5' }, task: { type: 'string' }, dry: { type: 'boolean' }
    } }));
    limit = Number(values.limit);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error();
  } catch {
    console.error(usage);
    return 2;
  }
  const { replayDecisions } = await import('./jev.mjs');
  const score = (r) => [r.verdict, r.level, r.probability, r.confidence, r.inScope].map((value) => value ?? '—').join('/');
  const delta = (old, next) => Number.isFinite(old) && Number.isFinite(next) ? next - old : null;
  const signed = (value) => value === null ? '—' : `${value >= 0 ? '+' : ''}${value.toFixed(2)}`;
  let confidenceDeltas = 0, absoluteConfidenceDelta = 0, verdictFlips = 0, levelFlips = 0, failures = 0;
  const onRow = ({ taskId, agent, result, replayed }) => {
    const prefix = `${taskId ?? '—'} ${agent ?? '—'} | old ${score(result)}`;
    if (!replayed.ok) {
      console.log(`${prefix} | new ${replayed.error} | Δconf — ΔinScope —`);
      failures++;
      return;
    }
    const confidence = delta(result.confidence, replayed.confidence);
    const inScope = delta(result.inScope, replayed.inScope);
    if (confidence !== null) {
      absoluteConfidenceDelta += Math.abs(confidence);
      confidenceDeltas++;
    }
    if (result.verdict !== replayed.verdict) verdictFlips++;
    if (result.level !== replayed.level) levelFlips++;
    console.log(`${prefix} | new ${score(replayed)} | Δconf ${signed(confidence)} ΔinScope ${signed(inScope)}`);
  };
  let rows;
  try { rows = await replayDecisions({ limit, taskId: values.task, dry: values.dry, onRow }); }
  catch (error) {
    console.error(error.code ? `Cannot read JEV payload log (${error.code})` : error.message);
    return 1;
  }
  if (!rows.length) {
    console.log('No stored JEV payloads matched.');
  } else if (values.dry) {
    for (const { sha256, sizes } of rows) console.log(`sha256=${sha256} sizes=${JSON.stringify(sizes)}`);
  } else {
    const mean = confidenceDeltas ? (absoluteConfidenceDelta / confidenceDeltas).toFixed(2) : '—';
    console.log(`mean |Δconf| ${mean} | verdict flips ${verdictFlips} | level flips ${levelFlips}${failures ? ` | failed ${failures}` : ''}`);
    return failures ? 1 : 0;
  }
  return 0;
}
if (cmd === 'assign') {
  // Delegation-first gate for one task. The decision is recorded; the
  // Orchestrator cannot turn "hard" into "mine" without an exception record.
  const usage = 'usage: node src/cli.mjs assign <project> --task <task.json> [--exception <record.json>] [--json] [--no-record]\n       node src/cli.mjs assign --complete <task-id>   # close an exception, return to coordination';
  const completeAt = process.argv.indexOf('--complete');
  if (completeAt > -1) {
    const taskId = process.argv[completeAt + 1] || '';
    if (!taskId || taskId.startsWith('--')) { console.error(usage); process.exit(2); }
    const closed = completeException({ taskId });
    try { appendAssignmentRecord(defaultAssignmentLog(), closed); }
    catch (e) { console.error(`assign: cannot record the close: ${String((e && e.message) || e)}`); process.exit(1); }
    console.log(`closed   ${taskId}`);
    console.log(`outcome  ${closed.outcome}`);
    console.log(`mode     ${closed.orchestratorMode}`);
    console.log(`record   ${defaultAssignmentLog()}`);
    try { recordCoordination({ type: 'orchestrator.decision', taskId, status: 'closed', actor: 'orchestrator', detail: `exception closed: ${closed.outcome}`, data: { decision: 'complete-exception', outcome: closed.outcome } }); } catch {}
    process.exit(0);
  }
  const target = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : '';
  if (!target) { console.error(usage); process.exit(2); }
  const scan = getScan();
  const project = scan.projects.find((p) => p.name === target || p.dir === path.resolve(target));
  if (!project) { console.error(`unknown project: ${target} (known: ${scan.projects.map((p) => p.name).join(', ')})`); process.exit(2); }
  const valueOf = (flag) => (process.argv.includes(flag) ? process.argv[process.argv.indexOf(flag) + 1] || '' : '');
  const readJson = (file, label) => {
    try { return JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')); }
    catch (e) { console.error(`assign: cannot read ${label} ${file}: ${e.message}`); process.exit(2); }
  };
  const taskFile = valueOf('--task');
  if (!taskFile) { console.error(usage); process.exit(2); }
  const rawTask = readJson(taskFile, 'task');
  if (!rawTask || typeof rawTask !== 'object' || Array.isArray(rawTask)) {
    console.error(`assign: ${taskFile} must contain a JSON object`);
    process.exit(2);
  }
  const exceptionFile = valueOf('--exception');
  const exception = exceptionFile ? readJson(exceptionFile, 'exception') : rawTask.orchestratorException || null;
  const task = { ...rawTask };
  delete task.orchestratorException;
  delete task.evidence;
  if (task.taskType && !task.capabilities) task.capabilities = [task.taskType];
  const fleet = readFleet(project.dir);
  const lanes = fleet.fleet && Array.isArray(fleet.fleet.lanes) ? fleet.fleet.lanes.filter((l) => l && l.agent) : [];
  if (fleet.error || (!lanes.length && !exception && !isPreparationTask(task))) {
    console.error(`assign: ${project.name} has no usable lane (${fleet.error || 'empty lanes'}); no worker can be assigned here`);
    process.exit(4);
  }
  const routing = loadRoutingPolicy();
  const allowed = task.taskType && routing.rules && routing.rules[task.taskType] ? new Set(routing.rules[task.taskType]) : null;
  const strategy = getStrategy();
  const capacity = lanes.length ? buildCapacity({ agents: scan.agents, strategy: strategy.agents, projects: scan.projects }) : {};
  const workers = lanes
    .filter((l) => !allowed || allowed.has(l.agent))
    .map((l) => {
      const a = scan.agents.find((x) => x.id === l.agent) || {};
      const model = l.model || (a.model && a.model.value) || null;
      return {
        id: l.agent, lane: l.lane || a.lane || '', model,
        ready: !!a.ready && l.ready !== false,
        dispatchable: a.dispatchable !== false && l.dispatchable !== false,
        capacity: capacity[l.agent] || null,
        capabilities: task.taskType ? [task.taskType] : [],
        permissions: Array.isArray(l.permissions) ? l.permissions : []
      };
    });
  const gate = evaluateAssignment({
    task,
    workers,
    policy: strategy.policy,
    evidence: { ...(rawTask.evidence || {}), ...(exception ? { exception } : {}) },
    orchestrator: { id: 'claude', available: true }
  });
  const record = assignmentRecord(gate, { task, actor: 'orchestrator' });
  let logged = null;
  let logError = null;
  let coordination = null;
  if (!process.argv.includes('--no-record')) {
    try { logged = defaultAssignmentLog(); appendAssignmentRecord(logged, record); }
    catch (e) { logError = String((e && e.message) || e); }
    try {
      coordination = recordCoordination({
        type: gate.decision === 'blocked' ? 'assignment.rejected' : 'assignment.authorized',
        project: project.name,
        objective: task.title || task.id || null,
        taskId: task.id || null,
        agent: gate.selected ? gate.selected.agent : null,
        actor: 'orchestrator',
        status: gate.decision,
        detail: gate.decision === 'blocked' ? gate.reasons.join('; ') : `assignment ${gate.decision}`,
        requires: gate.requires,
        data: { decision: gate.decision, reasons: gate.reasons, eligible: gate.eligible, selected: gate.selected || null }
      });
    } catch (e) { logError = logError || String((e && e.message) || e); }
  }
  const codes = { prepare: 0, delegate: 0, queue: 3, blocked: 4, 'orchestrator-exception': 5 };
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ project: project.name, task: task.id || null, decision: gate.decision, gate, record, coordination: coordination && coordination.event || null, log: logged, logError }, null, 2));
    process.exit(codes[gate.decision] ?? 1);
  }
  console.log(`project  ${project.name}`);
  console.log(`task     ${task.id || '(no id)'}`);
  console.log(`decision ${gate.decision}`);
  if (gate.selected) console.log(`selected ${gate.selected.agent}${gate.selected.model ? ' / ' + gate.selected.model : ''}${gate.selected.lane ? '  (' + gate.selected.lane + ')' : ''}`);
  for (const reason of gate.reasons) console.log(`reason   ${reason}`);
  for (const need of gate.requires) console.log(`requires ${need}`);
  if (gate.exception && gate.exception.errors.length) for (const error of gate.exception.errors) console.log(`exception ${error}`);
  if (logged) console.log(`record   ${logged}`);
  if (logError) console.log(`record   not written: ${logError}`);
  process.exit(codes[gate.decision] ?? 1);
}
if (cmd === 'workplan') {
  // Plan-first preparation and dispatch lifecycle. A saved plan is not
  // validated, validation is not authorization, and only an authorized
  // revision can pass the dispatch gate.
  const usage = [
    'usage: node src/cli.mjs workplan draft --file <plan.json>',
    '       node src/cli.mjs workplan prepare <plan-id> --phase clarifying|planning',
    '       node src/cli.mjs workplan submit <plan-id>',
    '       node src/cli.mjs workplan validate <plan-id>',
    '       node src/cli.mjs workplan review <plan-id> --outcome accept|escalate|unavailable [--task T1]',
    '       node src/cli.mjs workplan authorize <plan-id> --revision <n> [--by claude] [--authority text] [--human]',
    '       node src/cli.mjs workplan gate <plan-id> --task <task-id> [--revision <n>]',
    '       node src/cli.mjs workplan mark-dispatched <plan-id> --task <task-id> [--agent id]',
    '       node src/cli.mjs workplan task-review <plan-id> --task <id> --agent <reviewer> --outcome accept|reject [--finding text ...] [--json]',
    '       node src/cli.mjs workplan accept-task <plan-id> --task <task-id> [--result text]',
    '       node src/cli.mjs workplan amend <plan-id> --file <patch.json> --affected <task,ids> --reason <text>',
    '       node src/cli.mjs workplan skill <plan-id> --skill <name> [--source path] [--artifact path] [--task id] [--finding text] [--verify text]',
    '       node src/cli.mjs workplan cancel <plan-id> [--reason text]',
    '       node src/cli.mjs workplan accept <plan-id>',
    '       node src/cli.mjs workplan show <plan-id> | list [--json]'
  ].join('\n');
  const flag = (name, fallback = '') => {
    const i = process.argv.indexOf('--' + name);
    return i >= 0 && process.argv[i + 1] != null && !String(process.argv[i + 1]).startsWith('--') ? process.argv[i + 1] : fallback;
  };
  const json = process.argv.includes('--json');
  const action = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : 'list';
  const idArg = process.argv[4] && !process.argv[4].startsWith('--') ? process.argv[4] : null;
  const store = createPlanStore();
  const readReviewerPolicy = () => roleConfig(loadRoles().roles || {}, 'reviewer').reviewerPolicy;
  const emit = (plan, type, extra = {}) => {
    try {
      return recordCoordination({
        type,
        project: plan.project,
        objective: plan.objective,
        objectiveId: plan.id,
        correlationId: plan.id,
        handoffId: plan.id,
        actor: extra.actor || 'orchestrator',
        taskId: extra.taskId || null,
        status: extra.status || plan.state,
        detail: extra.detail || `${type} · ${plan.id} revision ${plan.revision} · ${plan.state}`,
        data: { planId: plan.id, revision: plan.revision, state: plan.state, ...(extra.data || {}) }
      });
    } catch { return null; }
  };
  const finish = (plan, extra = {}) => {
    const summary = planSummary(plan);
    if (json) { console.log(JSON.stringify({ ok: extra.ok !== false, plan: summary, ...extra }, null, 2)); process.exit(extra.exitCode || 0); }
    console.log(`plan     ${summary.id} · revision ${summary.revision}`);
    console.log(`state    ${summary.stateLabel}`);
    if (summary.tone) console.log(`tone     ${summary.tone}`);
    console.log(`tasks    ${summary.counts.tasks} · queued ${summary.counts.queued} · running ${summary.counts.running} · accepted ${summary.counts.accepted} · paused ${summary.counts.paused}`);
    console.log(`JEV      ${summary.jev.state}${summary.jev.required ? ' (required)' : ''}`);
    if (summary.authorization) console.log(`auth     ${summary.authorization.by} · revision ${summary.authorization.revision}`);
    for (const finding of summary.blocking) console.log(`blocking ${finding.code}: ${finding.detail}`);
    for (const finding of summary.advisory.slice(0, 5)) console.log(`advisory ${finding.code}: ${finding.detail}`);
    if (extra.detail) console.log(extra.detail);
    for (const warning of extra.warnings || []) console.log(`warn     ${warning}`);
    process.exit(extra.exitCode || 0);
  };
  const need = (plan) => {
    if (plan) return plan;
    console.error(`workplan: no plan "${idArg || ''}" (store ${store.file})`);
    process.exit(2);
  };
  const readJson = (file) => {
    try { return JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')); }
    catch (e) { console.error(`workplan: cannot read ${file}: ${e.message}`); process.exit(2); }
  };
  const save = (plan) => { const saved = store.put(plan); return saved; };
  const fleetFor = (plan) => {
    if (!plan.projectRoot) return { fleet: null, workers: null };
    const found = readFleet(plan.projectRoot);
    if (found.error) return { fleet: { ok: false, error: found.error }, workers: [] };
    const lanes = (found.fleet.lanes || []).filter((lane) => lane && lane.agent);
    const capacity = lanes.length ? buildCapacity({ agents: getScan().agents, strategy: getStrategy().agents, projects: getScan().projects }) : {};
    return {
      fleet: {
        ok: true,
        assignmentSource: 'local',
        policy: found.fleet.policy || {},
        lanes: lanes.map((lane) => ({
          agent: lane.agent, lane: lane.lane || '', model: lane.model ?? null, verifiedAt: lane.verifiedAt,
          capabilities: Array.isArray(lane.capabilities) ? lane.capabilities : [],
          generalist: lane.generalist === true,
          ready: lane.ready == null ? true : !!lane.ready,
          dispatchable: lane.dispatchable == null ? true : !!lane.dispatchable,
          enabled: lane.enabled !== false,
          permissions: Array.isArray(lane.permissions) ? lane.permissions : []
        }))
      },
      workers: lanes.map((lane) => {
        const agent = getScan().agents.find((a) => a.id === lane.agent) || {};
        const model = lane.model || (agent.model && agent.model.value) || null;
        const modelRow = model && agent.id ? modelRowFromScan(agent, model) : null;
        const freshnessDays = found.fleet.policy?.freshnessDays;
        return {
          id: lane.agent,
          capabilities: Array.isArray(lane.capabilities) ? lane.capabilities : [],
          generalist: lane.generalist === true,
          lane: lane.lane || agent.lane || '',
          model,
          verifiedAt: lane.verifiedAt,
          liveModel: agent.model?.value || null,
          freshnessDays,
          modelAvailable: modelRow ? laneModelAvailability({ lane, model, modelRow, freshnessDays }).available : null,
          ready: !!agent.ready && lane.ready !== false,
          dispatchable: agent.dispatchable !== false && lane.dispatchable !== false,
          enabled: lane.enabled !== false,
          permissions: Array.isArray(lane.permissions) ? lane.permissions : [],
          capacity: capacity[lane.agent] || null
        };
      })
    };
  };

  if (action === 'list') {
    const plans = store.list().map(planSummary).sort((a, b) => String(b.id).localeCompare(String(a.id)));
    if (json) { console.log(JSON.stringify({ ok: true, store: store.file, plans }, null, 2)); process.exit(0); }
    console.log(`store ${store.file}`);
    for (const plan of plans) console.log(`${plan.id.padEnd(36)} r${String(plan.revision).padEnd(3)} ${plan.stateLabel.padEnd(20)} ${plan.counts.tasks} task(s)`);
    process.exit(0);
  }
  if (action === 'show') {
    const plan = need(store.get(idArg));
    finish(plan, { detail: `${plan.objective}` });
  }
  if (action === 'draft') {
    const file = flag('file');
    if (!file) { console.error(usage); process.exit(2); }
    const raw = readJson(file);
    const plan = store.draft(raw);
    emit(plan, 'plan.drafted', { data: { objective: plan.objective, tasks: plan.tasks.map((task) => task.id) } });
    finish(plan, { detail: `saved to ${store.file}; saving a draft never triggers dispatch` });
  }
  if (action === 'prepare') {
    const plan = need(store.get(idArg));
    const result = startPreparation(plan, { phase: flag('phase', 'clarifying') });
    if (!result.ok) { console.error(`workplan: ${result.error}`); process.exit(2); }
    const saved = save(result.plan);
    emit(saved, 'plan.preparation', { data: { phase: saved.state } });
    finish(saved);
  }
  if (action === 'submit') {
    const plan = need(store.get(idArg));
    const result = submitPlan(plan);
    if (!result.ok) { console.error(`workplan: ${result.error}`); process.exit(2); }
    const saved = save(result.plan);
    emit(saved, 'plan.submitted');
    finish(saved, { detail: 'submitted to Hermes for executability validation' });
  }
  if (action === 'validate') {
    const plan = need(store.get(idArg));
    const { fleet, workers } = fleetFor(plan);
    const evaluation = validatePlan(plan, {
      fleet, workers, policy: { ...getStrategy().policy, ...fleet?.policy },
      reviewerPolicy: readReviewerPolicy()
    });
    const next = applyValidation(plan, evaluation);
    const saved = save(next);
    emit(saved, 'plan.validated', {
      data: {
        findings: evaluation.findings,
        blocking: evaluation.blocking,
        advisory: evaluation.advisory,
        assignments: evaluation.assignments,
        jev: planSummary(saved).jev
      },
      detail: evaluation.ok ? `validated revision ${saved.revision}; ${evaluation.advisory.length} advisory finding(s)` : `needs revision: ${evaluation.blocking.map((f) => f.code).join(', ')}`
    });
    finish(saved, { ok: evaluation.ok, exitCode: evaluation.ok ? 0 : 4 });
  }
  if (action === 'review') {
    const plan = need(store.get(idArg));
    const outcome = flag('outcome', 'accept');
    const taskId = flag('task') || null;
    const probability = flag('probability');
    const next = recordDecisionReview(plan, {
      source: 'jev', taskId, outcome, probability: probability ? Number(probability) : null,
      detail: flag('detail') || null, at: new Date().toISOString()
    });
    const saved = save(next);
    emit(saved, 'plan.decision.reviewed', { data: { assessment: { taskId, outcome, probability: probability ? Number(probability) : null }, jev: planSummary(saved).jev } });
    finish(saved, { ok: outcome === 'accept', exitCode: outcome === 'accept' ? 0 : 4 });
  }
  if (action === 'authorize') {
    const plan = need(store.get(idArg));
    const result = authorizePlan(plan, {
      by: flag('by', 'claude'), authority: flag('authority', 'orchestrator'),
      revision: flag('revision') ? Number(flag('revision')) : null,
      humanApproval: process.argv.includes('--human')
    });
    if (!result.ok) {
      if (json) console.log(JSON.stringify({ ok: false, error: result.error, detail: result.detail, requires: result.requires }, null, 2));
      else console.error(`workplan: ${result.error}${result.detail ? ' — ' + result.detail : ''}`);
      process.exit(4);
    }
    const saved = save(result.plan);
    emit(saved, 'plan.authorized', { data: { authorization: saved.authorization } });
    finish(saved, { detail: result.duplicate ? 'already authorized; no duplicate execution created' : 'execution authorization recorded for this revision' });
  }
  if (action === 'gate') {
    const plan = need(store.get(idArg));
    const { fleet, workers } = fleetFor(plan);
    const result = dispatchGate(plan, { taskId: flag('task') || null, revision: flag('revision') ? Number(flag('revision')) : null, workers, policy: { ...getStrategy().policy, ...fleet?.policy } });
    if (json) { console.log(JSON.stringify(result, null, 2)); process.exit(result.ok || result.duplicate ? 0 : 4); }
    if (result.ok) console.log(`dispatch ${result.taskId} → ${result.assignment ? `${result.assignment.agent}/${result.assignment.model}` : 'assigned lane'} (revision ${result.revision})`);
    else for (const blocker of result.blockers) console.log(`blocked ${blocker.code}: ${blocker.detail}`);
    for (const finding of result.advisory || []) console.log(`advisory ${finding.code}: ${finding.detail}`);
    process.exit(result.ok || result.duplicate ? 0 : 4);
  }
  if (action === 'mark-dispatched') {
    const plan = need(store.get(idArg));
    const { fleet, workers } = fleetFor(plan);
    const gate = dispatchGate(plan, { taskId: flag('task'), workers, policy: { ...getStrategy().policy, ...fleet?.policy } });
    if (!gate.ok) {
      for (const blocker of gate.blockers) console.error(`workplan: ${blocker.code}: ${blocker.detail}`);
      process.exit(4);
    }
    const result = markDispatched(plan, {
      taskId: flag('task'), agent: flag('agent') || null, reviewerPolicy: readReviewerPolicy()
    });
    if (!result.ok) { console.error(`workplan: ${result.error}`); process.exit(4); }
    const saved = save(result.plan);
    if (!result.duplicate) emit(saved, 'plan.task.dispatched', { taskId: flag('task'), data: { task: result.task } });
    finish(saved, { detail: result.duplicate ? 'task was already dispatched; no duplicate created' : 'dispatch recorded from the authorized revision' });
  }
  if (action === 'task-review') {
    const plan = need(store.get(idArg));
    const findings = process.argv.flatMap((arg, i) => arg === '--finding' && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')
      ? [{ severity: 'blocking', detail: process.argv[i + 1], resolved: false }] : []);
    const result = recordReview(plan, { taskId: flag('task'), agent: flag('agent'), outcome: flag('outcome'), findings });
    if (!result.ok) {
      if (json) console.log(JSON.stringify({ ok: false, error: result.error }));
      else console.error(`workplan: ${result.error}`);
      process.exit(4);
    }
    const saved = save(result.plan);
    emit(saved, 'plan.task.reviewed', { taskId: flag('task'), data: { reviewer: result.task.reviewer } });
    finish(saved, { detail: `review recorded for ${flag('task')}` });
  }
  if (action === 'accept-task') {
    const plan = need(store.get(idArg));
    const result = markTaskAccepted(plan, {
      taskId: flag('task'), result: flag('result') || null,
      reviewerPolicy: readReviewerPolicy()
    });
    if (!result.ok) { console.error(`workplan: ${result.error}`); process.exit(4); }
    const saved = save(result.plan);
    emit(saved, 'plan.task.accepted', { taskId: flag('task'), data: { task: result.task } });
    finish(saved, { detail: `task ${flag('task')} accepted; the plan still needs final acceptance` });
  }
  if (action === 'amend') {
    const plan = need(store.get(idArg));
    const patch = flag('file') ? readJson(flag('file')) : {};
    const result = amendPlan(plan, patch, { reason: flag('reason'), affectedTaskIds: flag('affected').split(',').filter(Boolean) });
    if (!result.ok) { console.error(`workplan: ${result.error}${result.detail ? ' — ' + result.detail : ''}`); process.exit(4); }
    const saved = save(result.plan);
    emit(saved, 'plan.amended', { data: { affectedTaskIds: result.affectedTaskIds, paused: result.paused, amendments: saved.amendments.slice(-1) } });
    finish(saved, { detail: `amendment ${saved.revision}: ${result.affectedTaskIds.join(', ')} isolated; completed tasks preserved` });
  }
  if (action === 'cancel') {
    const plan = need(store.get(idArg));
    const result = cancelPlan(plan, { by: flag('by', 'claude'), reason: flag('reason') });
    const saved = save(result.plan);
    emit(saved, 'plan.cancelled', { data: { reason: saved.cancelled.reason } });
    finish(saved, { detail: 'cancelled; no further dispatch will occur' });
  }
  if (action === 'accept') {
    const plan = need(store.get(idArg));
    for (const task of plan.tasks) {
      if (task.state === 'accepted') continue;
      console.error(`workplan: task ${task.id} is ${task.state}, not accepted`);
      process.exit(4);
    }
    const result = acceptPlan(plan, { by: flag('by', 'claude') });
    const saved = save(result.plan);
    emit(saved, 'plan.accepted');
    finish(saved);
  }
  if (action === 'skill') {
    const plan = need(store.get(idArg));
    const result = recordSkillUse(plan, {
      skill: flag('skill'), source: flag('source') || null, taskId: flag('task') || null,
      artifact: flag('artifact') || null, findings: flag('finding') ? [flag('finding')] : [],
      verification: flag('verify') ? [flag('verify')] : [], status: flag('status', 'used')
    });
    if (!result.ok) { console.error(`workplan: ${result.error}`); process.exit(2); }
    const saved = save(result.plan);
    finish(saved, { detail: `recorded skill use: ${flag('skill')}` });
  }
  console.error(usage);
  process.exit(2);
}
if (cmd === 'bootstrap') {
  const all = process.argv.includes('--all');
  const yes = process.argv.includes('--yes');
  const target = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : null;
  const self = path.basename(P.ROOT);
  // --all means the fleet the strategy knows about, not every git repo that
  // happens to sit under the project roots. A bare `bootstrap` is a usage error;
  // silently defaulting to the busiest project is how an unrelated repo gets written.
  // loadStrategy() adds every scanned repo to the in-memory map, so use the
  // persisted strategy (or its keys) for "the fleet"; otherwise --all sweeps
  // unrelated repos such as sim-koreksi-old into the fleet.
  const persisted = (() => {
    if (!all) return [];
    const strategy = getStrategy();
    try { return Object.keys(JSON.parse(fs.readFileSync(P.DATA_FILE, 'utf8')).projects || {}); }
    catch { return Object.keys(strategy.projects || {}); }
  })();
  const fleet = new Set(persisted);
  const names = all
    ? getScan().projects.map((p) => p.name).filter((n) => n !== self && fleet.has(n))
    : target ? [target] : [];
  if (!names.length) {
    console.error('usage: node src/cli.mjs bootstrap <project>|--all [--yes]');
    process.exit(2);
  }
  let failed = 0;
  for (const project of names) {
    try {
      const plan = bootstrapPlan({ project, strategy: getStrategy(), scan: getScan() });
      console.log(`${project}  (${plan.stack})  ${plan.dir}`);
      for (const e of plan.entries) console.log('  ' + e.action.padEnd(7) + e.file.padEnd(24) + e.note);
      if (yes) {
        const out = bootstrapApply(plan);
        console.log('  written: ' + (out.written.join(', ') || 'nothing to do') + '\n');
      } else console.log('');
    } catch (e) { console.error(`${project}: ${e.message || e}`); failed++; }
  }
  if (!yes) console.log('dry run — nothing written. add --yes to apply.');
  process.exit(failed ? 1 : 0);
}
if (cmd === 'tooling') {
  const all = process.argv.includes('--all');
  const yes = process.argv.includes('--yes');
  const acceptThirdParty = process.argv.includes('--accept-third-party');
  const name = process.argv[3];
  if (!all && (!name || name.startsWith('--'))) {
    console.error('usage: node src/cli.mjs tooling <project>|--all [--yes] [--accept-third-party] [--no-mcp]');
    process.exit(2);
  }
  if (yes && !acceptThirdParty) {
    console.error(thirdPartyText());
    console.error('\nRefusing to install or register third-party tools without --accept-third-party.');
    console.error('Review docs/THIRD-PARTY.md, then rerun with: --yes --accept-third-party');
    process.exit(2);
  }
  if (!yes) {
    console.log('\nthird-party tools: RTK, jCodeMunch (free for non-commercial use), TokenEconomizer, uv.');
    console.log('Review docs/THIRD-PARTY.md. Applying requires: --yes --accept-third-party.');
  }
  const names = all ? getScan().projects.map((p) => p.name) : [name];
  let failed = 0;
  let installShown = false;
  for (const project of names) {
    try {
      const plan = toolingPlan({ project, scan: getScan() });
      const s = plan.status;
      console.log(`\n${project}  ${plan.dir}`);
      console.log(`  before: rtk=${s.rtk ? 'yes' : 'no'} codex-hook=${s.codexHook ? 'yes' : 'no'} agents-policy=${s.agentsPolicy ? 'yes' : 'no'} claude-policy=${s.claudePolicy ? 'yes' : 'no'} te=${s.te ? 'yes' : 'no'}`);
      console.log(`  tools:  rtk=${plan.tools.rtk || 'MISSING'} jcm=${plan.tools.jcmCmd || 'MISSING'}${plan.tools.jcmCmd && plan.tools.jcmCmd === plan.tools.uvx ? ' (via uvx)' : ''} te=${plan.te.clone || 'MISSING'}${plan.te.available.length ? ' (' + plan.te.available.join(',') + ')' : ''}`);
      if (plan.install.length && !installShown) {
        console.log('  install missing tools first:');
        for (const m of plan.install) console.log(`    ${m.id}: ${m.install}`);
        installShown = true;
      }
      if (!plan.tools.rtk || !plan.tools.jcmCmd) { console.log('  refused: missing tool'); failed++; continue; }
      if (plan.te.actions.length) console.log('  te:     ' + plan.te.actions.map((a) => a.line).join('\n          '));
      console.log('  rtk:    ' + (yes ? 'rtk init --codex' : 'rtk init --codex (write mode only)'));
      const out = toolingApply({ dir: plan.dir, apply: yes });
      for (const r of out.results) {
        console.log(`  $ ${r.cmd}`);
        if (r.stdout) console.log(r.stdout.split('\n').map((l) => '    ' + l).join('\n'));
        if (r.stderr) console.log('    stderr: ' + r.stderr.split('\n').slice(-8).join('\n    '));
        if (r.status !== 0) { console.log(`    exit ${r.status}`); failed++; }
      }
      const a = out.status;
      console.log(`  after:  rtk=${a.rtk ? 'yes' : 'no'} codex-hook=${a.codexHook ? 'yes' : 'no'} agents-policy=${a.agentsPolicy ? 'yes' : 'no'} claude-policy=${a.claudePolicy ? 'yes' : 'no'} te=${a.te ? 'yes' : 'no'}${a.te ? ' (' + (a.teAgents.join(',') || 'no agents') + ')' : ''}`);
      if (out.backups.length) console.log('  backups: ' + out.backups.join(', '));
      if (out.trimmed) console.log('  trimmed: CLAUDE.md policy → pointer (backup ' + out.trimmed.backup + ')');
      if (yes && (!a.rtk || !a.agentsPolicy || !a.claudePolicy)) { console.log('  WARN: expected files/policies missing'); failed++; }
      if (yes && !a.te) { console.log('  WARN: TokenEconomizer is not registered with an available agent'); failed++; }
    } catch (e) { console.error(`${project}: ${e.message}`); failed++; }
  }
  if (!process.argv.includes('--no-mcp')) {
    try {
      const mcp = planMcpRegistration();
      console.log('\nMCP: jcodemunch');
      if (!mcp.command) { console.log('  jcodemunch-mcp: MISSING — install it for this account first'); if (yes) failed++; }
      for (const a of mcp.actions) {
        const loc = a.file || a.binPath || '';
        console.log(`  ${a.id.padEnd(8)} ${a.action}${a.reason ? ' — ' + a.reason : ''}${loc ? ' (' + loc + ')' : ''}`);
        if (yes && a.action === 'error') failed++;
      }
      if (yes) {
        const out = applyMcpRegistration(mcp);
        for (const r of out.results) {
          if (r.action !== 'add') continue;
          console.log(`  $ ${r.cmd || r.file}`);
          if (!r.applied) { console.log(`    failed${r.status != null ? ' (exit ' + r.status + ')' : ''}: ${String(r.error || r.stderr || r.stdout || '').slice(-300)}`); failed++; }
          else console.log('    registered' + (r.backup ? ' (backup ' + r.backup + ')' : ''));
        }
      }
    } catch (e) { console.error('mcp: ' + String((e && e.message) || e)); failed++; }
  }
  if (!yes) console.log('\ndry run — nothing written. add --yes to apply.');
  process.exit(failed ? 1 : 0);
}
if (cmd === 'new') {
  const name = process.argv[3];
  const arg = (k, d) => { const hit = process.argv.find((a) => a.startsWith('--' + k + '=')); return hit ? hit.split('=')[1] : d; };
  const stack = arg('stack', 'node');
  const lanes = (arg('lanes', '') || '').split(',').filter(Boolean);
  const strategy = getStrategy();
  const out = scaffold({ name, stack, root: arg('root', undefined), git: arg('git', 'true') !== 'false', lanes, strategy });
  S.saveStrategy(strategy);
  console.log(JSON.stringify(out, null, 2));
  process.exit(0);
}
if (cmd === 'stacks') { console.log(scaffoldStacks.join(' ')); process.exit(0); }
if (cmd === 'policy') {
  const all = process.argv.includes('--all');
  const yes = process.argv.includes('--yes');
  const refresh = process.argv.includes('--refresh');
  const target = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : null;
  if (!all && !target) { console.error('usage: node src/cli.mjs policy <project>|--all [--yes] [--refresh]'); process.exit(2); }
  let names;
  if (all) {
    const strategy = getStrategy();
    try { names = Object.keys(JSON.parse(fs.readFileSync(P.DATA_FILE, 'utf8')).projects || {}); }
    catch { names = Object.keys(strategy.projects || {}); }
  } else names = [target];
  let planned = 0;
  for (const name of names) {
    const project = getScan().projects.find((p) => p.name === name);
    if (!project) { console.log(`${name}: not in the scan; skipped`); continue; }
    const facts = scanProject(project.dir, { stack: project.stack });
    const block = S.projectLaneBlock(getStrategy(), name, project.dir);
    const owner = docsOwner(project.fleet?.policy);
    const policyFile = path.join(project.dir, POLICY_REL);
    console.log(`${name}  (${project.stack})  ${project.dir}`);
    if (!fs.existsSync(policyFile)) {
      planned += 1;
      console.log(`  create ${POLICY_REL}`);
      if (yes) { fs.mkdirSync(path.dirname(policyFile), { recursive: true }); fs.writeFileSync(policyFile, renderPolicy(facts)); }
    } else if (refresh && path.resolve(project.dir) !== P.ROOT) {
      const raw = fs.readFileSync(policyFile, 'utf8');
      const refreshed = upsertPolicyDoc(raw, facts);
      if (!refreshed.changed) {
        console.log(`  skip   ${POLICY_REL}    ${refreshed.reason}`);
      } else {
        planned += 1;
        console.log(`  refresh ${POLICY_REL}    ${refreshed.reason}`);
        if (yes) { backupFile(policyFile); fs.writeFileSync(policyFile, refreshed.content); }
      }
    } else console.log(`  skip   ${POLICY_REL}    exists; use --refresh to update the managed sections`);
    for (const f of ['AGENTS.md', 'CLAUDE.md']) {
      const file = path.join(project.dir, f);
      const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
      if (!raw) {
        planned += 1;
        console.log(`  create ${f}`);
        if (yes) {
          const content = f === 'AGENTS.md' ? renderAgents(facts, { lanes: block, owner }) : renderClaude(facts, { lanes: block, owner });
          fs.writeFileSync(file, content);
        }
        continue;
      }
      let next = raw.includes(ORCHESTRATOR_START) ? upsertOrchestrator(raw, owner) : upsertPolicyPointer(raw);
      next = /<!-- agent2mind:lanes:start -->[\s\S]*?<!-- agent2mind:lanes:end -->/.test(next)
        ? next.replace(/<!-- agent2mind:lanes:start -->[\s\S]*?<!-- agent2mind:lanes:end -->/, block)
        : `${next.replace(/\s+$/, '')}\n\n${block}\n`;
      if (next === raw) { console.log(`  skip   ${f}    policy pointer and lane table up to date`); continue; }
      planned += 1;
      console.log(`  update ${f}    policy pointer + lane table`);
      if (yes) { backupFile(file); fs.writeFileSync(file, next); }
    }
    const gemini = path.join(project.dir, 'GEMINI.md');
    if (owner?.agent === 'agy' && !fs.existsSync(gemini)) {
      planned += 1;
      console.log('  create GEMINI.md');
      if (yes) fs.writeFileSync(gemini, renderGemini(facts, { owner }));
    }
  }
  console.log(`\n${planned ? (yes ? `updated ${planned} file(s)` : `${planned} file(s) would change; re-run with --yes`) : 'nothing to change'}`);
  process.exit(0);
}
if (cmd === 'ladder') {
  const scan = getScan();
  const name = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : scan.projects[0]?.name;
  if (!name) { console.error('no project found; pass a project name or set AGENT2MIND_PROJECT_ROOTS'); process.exit(2); }
  const project = scan.projects.find((p) => p.name === name);
  if (!project) { console.error(`unknown project: ${name} (known: ${scan.projects.map((p) => p.name).join(', ')})`); process.exit(2); }
  const rows = collectRows(scan.projects);
  let ladder;
  try {
    ladder = buildLadder({ project: name, rows, scan, strategy: getStrategy(), policy: loadRoutingPolicy() });
  } catch (e) { console.error(String(e.message || e)); process.exit(1); }
  const markdown = renderMarkdown(ladder);
  if (process.argv.includes('--json')) { console.log(JSON.stringify(ladder, null, 2)); process.exit(0); }
  if (process.argv.includes('--write')) {
    // Writing another project's evidence into a fresh repo is worse than no page;
    // bootstrap already refuses it, so --write must refuse it too.
    if (!rows.some((r) => r.project === name)) {
      console.error(`no dispatches in ${name}; the ladder appears after local evidence (see bootstrap)`);
      process.exit(0);
    }
    const file = path.join(project.dir, 'docs', 'agents', 'LADDER.md');
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const backup = backupFile(file);
      fs.writeFileSync(file, markdown);
      console.log(`wrote ${file} (${ladder.types.length} task types, ${ladder.evidence.rows} log lines)${backup ? '; backup ' + backup : ''}`);
      process.exit(0);
    } catch (e) { console.error(String(e.message || e)); process.exit(1); }
  }
  process.stdout.write(markdown);
  process.exit(0);
}
if (cmd === 'context') {
  const scan = getScan();
  const name = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : scan.projects[0]?.name;
  const project = name ? scan.projects.find((p) => p.name === name) : null;
  if (!project) { console.error(name ? `unknown project: ${name}` : 'no project found; pass a project name'); process.exit(2); }
  const facts = scanProject(project.dir, { stack: project.stack });
  const lint = lintDocs(facts);
  if (process.argv.includes('--json')) { console.log(JSON.stringify({ facts, lint }, null, 2)); process.exit(0); }
  console.log(`${facts.name}  (${facts.stack}${facts.packageManager ? `, ${facts.packageManager}` : ''})  ${facts.files} files  ${facts.dir}`);
  if (facts.languages.length) console.log('  languages: ' + facts.languages.map((l) => `${l.name} ${l.count}`).join(' · '));
  console.log('  commands:  ' + (facts.commands.length ? facts.commands.map((c) => `${c.label} \`${c.cmd}\``).join(' · ') : 'none detected'));
  const doc = (label, ok, note = '') => `  ${(ok ? 'yes' : 'no').padEnd(3)} ${label}${note ? ` (${note})` : ''}`;
  console.log('  docs:');
  const docs = [
    ['CLAUDE.md', facts.docs.claude],
    ['AGENTS.md', facts.docs.agents],
    ['CONTEXT.md', facts.docs.context],
    ['decisions.md', facts.docs.decisions],
    ['tasks/ROUTING-LOG.md', facts.docs.log],
    ['docs/agents/LADDER.md', facts.docs.ladder],
    ['docs/agents/fleet.json', facts.docs.fleet],
    ['docs/orchestration-policy.md', facts.docs.policy]
  ];
  for (const [label, ok] of docs) console.log(doc(label, ok));
  console.log(`\nlint: ${lint.findings.length ? `${lint.findings.length} finding(s)` : 'clean'}`);
  for (const f of lint.findings) console.log(`  ${f.level.padEnd(5)} ${f.file.padEnd(22)} ${f.message}`);
  if (!facts.docs.agents || !facts.docs.claude || !facts.docs.context) console.log('\nfix missing docs: node src/cli.mjs bootstrap ' + facts.name + ' --yes');
  process.exit(process.argv.includes('--strict') && lint.findings.length ? 1 : 0);
}
if (cmd === 'provider') {
  const sub = process.argv[3] || 'list';
  const flag = (name, fallback = '') => {
    const i = process.argv.indexOf('--' + name);
    return i >= 0 && process.argv[i + 1] != null ? process.argv[i + 1] : fallback;
  };
  const has = (name) => process.argv.includes('--' + name);
  if (sub === 'list' || sub === 'show') {
    const state = PR.providerState(getStrategy(), getScan());
    if (has('json')) { console.log(JSON.stringify(state, null, 2)); process.exit(0); }
    if (!state.providers.length) console.log('no providers registered. add one: node src/cli.mjs provider add --id azure-foundry --kind azure-foundry --endpoint <url> --models gpt-5.6-sol');
    for (const p of state.providers) {
      const cred = p.credential.found ? `${p.credential.masked} fp ${p.credential.fingerprint}` : 'missing';
      console.log(`${p.id.padEnd(18)} ${p.kindLabel.padEnd(22)} credential ${cred.padEnd(28)} agents ${p.agents.join(',') || '—'}`);
    }
    console.log('\nbindings:');
    for (const b of state.bindings) {
      console.log(`  ${b.agent.padEnd(10)} ${String(b.provider).padEnd(18)} fallback ${(b.fallback || []).join(',') || '—'}  writes ${b.writes}${b.ok ? '' : '  ERROR ' + b.reason}`);
    }
    process.exit(0);
  }
  if (sub === 'add') {
    try {
      const p = PR.addProvider({
        id: flag('id'), kind: flag('kind'), label: flag('label'),
        endpoint: flag('endpoint'), apiVersion: flag('api-version'),
        models: flag('models'), wireApi: flag('wire'), gooseId: flag('goose-id'),
        auth: { mode: flag('auth', 'api-key'), envKey: flag('env-key') }
      });
      console.log(`registered ${p.id} (${p.kind}) · ${p.models.map((m) => m.id).join(', ')}`);
      process.exit(0);
    } catch (e) { console.error(String(e.message || e)); process.exit(2); }
  }
  if (sub === 'remove' || sub === 'rm') {
    try {
      const id = process.argv[4];
      const strategy = getStrategy();
      PR.removeProvider(id);
      const key = removeProviderKey(id);
      const unbound = PR.unbindProvider(strategy, id);
      if (unbound.changed) S.saveStrategy(unbound.strategy);
      console.log('removed ' + id + (key.removed ? ' and its stored key' : ''));
      process.exit(0);
    } catch (e) { console.error(String(e.message || e)); process.exit(2); }
  }
  if (sub === 'key') {
    const action = process.argv[4] || 'show';
    const id = process.argv[5];
    const p = id ? PR.providerById(id) : null;
    if (!p) { console.error('usage: node src/cli.mjs provider key set|rm|show <id>'); process.exit(2); }
    if (action === 'show') {
      const info = providerKeyInfo(p.id, { kind: p.kind, envKey: providerEnvKey(p) });
      console.log(info.found ? `${p.id}: ${info.masked} fp ${info.fingerprint} from ${info.source}` : `${p.id}: no key`);
      process.exit(0);
    }
    if (action === 'rm') {
      const out = removeProviderKey(p.id);
      console.log(out.removed ? 'removed ' + p.id : 'no stored key for ' + p.id);
      process.exit(0);
    }
    if (action === 'set') {
      const raw = fs.readFileSync(0, 'utf8');
      const test = await testProviderCredential(p, raw);
      if (!test.ok && !has('force')) {
        console.error('key test failed: ' + (test.error || 'unknown') + (test.detail ? ' — ' + test.detail : ''));
        console.error('nothing saved. pass --force to store an unverified key.');
        process.exit(1);
      }
      const saved = saveProviderKey(p.id, raw);
      console.log(`saved ${p.id}: ${saved.masked} fp ${saved.fingerprint}${test.ok ? '' : ' (unverified)'}`);
      process.exit(0);
    }
    console.error('usage: node src/cli.mjs provider key set|rm|show <id>');
    process.exit(2);
  }
  if (sub === 'test') {
    const p = PR.providerById(process.argv[4]);
    if (!p) { console.error('unknown provider: ' + (process.argv[4] || '')); process.exit(2); }
    const key = readProviderKey(p.id, { envKey: providerEnvKey(p) });
    const test = key ? await testProviderCredential(p, key) : { ok: false, error: 'no stored key' };
    console.log(JSON.stringify(test, null, 2));
    process.exit(test.ok ? 0 : 1);
  }
  if (sub === 'bind') {
    const agent = process.argv[4];
    if (!agent) { console.error('usage: node src/cli.mjs provider bind <agent> --provider <id> [--fallback <id>] [--model <id>]'); process.exit(2); }
    try {
      const out = PR.bindProvider(getStrategy(), { agent, provider: flag('provider', 'native'), fallback: flag('fallback'), model: flag('model') });
      S.saveStrategy(out.strategy);
      console.log(`${agent} → ${out.provider ? out.provider.id : 'native'}${out.fallback.length ? ' · fallback ' + out.fallback.map((p) => p.id).join(',') : ''} · model ${out.model || '—'}`);
      process.exit(0);
    } catch (e) { console.error(String(e.message || e)); process.exit(2); }
  }
  if (sub === 'env') {
    for (const line of PR.providerEnvExports(getStrategy())) console.log(line);
    process.exit(0);
  }
  console.error('usage: node src/cli.mjs provider list|add|remove|key|test|bind|env [--json]');
  process.exit(2);
}
if (cmd === 'export') {
  const sp = spendFromSessions(); const g = gateStats();
  process.stdout.write(S.exportMarkdown(getStrategy(), getScan(), getHealth(), sp, g));
  process.exit(0);
}
if (cmd === 'jev') process.exitCode = await runJevReplay(process.argv.slice(3));
else console.log('usage: node src/cli.mjs scan|plan|apply|orchestrator|export|ladder|context|lane|assign|workplan|coordinate|coordination|jev|claude-hooks|sweeps|policy|bootstrap|tooling|key|provider|new|stacks [--yes] [--all] [--json] [--strict] [--claude-md]');
