#!/usr/bin/env node
// Prepare a dispatcher copy with a kimi) branch. The shared
// /usr/local/bin/agent-dispatch is root-owned: this tool only writes a copy and
// prints the sudo commands. Run the real headless smoke test before a lane uses
// kimi; the branch passes --auto so a dispatch cannot sit on a prompt.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { patchKimiDispatcher, patchClineDispatcher, KIMI_BRANCH, CLINE_BRANCH } from '../src/dispatch-patch.mjs';
import { backupFile } from '../src/backup.mjs';

const ROOT_DISPATCH = '/usr/local/bin/agent-dispatch';
const USAGE = `usage: node tools/patch-dispatcher.mjs [--agent kimi|cline] [--source <dispatcher>] [--out <path> | --check]

  --agent <id>     branch to add: kimi (default) or cline
  --source <file>  dispatcher to read (default: $AGENT2MIND_DISPATCH, else ${ROOT_DISPATCH})
  --out <path>     write a patched copy (never ${ROOT_DISPATCH})
  --check          report whether the selected agent) branch exists; exit 1 when it is missing

Never writes the shared dispatcher. For root, back up and install the copy:
  sudo cp -p ${ROOT_DISPATCH} ${ROOT_DISPATCH}.bak.$(date +%Y%m%d-%H%M%S)
  sudo install -m 755 <copy> ${ROOT_DISPATCH}
  sudo bash -n ${ROOT_DISPATCH}`;

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const value = (flag, fallback = '') => {
  const i = argv.indexOf(flag);
  return i === -1 ? fallback : (argv[i + 1] ?? fallback);
};
const expand = (p) => (p && p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);

if (has('--help') || has('-h')) { console.log(USAGE); process.exit(0); }

const source = path.resolve(expand(value('--source', process.env.AGENT2MIND_DISPATCH || ROOT_DISPATCH)));
if (!fs.existsSync(source)) { console.error(`patch-dispatcher: source not found: ${source}`); process.exit(2); }

const raw = fs.readFileSync(source, 'utf8');
const agent = value('--agent', 'kimi');
if (!['kimi', 'cline'].includes(agent)) { console.error(`patch-dispatcher: unknown --agent '${agent}' (kimi or cline)`); process.exit(2); }
const hasBranch = new RegExp('^\\s*' + agent + '\\)', 'm').test(raw);

if (has('--check')) {
  console.log(hasBranch ? `${source}: already has a ${agent}) branch` : `${source}: needs a ${agent}) branch`);
  process.exit(hasBranch ? 0 : 1);
}

let result;
try {
  result = agent === 'cline'
    ? patchClineDispatcher(raw, { pathPrepend: value('--path') })
    : patchKimiDispatcher(raw, { pathPrepend: value('--path') });
} catch (e) {
  console.error(`patch-dispatcher: ${e.message}`);
  console.error(`patch-dispatcher: no file was written (${source})`);
  process.exit(2);
}
if (result.already) {
  console.log(`${source}: already has a ${agent}) branch; nothing to do.`);
  process.exit(0);
}

const outArg = value('--out');
if (!outArg) {
  console.log(`run_agent() branch to add for ${agent}:`);
  console.log(`  ${(agent === 'cline' ? CLINE_BRANCH : KIMI_BRANCH).trim()}`);
  console.log('cmd_run() whitelist: add |kimi to the codex|…|goose) case.');
  if (value('--path')) console.log(`PATH: prepend ${value('--path')} in the copy.`);
  console.log('Write a copy with --out <path> (for example --out ~/bin/agent-dispatch).');
  process.exit(0);
}

const out = path.resolve(expand(outArg));
if (out === ROOT_DISPATCH) {
  console.error('patch-dispatcher: refusing to write the shared root-owned dispatcher.');
  console.error('Write a private copy with --out <path>, or install that copy as root:');
  console.error(`  sudo cp -p ${ROOT_DISPATCH} ${ROOT_DISPATCH}.bak.$(date +%Y%m%d-%H%M%S)`);
  console.error(`  sudo install -m 755 <copy> ${ROOT_DISPATCH}`);
  process.exit(2);
}

fs.mkdirSync(path.dirname(out), { recursive: true });
const backup = fs.existsSync(out) ? backupFile(out) : null;
fs.writeFileSync(out, result.text, { mode: 0o755 });
fs.chmodSync(out, 0o755);

console.log(`patched copy: ${out}${backup ? ` (backup ${backup})` : ''}`);
console.log('next:');
console.log('  kimi -p "Reply with exactly: OK"    # must exit 0 before a lane uses it');
console.log(`  bin/agent-project <project> --dispatcher ${out} --lane "<lane>" --brief <task.md> --dry-run`);
console.log('shared dispatcher (root):');
console.log(`  sudo cp -p ${ROOT_DISPATCH} ${ROOT_DISPATCH}.bak.$(date +%Y%m%d-%H%M%S)`);
console.log(`  sudo install -m 755 ${out} ${ROOT_DISPATCH}`);
console.log(`  sudo bash -n ${ROOT_DISPATCH}`);
