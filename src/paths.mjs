import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

// AGENT2MIND_AGENT_HOME lets the dashboard inspect another user's agent configs
// (here: orca owns every agent install, so the server runs as orca and reads its own home).
export const HOME = process.env.AGENT2MIND_AGENT_HOME || process.env.HOME || os.homedir();
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const STATE_DIR = process.env.AGENT2MIND_STATE || path.join(HOME, '.config', 'agent2mind');
export const ENV_FILE = path.join(STATE_DIR, 'env.sh');
// Mutable data (strategy, providers, caches, logs). In a git checkout it stays in the repo's data/,
// as before. Installed from npm the package folder is replaced on every upgrade, so it moves to the
// state directory instead. AGENT2MIND_DATA overrides both. data/routing-policy.json is read-only and
// ships with the code, so it is read from ROOT, not from here.
export const INSTALLED = ROOT.split(path.sep).includes('node_modules');
export const DATA_DIR = process.env.AGENT2MIND_DATA
  ? path.resolve(process.env.AGENT2MIND_DATA)
  : (INSTALLED ? path.join(STATE_DIR, 'data') : path.join(ROOT, 'data'));
export const dataFile = (name) => path.join(DATA_DIR, name);
export const DATA_FILE = dataFile('strategy.json');
export const PROFILE = path.join(HOME, '.profile');
export const BASHRC = path.join(HOME, '.bashrc');
export const CLAUDE_MD = path.join(HOME, '.claude', 'CLAUDE.md');
export const CATALOG = path.join(HOME, '.config', 'orca', 'agent-model-catalog.json');
export const GATE_LOG = process.env.JEV_LOG || '/var/log/jev/gate.jsonl';
export const DISPATCH = process.env.AGENT2MIND_DISPATCH || '/usr/local/bin/agent-dispatch';
// path.delimiter, not ':': Windows separates PATH-style lists with ';', and a
// drive letter (C:\DEV) would otherwise split into 'C' and '\DEV'.
export const PROJECT_ROOTS = (process.env.AGENT2MIND_PROJECT_ROOTS || path.join(HOME, 'projects')).split(path.delimiter);

export const expand = (p) => (p && p.startsWith('~') ? path.join(HOME, p.slice(1)) : p);
