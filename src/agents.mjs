import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';
import { backupFile } from './backup.mjs';
import { HEADLESS } from './headless.mjs';

// The roster is data, not code: data/agents.json. The defaults below seed it once.
// flag / flagVerified come from `<bin> --help` probes on this machine (2026-10-26).
const REG = P.dataFile('agents.json');

export const DEFAULT_AGENTS = [
  { id: 'codex',    bin: 'codex',    lane: 'core implementation', catalog: 'codex',       flag: '--model', flagVerified: true,  flagNote: 'codex --help', openrouter: 'proxy',     orPrefix: '',          orNote: 'OpenAI-native: needs a model_providers block + base_url, not just --model' },
  { id: 'agy',      bin: 'agy',      lane: 'UI & frontend',       catalog: 'antigravity', flag: '--model', effort: '--effort', flagVerified: true,  flagNote: 'agy --help: --model; agy models lists account models', openrouter: 'vendor', orNote: 'antigravity — Google auth only' },
  { id: 'dsh',      bin: 'dsh',      lane: 'long-tail fixes',     catalog: null,          flag: '', flagVerified: false, flagNote: 'dsh has no --model flag; model lives in its profile', openrouter: 'vendor', orNote: 'DeepSeek harness: own provider, unverified' },
  { id: 'pi',       bin: 'pi',       lane: 'tests & CI',          catalog: 'pi',          flag: '--model', flagVerified: false, flagNote: 'pi keeps its model in ~/.pi/agent/settings.json', settings: '~/.pi/agent/settings.json', openrouter: 'native', orPrefix: '', orNote: 'already an OpenRouter key holder' },
  { id: 'grok',     bin: 'grok',     lane: 'perf & refactor',     catalog: 'grok',        flag: '--model', flagVerified: true,  flagNote: 'grok --help', effort: '--effort', openrouter: 'vendor', orNote: 'xAI auth only' },
  { id: 'muse',     bin: 'muse',     lane: 'docs & migration',    catalog: null,          flag: '--model', flagVerified: true,  flagNote: 'muse --help', effort: '--effort', openrouter: 'vendor', orNote: 'muse --help: provider is meta, echo or local only' },
  { id: 'opencode', bin: 'opencode', lane: 'API & integration',   catalog: 'opencode2',   modelsCmd: ['models'], flag: '-m',      flagVerified: true,  flagNote: 'proven in routing history', openrouter: 'supported', orPrefix: 'openrouter/', orNote: 'needs OPENROUTER_API_KEY in the environment' },
  { id: 'codebuddy', bin: 'codebuddy', lane: 'review & second opinion', catalog: null,     flag: '--model', flagVerified: true, modelsCmd: ['--help'], modelsParse: 'supported-list', flagNote: 'codebuddy --help (2.187.0): --model <id>, ids listed after "Currently supported:"; the default lives in ~/.codebuddy/settings.json', openrouter: 'vendor', orNote: 'CodeBuddy CLI on a Tencent account (CodeBuddy Pro) - native login by default; a Tencent key is optional' },
];

const write = (list) => {
  backupFile(REG);
  fs.mkdirSync(path.dirname(REG), { recursive: true });
  const contents = JSON.stringify({ version: 1, updated: new Date().toISOString(), agents: list }, null, 2) + '\n';
  const previous = fs.statSync(REG, { throwIfNoEntry: false });
  const mode = previous ? previous.mode & 0o777 : 0o666;
  const temporary = `${REG}.tmp-${randomUUID()}`;
  // A live Verify worker may load the registry while the dashboard saves it.
  try {
    fs.writeFileSync(temporary, contents, { mode, flag: 'wx' });
    if (previous) fs.chmodSync(temporary, mode);
    fs.renameSync(temporary, REG);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
};

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(REG, 'utf8'));
    if (Array.isArray(j.agents)) return j.agents;
  } catch {}
  const seed = DEFAULT_AGENTS.map((a) => ({ ...a }));
  write(seed);
  return seed;
}

export let AGENTS = load();
// Coordinators are observed but never workers: no lane, no rung, no dispatch.
// One list for the planner, the scanner, the discovery filter and the Fleet's
// read-only coordinator strip, so "excluded" cannot mean four different things.
// `bin: null` means the role is a service, not a CLI (JEV).
export const COORDINATORS = Object.freeze([
  { id: 'claude', role: 'Orchestrator', bin: 'claude' },
  { id: 'hermes', role: 'Agent Coordinator', bin: 'hermes' },
  { id: 'jev', role: 'Orchestration Partner', bin: null }
]);
export const EXCLUDED = new Set(COORDINATORS.map((c) => c.id));
export const byId = (id) => AGENTS.find((a) => a.id === id);
export const modes = ['native', 'supported', 'proxy', 'vendor'];

// Shell export names cannot contain '-' or start with a digit. The roster id can,
// so MINIMAX-CODE_FLAGS is written as MINIMAX_CODE_FLAGS.
export const envVar = (id) => String(id || '')
  .toUpperCase()
  .replace(/[^A-Z0-9_]/g, '_')
  .replace(/^([0-9])/, '_$1') + '_FLAGS';

export const runEnvVar = (id) => `A2M_RUN_${envVar(id).slice(0, -'_FLAGS'.length)}`;
export const runTemplate = (agent) => agent.headless?.run || HEADLESS[agent.id]?.run || null;

export function a2aModelsError(models) {
  if (!Array.isArray(models) || models.length < 1 || models.length > 8) {
    return 'models must contain 1-8 model ids';
  }
  for (const model of models) {
    if (typeof model !== 'string' || !/^[A-Za-z0-9][\w.:\/-]{0,63}$/.test(model)) {
      return 'models must be valid model ids of 1-64 chars';
    }
  }
  return null;
}

export function addAgent(spec) {
  const id = String(spec.id || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9_-]{1,24}$/.test(id)) throw new Error('id must be 2-25 chars: a-z, 0-9, _ or -');
  if (byId(id)) throw new Error('agent already registered: ' + id);
  const isA2A = spec.runtime !== undefined;
  let bin;
  let models;
  if (isA2A) {
    if (spec.runtime !== 'a2a') throw new Error('runtime must be a2a when specified');
    if (typeof spec.a2a !== 'string' || !/^[a-z0-9-]{2,32}$/.test(spec.a2a)) {
      throw new Error('a2a endpoint name must be 2-32 chars: a-z, 0-9 or -');
    }
    const modelsError = a2aModelsError(spec.models);
    if (modelsError) throw new Error(modelsError);
    models = [...spec.models];
  } else {
    bin = String(spec.bin || id).trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._@+-]{0,63}$/.test(bin)) {
      throw new Error('bin must be a bare command name on PATH (letters, digits, . _ @ + -; no slashes)');
    }
  }
  let headless;
  if (!isA2A && spec.headless != null) {
    if (typeof spec.headless !== 'object' || Array.isArray(spec.headless)) throw new Error('headless must be an object');
    headless = { ...spec.headless };
    delete headless.test; // Test evidence is written by recordHeadlessTest.
    if (Object.hasOwn(headless, 'run')) {
      const run = Array.isArray(headless.run) ? [...headless.run] : [];
      if (run.length < 1 || run.length > 8 || run[0] !== bin
          || !run.every((token) => typeof token === 'string' && /^[A-Za-z0-9][A-Za-z0-9._@+=:\/,-]*$/.test(token))) {
        throw new Error('headless.run must contain 1-8 safe argv tokens starting with bin');
      }
      headless.run = run;
    }
  }
  const agent = {
    id, ...(isA2A ? { runtime: 'a2a', a2a: spec.a2a, models } : { bin }),
    lane: String(spec.lane || 'unassigned').trim(),
    catalog: spec.catalog ? String(spec.catalog) : null,
    flag: spec.flag != null ? String(spec.flag) : '--model',
    flagVerified: !!spec.flagVerified,
    flagNote: String(spec.flagNote || 'added from the dashboard'),
    openrouter: modes.includes(spec.openrouter) ? spec.openrouter : 'vendor',
    orPrefix: spec.orPrefix ?? '',
    orNote: String(spec.orNote || ''),
    source: spec.source === 'scan' ? 'scan' : 'manual',
    addedAt: spec.addedAt || null,
    dispatchable: spec.dispatchable !== false,
    // The listing command runs without a shell (execFileSync), so plain argv tokens only.
    ...(!isA2A && Array.isArray(spec.modelsCmd) && spec.modelsCmd.length && spec.modelsCmd.length <= 4
      && spec.modelsCmd.every((t) => typeof t === 'string' && /^[A-Za-z0-9-][\w.=-]*$/.test(t)) ? { modelsCmd: [...spec.modelsCmd] } : {}),
    ...(headless ? { headless } : {}),
    ...(spec.research ? { research: spec.research } : {})
  };
  const next = [...AGENTS, agent];
  write(next);
  AGENTS = next;
  return agent;
}

export function recordHeadlessTest(id, { ok, at, output }) {
  const agent = byId(id);
  if (!agent) throw new Error('unknown agent: ' + id);
  const headless = { ...agent.headless, test: { ok, at, output: String(output ?? '').slice(0, 200) } };
  write(AGENTS.map((a) => a === agent ? { ...a, headless } : a));
  agent.headless = headless;
}

export function removeAgent(id) {
  if (!byId(id)) throw new Error('unknown agent: ' + id);
  const next = AGENTS.filter((a) => a.id !== id);
  write(next);
  AGENTS = next;
  return AGENTS.map((a) => a.id);
}
