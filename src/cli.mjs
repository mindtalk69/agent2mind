import { scanAll } from './scan.mjs';
import { fleetHealth, parseRoutingLog, spendFromSessions, gateStats } from './health.mjs';
import * as S from './strategy.mjs';
import { scaffold, scaffoldStacks, bootstrapPlan, bootstrapApply } from './scaffold.mjs';
import * as OR from './openrouter.mjs';
import fs from 'node:fs';
import path from 'node:path';

const cmd = process.argv[2] || 'scan';
const scan = scanAll();
const rows = [];
for (const p of scan.projects) { try { rows.push(...parseRoutingLog(fs.readFileSync(path.join(p.dir, 'tasks', 'ROUTING-LOG.md'), 'utf8'))); } catch {} }
const health = fleetHealth(rows);
const strategy = S.loadStrategy(scan);

if (cmd === 'scan') {
  console.log(`home ${scan.home} · orca ${scan.orca || 'n/a'}`);
  for (const a of scan.agents) {
    const h = health.agents[a.id] || {};
    console.log(`${(a.ready ? 'ON ' : 'off')} ${a.id.padEnd(9)} ${String(a.model.value || '—').padEnd(34)} score ${String(h.score ?? '—').padStart(3)}  dispatches ${String(h.dispatches ?? 0).padStart(3)}  ${h.lastDate || ''}`);
  }
  const t = health.totals;
  console.log(`\nfailures: ${Object.entries(t).filter(([k]) => k !== 'dispatches' && t[k]).map(([k, v]) => `${k}=${v}`).join(' ') || 'none'}`);
  const sp = spendFromSessions();
  console.log(`tokens: ${sp.total.total.toLocaleString()} total (${sp.total.input.toLocaleString()} in / ${sp.total.output.toLocaleString()} out) from ${sp.scanned} session files`);
  const g = gateStats();
  console.log(`gate: ${g ? `${g.runs} runs, ${g.accept} accept / ${g.escalate} escalate` : 'no log'}`);
  process.exit(0);
}
if (cmd === 'plan') {
  const plan = S.buildPlan(strategy, scan, { updateClaudeMd: process.argv.includes('--claude-md') });
  for (const c of plan.changes) {
    console.log(`\n[${c.kind}] ${c.file}`);
    const b = c.before.split('\n').length, a = c.after.split('\n').length;
    console.log(`  ${b} → ${a} lines`);
  }
  console.log(`\n${plan.changes.length} file(s) would change; ${plan.privileged.length} privileged item(s) need sudo.`);
  process.exit(0);
}
if (cmd === 'apply') {
  const yes = process.argv.includes('--yes');
  const plan = S.buildPlan(strategy, scan, { updateClaudeMd: process.argv.includes('--claude-md') });
  const res = S.applyPlan(plan, { confirm: yes });
  console.log(JSON.stringify(res, null, 2));
  process.exit(res.applied ? 0 : 1);
}
if (cmd === 'key') {
  const sub = process.argv[3] || 'show';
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
if (cmd === 'bootstrap') {
  const project = process.argv[3];
  const yes = process.argv.includes('--yes');
  try {
    const plan = bootstrapPlan({ project, strategy, scan });
    console.log(project + '  (' + plan.stack + ')  ' + plan.dir);
    for (const e of plan.entries) console.log('  ' + e.action.padEnd(7) + e.file.padEnd(24) + e.note);
    if (!yes) { console.log('\ndry run — nothing written. add --yes to apply.'); process.exit(0); }
    const out = bootstrapApply(plan);
    console.log('\nwritten: ' + out.written.join(', '));
    process.exit(0);
  } catch (e) { console.error(String(e.message || e)); process.exit(1); }
}
if (cmd === 'new') {
  const name = process.argv[3];
  const arg = (k, d) => { const hit = process.argv.find((a) => a.startsWith('--' + k + '=')); return hit ? hit.split('=')[1] : d; };
  const stack = arg('stack', 'node');
  const lanes = (arg('lanes', '') || '').split(',').filter(Boolean);
  const out = scaffold({ name, stack, root: arg('root', undefined), git: arg('git', 'true') !== 'false', lanes, strategy });
  S.saveStrategy(strategy);
  console.log(JSON.stringify(out, null, 2));
  process.exit(0);
}
if (cmd === 'stacks') { console.log(scaffoldStacks.join(' ')); process.exit(0); }
if (cmd === 'export') {
  const sp = spendFromSessions(); const g = gateStats();
  process.stdout.write(S.exportMarkdown(strategy, scan, health, sp, g));
  process.exit(0);
}
console.log('usage: node src/cli.mjs scan|plan|apply|export [--yes] [--claude-md]');
