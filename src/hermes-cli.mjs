// `node src/cli.mjs hermes <sub>` — the Orchestrator → Hermes handoff and the
// runtime audit. Loaded before the CLI's machine scan; nothing here needs it.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as P from './paths.mjs';
import { createAssessor } from './assessment.mjs';
import { aaKeyInfo } from './keys.mjs';
import { readInstructionLines } from './hermes-instructions.mjs';

const argv = process.argv.slice(3);
const sub = argv[0] || 'help';
const valueOf = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] || '' : '');
const json = argv.includes('--json');
const out = (value, text) => { if (json) console.log(JSON.stringify(value, null, 2)); else console.log(text); };
const USAGE = `usage: node src/cli.mjs hermes <command>

  submit --task <task.json> [--no-run]   hand Hermes one authorized task (runs the assessment)
  run <assessmentId>                     run / resume one queued assessment
  tick                                   one supervisor pass (cheap checks; runs queued jobs)
  state [<assessmentId>] [--project p]   show assessments
  failure <assessmentId> --summary <text> --stopped   report a confirmed worker failure
  decide <assessmentId> --decision accept|cancel|reassess|retry|reassign [--by claude]
  runtime [--hermes-home <dir>]          audit this account's Hermes runtime (no secrets printed)
  add --json for machine output`;

function line(job) {
  const p = job.steps && job.steps.local && job.steps.local.proposed;
  return `${job.id}  ${job.state.padEnd(22)} ${p ? p.agent + '/' + p.model : '—'}  ${job.requires && job.requires.length ? '[' + job.requires.join(', ') + ']' : ''}`;
}

// Four separate facts: credential configured, MCP connected, evidence tool
// called, evidence used in an assessment. Documentation is not evidence.
export function runtimeAudit({ home = P.HOME, hermesHome = path.join(home, '.hermes') } = {}) {
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  const user = process.env.USER || null;
  let cfgText = '';
  let cfgError = null;
  try { cfgText = fs.readFileSync(path.join(hermesHome, 'config.yaml'), 'utf8'); } catch (e) { cfgError = e.code || 'unreadable'; }
  const key = aaKeyInfo({ home });
  const ps = spawnSync('ps', ['-u', String(uid ?? ''), '-o', 'pid=,lstart=,args='], { encoding: 'utf8' }).stdout || '';
  const gateways = ps.split('\n')
    .filter((l) => /\.hermes/.test(l) && /python3 -I -c|gateway run/.test(l) && !/mcp_death_supervisor|kernel_runner/.test(l))
    .map((l) => l.trim().replace(/\s+/g, ' ').slice(0, 60));
  const logFile = path.join(hermesHome, 'logs', 'agent.log');
  let log = '';
  try { log = fs.readFileSync(logFile, 'utf8').slice(-4_000_000); } catch {}
  const registered = (server) => {
    const re = new RegExp(`MCP server '${server}'[^\\n]*registered (\\d+) tool`, 'g');
    let m; let last = null;
    while ((m = re.exec(log))) last = { tools: Number(m[1]), at: log.slice(Math.max(0, m.index - 200), m.index).split('\n').pop().slice(0, 23) };
    return last;
  };
  const sessionsDir = path.join(hermesHome, 'sessions');
  let aaCalls = 0;
  let assessCalls = 0;
  try {
    for (const name of fs.readdirSync(sessionsDir)) {
      let raw = '';
      try { raw = fs.readFileSync(path.join(sessionsDir, name), 'utf8'); } catch { continue; }
      aaCalls += (raw.match(/"(?:name|tool_name)"\s*:\s*"mcp__artificial_analysis__[a-z_]+"/g) || []).length;
      assessCalls += (raw.match(/"(?:name|tool_name)"\s*:\s*"mcp__agent2mind__assessment_submit"/g) || []).length;
    }
  } catch {}
  const store = createAssessor().deps.store;
  const used = store.list().flatMap((j) => (((j.steps || {}).evidence && j.steps.evidence.records) || [])
    .filter((r) => r.source === 'artificial-analysis' && r.status !== 'unavailable')
    .map((r) => ({ assessmentId: j.id, status: r.status, fetchedAt: r.fetchedAt })));
  const instructions = readInstructionLines(cfgText);
  let wanted = [];
  try { wanted = fs.readFileSync(path.join(P.ROOT, 'docs', 'hermes-supervisor-instructions.txt'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')); } catch {}
  const aaReg = registered('artificial-analysis');
  const a2mReg = registered('agent2mind');
  return {
    account: { user, uid, home, hermesHome },
    gateways,
    config: { readable: !cfgError, error: cfgError, hasArtificialAnalysis: /^\s{2}artificial-analysis\s*:/m.test(cfgText), hasAgent2mind: /^\s{2}agent2mind\s*:/m.test(cfgText) },
    facts: {
      credentialConfigured: { value: key.found, source: key.source || null },
      mcpConnected: { value: !!aaReg, detail: aaReg, from: logFile },
      evidenceToolCalled: { value: aaCalls > 0, calls: aaCalls, from: sessionsDir },
      evidenceUsedInAssessment: { value: used.length > 0, records: used.length, latest: used.slice(-1)[0] || null, from: store.file }
    },
    agent2mindMcp: { registered: a2mReg, hasAssessmentTools: a2mReg ? a2mReg.tools >= 12 : false, assessmentSubmitCalls: assessCalls },
    instructions: { entries: instructions.length, policyLines: wanted.length, policyLinesPresent: wanted.filter((l) => instructions.includes(l)).length }
  };
}

if (sub === 'help' || sub === '-h' || sub === '--help') { console.log(USAGE); process.exit(0); }

if (sub === 'runtime') {
  const r = runtimeAudit({ hermesHome: valueOf('--hermes-home') || undefined });
  const yes = (v) => (v ? 'yes' : 'NO ');
  out(r, [
    `account   ${r.account.user} (uid ${r.account.uid})  hermes home ${r.account.hermesHome}`,
    `gateway   ${r.gateways.length ? r.gateways.join('\n          ') : 'none running for this account'}`,
    `config    ${r.config.readable ? 'readable' : 'unreadable: ' + r.config.error}; artificial-analysis ${yes(r.config.hasArtificialAnalysis)}; agent2mind ${yes(r.config.hasAgent2mind)}`,
    `AA        credential configured  ${yes(r.facts.credentialConfigured.value)} ${r.facts.credentialConfigured.source || ''}`,
    `          MCP connected          ${yes(r.facts.mcpConnected.value)} ${r.facts.mcpConnected.detail ? r.facts.mcpConnected.detail.tools + ' tools at ' + r.facts.mcpConnected.detail.at : ''}`,
    `          evidence tool called   ${yes(r.facts.evidenceToolCalled.value)} ${r.facts.evidenceToolCalled.calls} call(s) by the Hermes LLM in sessions`,
    `          used in assessment     ${yes(r.facts.evidenceUsedInAssessment.value)} ${r.facts.evidenceUsedInAssessment.records} record(s) in ${r.facts.evidenceUsedInAssessment.from}`,
    `agent2mind MCP  ${r.agent2mindMcp.registered ? r.agent2mindMcp.registered.tools + ' tools at ' + r.agent2mindMcp.registered.at : 'not registered in this log'}; assessment tools ${yes(r.agent2mindMcp.hasAssessmentTools)} (restart the gateway after an MCP upgrade)`,
    `instructions    ${r.instructions.entries} coding_instructions; ${r.instructions.policyLinesPresent}/${r.instructions.policyLines} canonical policy lines present`
  ].join('\n'));
  process.exit(0);
}

const assessor = createAssessor();

if (sub === 'submit') {
  const file = valueOf('--task');
  if (!file) { console.error(USAGE); process.exit(2); }
  let pkg;
  try { pkg = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')); } catch (e) { console.error(`hermes submit: cannot read ${file}: ${e.message}`); process.exit(2); }
  const s = assessor.submit(pkg);
  if (!s.ok) { out(s, `hermes submit: ${s.error} — ${s.detail}`); process.exit(2); }
  let job = s.job;
  if (!s.duplicate && !argv.includes('--no-run')) job = (await assessor.run(job.id)).job || assessor.deps.store.get(job.id);
  out({ duplicate: s.duplicate, job }, `${s.duplicate ? 'duplicate of ' : ''}${line(job)}\n${job.summary || '(queued)'}`);
  process.exit(0);
}
if (sub === 'run') {
  const r = await assessor.run(argv[1] || '');
  out(r, r.job ? `${line(r.job)}\n${r.job.summary || ''}${r.ok ? '' : '\n' + r.error}` : r.error);
  process.exit(r.ok ? 0 : 1);
}
if (sub === 'tick') {
  const r = await assessor.tick();
  out(r, `checked ${r.checkedAt}; triggered ${r.triggered.length}; ran ${r.ran.length}\n${[...r.triggered.map((t) => `  + ${t.id} (${t.reason})`), ...r.ran.map((x) => `  > ${x.id} → ${x.state}`)].join('\n')}`);
  process.exit(0);
}
if (sub === 'state') {
  const id = argv[1] && !argv[1].startsWith('--') ? argv[1] : '';
  const store = assessor.deps.store;
  if (id) { const job = store.get(id); out(job, job ? JSON.stringify(job, null, 2) : 'unknown assessment'); process.exit(job ? 0 : 1); }
  const rows = store.list().filter((j) => !valueOf('--project') || j.project === valueOf('--project'));
  out(rows, rows.map(line).join('\n') || 'no assessments');
  process.exit(0);
}
if (sub === 'failure') {
  const r = await assessor.failure({ assessmentId: argv[1], summary: valueOf('--summary'), stopped: argv.includes('--stopped') });
  out(r, r.ok ? `${line(r.job)}\n${r.job.summary}` : `${r.error}${r.detail ? ' — ' + r.detail : ''}`);
  process.exit(r.ok ? 0 : 1);
}
if (sub === 'decide') {
  const r = assessor.decide({ assessmentId: argv[1], decision: valueOf('--decision'), by: valueOf('--by') || 'claude', note: valueOf('--note') });
  out(r, r.ok ? line(r.job) : r.error);
  process.exit(r.ok ? 0 : 1);
}
console.error(USAGE);
process.exit(2);
