// `node src/cli.mjs hermes <sub>` — the Orchestrator → Hermes handoff and the
// runtime audit. Loaded before the CLI's machine scan; nothing here needs it.
import fs from 'node:fs';
import path from 'node:path';
import { createAssessor } from './assessment.mjs';
import { approveProposal, rejectProposal, setProposalText } from './a2a-approval.mjs';
import { createGateway } from './a2a-gateway.mjs';
import { runtimeAudit, runtimeAuditText } from './hermes-runtime.mjs';
import { STATE_DIR } from './paths.mjs';
import { runQualityGate } from './quality-gate.mjs';
import { redactSecrets } from './strategy.mjs';

const argv = process.argv.slice(2);
if (argv[0] === 'hermes') argv.shift();
const sub = argv[0] || 'help';
const valueOf = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] || '' : '');
const json = argv.includes('--json');
const out = (value, text) => { if (json) console.log(JSON.stringify(value, null, 2)); else console.log(text); };
const USAGE = `usage: node src/cli.mjs hermes <command>

  submit --task <task.json> [--no-run]   hand Hermes one authorized task (runs the assessment)
  run <assessmentId>                     run / resume one queued assessment
  tick                                   one supervisor pass (cheap checks; runs queued jobs)
  state [<assessmentId>] [--project p]   show assessments
  dry                                    list agents with an open credit mark
  clear-dry <agent> [--note <text>]      clear an agent's credit mark after top-up
  failure <assessmentId> --summary <text> --stopped   report a confirmed worker failure
  decide <assessmentId> --decision accept|cancel|reassess|retry|reassign|regate [--by claude]
    regate (re-run a failed quality gate on the same implementation)
  decide <assessmentId> --decision authorize --agent <id> [--model <id>] --note <text> [--by claude]
  proposals [--project p]                list A2A proposals with untrusted request previews
  approve <taskId> --brief <path> [--note <text>]
    Resolve relative --brief paths against the proposal's project root.
  reject <taskId> --note <text>
  proposal <taskId> --question <text> | --summary <text> --merged <sha> | --close-failed <text>
  runtime [--hermes-home <dir>]          audit this account's Hermes runtime (no secrets printed)
  add --json for machine output`;

async function exit(code) {
  // Each callback runs after the stream's earlier writes have completed.
  await Promise.all([
    new Promise((resolve) => process.stdout.write('', resolve)),
    new Promise((resolve) => process.stderr.write('', resolve))
  ]);
  process.exit(code);
}

function line(job, { labelProposal = false } = {}) {
  const p = job.steps && job.steps.local && job.steps.local.proposed;
  const proposal = p ? (labelProposal ? 'proposed: ' : '') + p.agent + '/' + p.model : '—';
  return `${job.id}  ${job.state.padEnd(22)} ${proposal}  ${job.requires && job.requires.length ? '[' + job.requires.join(', ') + ']' : ''}`;
}

if (sub === 'help' || sub === '-h' || sub === '--help') { console.log(USAGE); await exit(0); }

if (sub === 'runtime') {
  const r = runtimeAudit({ hermesHome: valueOf('--hermes-home') || undefined });
  out(r, runtimeAuditText(r));
  await exit(0);
}

try {
  if (sub === 'proposals') {
    const { proposals } = createGateway({ stateDir: STATE_DIR, baseUrl: 'http://127.0.0.1' });
    const rows = proposals.list({ project: valueOf('--project') || undefined })
      .map(({ taskId, project, caller, state, createdAt, request }) => ({
        taskId, project, caller, state, createdAt, untrusted: redactSecrets(request || '').slice(0, 120)
      }));
    const text = json ? JSON.stringify(rows, null, 2) : rows.map((row) =>
      `${row.taskId}  ${row.project}  ${row.caller}  ${row.state}  ${row.createdAt}  untrusted: ${JSON.stringify(row.untrusted)}`
    ).join('\n') || 'no A2A proposals';
    console.log(text);
    await exit(0);
  }
  if (['approve', 'reject', 'proposal'].includes(sub)) {
    const taskId = argv[1];
    if (!taskId || taskId.startsWith('--')) { console.error(`hermes ${sub}: a taskId is required`); await exit(1); }
    const arg = (flag) => {
      if (!argv.includes(flag)) return undefined;
      const value = valueOf(flag);
      return value.startsWith('--') ? '' : value;
    };
    let result;
    if (sub === 'approve') {
      result = approveProposal({ taskId, brief: arg('--brief'), note: arg('--note'), assessor: createAssessor() });
    } else if (sub === 'reject') {
      result = rejectProposal({ taskId, note: arg('--note') });
    } else {
      result = setProposalText({
        taskId, question: arg('--question'), summary: arg('--summary'),
        mergeCommit: arg('--merged'), closeFailed: arg('--close-failed')
      });
    }
    if (!result.ok) { out(result, result.error); await exit(1); }
    const { state, assessmentId } = result.proposal;
    out({ ok: true, taskId, state, assessmentId }, `${taskId}  ${state}${assessmentId ? '  ' + assessmentId : ''}`);
    await exit(0);
  }

  const assessor = createAssessor({ runQualityGate });

  if (sub === 'dry') {
    const rows = assessor.dryAgents();
    out(rows, rows.map(({ agent, at, signal }) => `${agent}  ${at}  ${signal || 'unknown signal'}`).join('\n') || 'no dry agents');
    await exit(0);
  }
  if (sub === 'clear-dry') {
    const agent = argv[1];
    if (!agent || agent.startsWith('--')) { console.error('hermes clear-dry: an agent is required'); await exit(1); }
    const cleared = assessor.dryAgents().some((row) => row.agent === agent)
      && assessor.deps.store.clearDryAgent(agent, { note: valueOf('--note') || null });
    if (!cleared) { console.error(`hermes clear-dry: ${agent} has no dry mark`); await exit(1); }
    out(cleared, `Cleared dry mark for ${agent}`);
    await exit(0);
  }
  if (sub === 'submit') {
    const file = valueOf('--task');
    if (!file) { console.error(USAGE); await exit(2); }
    let pkg;
    try { pkg = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')); } catch (e) { console.error(`hermes submit: cannot read ${file}: ${e.message}`); await exit(2); }
    // The operator's own shell: an explicit local channel (not the fail-closed default for stored jobs).
    const s = assessor.submit(pkg, { channel: 'local' });
    if (!s.ok) { out(s, `hermes submit: ${s.error} — ${s.detail}`); await exit(2); }
    let job = s.job;
    if (!s.duplicate && !argv.includes('--no-run')) job = (await assessor.run(job.id)).job || assessor.deps.store.get(job.id);
    const outside = s.precheck?.outside;
    const advisory = outside?.length
      ? `\npre-check: ${outside.length} existing test(s) import changed files but are not in Files: or the brief: ${outside.join(', ')}`
      : '';
    const output = json
      ? JSON.stringify({ duplicate: s.duplicate, job, precheck: s.precheck }, null, 2)
      : `${s.duplicate ? 'duplicate of ' : ''}${line(job)}${advisory}\n${job.summary || '(queued)'}`;
    console.log(output);
    await exit(0);
  }
  if (sub === 'run') {
    const r = await assessor.run(argv[1] || '');
    out(r, r.job ? `${line(r.job)}\n${r.job.summary || ''}${r.ok ? '' : '\n' + r.error}` : r.error);
    await exit(r.ok ? 0 : 1);
  }
  if (sub === 'tick') {
    const r = await assessor.tick();
    out(r, `checked ${r.checkedAt}; triggered ${r.triggered.length}; ran ${r.ran.length}\n${[...r.triggered.map((t) => `  + ${t.id} (${t.reason})`), ...r.ran.map((x) => `  > ${x.id} → ${x.state}`)].join('\n')}`);
    // Tick starts quality gates in the background. Let them save their results before exiting.
    await new Promise((resolve) => process.once('beforeExit', resolve));
    await exit(0);
  }
  if (sub === 'state') {
    const id = argv[1] && !argv[1].startsWith('--') ? argv[1] : '';
    const store = assessor.deps.store;
    if (id) {
      const job = store.get(id);
      out(job, job ? JSON.stringify(job, null, 2) : 'unknown assessment');
      await exit(job ? 0 : 1);
    }
    const rows = store.list().filter((j) => !valueOf('--project') || j.project === valueOf('--project'));
    out(rows, rows.map((job) => line(job, { labelProposal: true })).join('\n') || 'no assessments');
    await exit(0);
  }
  if (sub === 'failure') {
    const r = await assessor.failure({ assessmentId: argv[1], summary: valueOf('--summary'), stopped: argv.includes('--stopped') });
    out(r, r.ok ? `${line(r.job)}\n${r.job.summary}` : `${r.error}${r.detail ? ' — ' + r.detail : ''}`);
    await exit(r.ok ? 0 : 1);
  }
  if (sub === 'decide') {
    const decision = valueOf('--decision');
    const agent = valueOf('--agent');
    const model = argv.includes('--model') ? valueOf('--model') : undefined;
    if (decision === 'authorize' && (!agent.trim() || agent.startsWith('--'))) {
      console.error('hermes decide --decision authorize requires --agent <id>');
      await exit(2);
    }
    const r = assessor.decide({ assessmentId: argv[1], decision, by: valueOf('--by') || 'claude', note: valueOf('--note'), agent, model });
    out(r, r.ok ? line(r.job) : `${r.error}${r.detail ? ' — ' + r.detail : ''}`);
    await exit(r.ok ? 0 : 1);
  }
} catch (error) {
  const message = String(error?.message ?? error).replace(/[\r\n]+/g, ' ');
  console.error(`hermes: ${message}`);
  await exit(1);
}
console.error(USAGE);
await exit(2);
