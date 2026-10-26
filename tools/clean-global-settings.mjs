import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Remove stale Caveman native hooks from the agent user's global Claude settings.
// Orca, RTK and jCodeMunch hooks are left untouched. Dry-run by default.
//
//   sudo -H -u orca node tools/clean-global-settings.mjs --drop-caveman
//   sudo -H -u orca node tools/clean-global-settings.mjs --drop-caveman --apply

const args = new Set(process.argv.slice(2));
const apply = args.has('--apply');
if (!args.has('--drop-caveman')) {
  console.error('usage: clean-global-settings.mjs --drop-caveman [--apply]');
  process.exit(2);
}
if (os.userInfo().username !== 'orca' && process.env.A2M_ALLOW_ANY_USER !== '1') {
  console.error('run as orca (or set A2M_ALLOW_ANY_USER=1 for a fixture)');
  process.exit(2);
}

const file = path.join(process.env.HOME || '/home/orca', '.claude', 'settings.json');
const raw = fs.readFileSync(file, 'utf8');
const settings = JSON.parse(raw);
const drop = (command) => String(command || '').includes('caveman-proxy');

let removedHooks = 0;
let removedRules = 0;
for (const [event, rules] of Object.entries(settings.hooks || {})) {
  const keptRules = [];
  for (const rule of rules || []) {
    const hooks = (rule.hooks || []).filter((h) => !drop(h.command));
    removedHooks += (rule.hooks || []).length - hooks.length;
    if (hooks.length) keptRules.push({ ...rule, hooks });
    else removedRules += 1;
  }
  if (keptRules.length) settings.hooks[event] = keptRules;
  else delete settings.hooks[event];
}

const remaining = Object.values(settings.hooks || {}).flat().flatMap((r) => r.hooks || []);
const summary = {
  file,
  removedHooks,
  removedRules,
  remainingHooks: remaining.length,
  remainingEvents: Object.keys(settings.hooks || {}).length
};

if (!removedHooks) {
  console.log(JSON.stringify({ ...summary, changed: false }));
  process.exit(0);
}
if (!apply) {
  console.log(JSON.stringify({ ...summary, changed: false, dryRun: true }));
  process.exit(0);
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backup = `${file}.agent2mind.bak.${stamp}`;
fs.copyFileSync(file, backup);
fs.chmodSync(backup, 0o600);
const mode = fs.statSync(file).mode & 0o777;
fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
fs.chmodSync(file, mode);
console.log(JSON.stringify({ ...summary, changed: true, backup }));
