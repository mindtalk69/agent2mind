#!/usr/bin/env node
// Inject behavioural lines into a Hermes profile's agent.coding_instructions.
// The profile config is account-owned and large: this tool only touches that
// one YAML list, writes a 600 backup, and is idempotent. It never creates the
// key if the profile shape is unexpected — refuse instead of guessing.
import fs from 'node:fs';
import path from 'node:path';
import { backupFile } from '../src/backup.mjs';
import { injectInstructions, parseInstructionFile } from '../src/hermes-instructions.mjs';

const USAGE = `usage: node tools/hermes-instructions.mjs --config <config.yaml> --file <instructions.txt> [--create-key] [--apply]

  --config <path>  Hermes profile config (for example /home/orca/.hermes/config.yaml)
  --file <path>    one instruction per line; blank lines and # comments are ignored
  --create-key     add agent.coding_instructions if the block exists but the key does not
  --apply          write (a 600 backup is created); default is a dry run`;

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const value = (flag) => {
  const i = argv.indexOf(flag);
  return i === -1 ? '' : (argv[i + 1] || '');
};

if (has('--help') || has('-h')) { console.log(USAGE); process.exit(0); }

const configPath = value('--config');
const filePath = value('--file');
if (!configPath || !filePath) { console.error(USAGE); process.exit(2); }

// `# supersedes: <prefix>` lines name older instructions to remove.
const { entries: instructions, supersedes } = parseInstructionFile(fs.readFileSync(filePath, 'utf8'));


let result;
try {
  result = injectInstructions(fs.readFileSync(configPath, 'utf8'), instructions, { createKey: has('--create-key'), remove: supersedes });
} catch (e) {
  console.error(`hermes-instructions: ${e.message}`);
  console.error(`hermes-instructions: no file was written (${configPath})`);
  process.exit(2);
}

if (!has('--apply')) {
  console.log(`${configPath}: ${result.added.length} instruction(s) would be ${result.created ? 'added under a new coding_instructions key' : 'added'}, ${result.removed.length} superseded removed, ${result.skipped} already present`);
  for (const text of result.removed) console.log('  - ' + text);
  for (const text of result.added) console.log('  + ' + text);
  console.log('dry run — pass --apply to write with a 600 backup');
  process.exit(0);
}
if (!result.added.length && !result.removed.length) {
  console.log(`${configPath}: already up to date (${result.skipped} instruction(s) present)`);
  process.exit(0);
}

const backup = backupFile(configPath);
fs.writeFileSync(configPath, result.text);
console.log(`${configPath}: added ${result.added.length}, removed ${result.removed.length} superseded instruction(s); backup ${backup || '(none: new file)'}`);
console.log('restart Hermes to load them');
