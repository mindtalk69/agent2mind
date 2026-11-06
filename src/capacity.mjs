import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as P from './paths.mjs';

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Codex exposes a provider choice in its config. Keep the parse deliberately
// narrow: we only need to label the active provider, never to guess a token
// headroom or a reset time that the CLI does not publish.
export function readCodexProvider(file = path.join(P.HOME, '.codex', 'config.toml')) {
  const raw = read(file);
  if (!raw) return { provider: null, baseUrl: null, source: file };
  const provider = (raw.match(/^\s*model_provider\s*=\s*"([^"]+)"/m) || [])[1]
    || (raw.match(/^\s*provider\s*=\s*"([^"]+)"/m) || [])[1]
    || null;
  const baseUrl = (raw.match(/^\s*base_url\s*=\s*"([^"]+)"/m) || [])[1] || null;
  return { provider, baseUrl, source: file };
}

function processCounts(agents, lines) {
  const counts = Object.fromEntries(agents.map((a) => [a.id, 0]));
  for (const line of lines || []) {
    for (const a of agents) {
      if (!a.bin) continue;
      const re = new RegExp(`(?:^|[\\s/])${escapeRe(a.bin)}(?:[\\s]|$)`);
      if (re.test(line) && !/agent2mind|grep\s/.test(line)) counts[a.id]++;
    }
  }
  return counts;
}

function liveProcessCounts(agents) {
  try {
    const r = spawnSync('ps', ['-eo', 'args='], { encoding: 'utf8', timeout: 3000 });
    return processCounts(agents, String(r.stdout || '').split('\n'));
  } catch { return {}; }
}

function worktreeCounts(agents, projects) {
  const counts = Object.fromEntries(agents.map((a) => [a.id, 0]));
  for (const p of projects || []) {
    if (!p || !p.dir) continue;
    const base = path.join(path.dirname(p.dir), '.worktrees', path.basename(p.dir));
    let branches = [];
    try { branches = fs.readdirSync(base); } catch { continue; }
    for (const branch of branches) {
      const status = read(path.join(base, branch, '.agent-status'));
      if (!/state=running/.test(status)) continue;
      const id = (status.match(/agent=([a-z0-9_-]+)/) || [])[1];
      if (id && counts[id] != null) counts[id]++;
    }
  }
  return counts;
}

function providerFor(a, s, codex) {
  const model = String(s?.model || a.model?.value || '');
  if (/^openrouter\//.test(model) || /\bopenrouter\//.test(model)) return { provider: 'openrouter', source: 'model prefix' };
  if (/azure|azure-openai/i.test(model)) return { provider: 'azure', source: 'model prefix' };
  if (a.id === 'codex' && codex) {
    if (/azure/i.test(`${codex.provider || ''} ${codex.baseUrl || ''}`)) return { provider: 'azure', source: codex.source };
    if (codex.provider) return { provider: codex.provider, source: codex.source };
  }
  if (a.openrouter === 'native' || a.openrouter === 'supported') return { provider: 'openrouter', source: a.openrouter };
  if (a.openrouter === 'vendor') return { provider: 'vendor', source: 'agent mode' };
  return { provider: a.openrouter || 'unknown', source: 'agent mode' };
}

// Build one capacity record per registered agent, with the same rules for all.
// Unknowns stay explicit: token headroom and reset time are not invented.
export function buildCapacity({
  agents = [], strategy = [], health = {}, openrouter = {}, projects = [],
  processLines = null, codex = undefined
} = {}) {
  const strat = new Map((strategy || []).map((s) => [s.id, s]));
  const ps = processLines ? processCounts(agents, processLines) : liveProcessCounts(agents);
  const wt = worktreeCounts(agents, projects);
  const codexCfg = codex === undefined ? readCodexProvider() : codex;
  const credits = openrouter && openrouter.credits && openrouter.credits.ok ? openrouter.credits : null;
  const out = {};
  for (const a of agents) {
    const s = strat.get(a.id) || {};
    const activeRuns = (ps[a.id] || 0) + (wt[a.id] || 0);
    const prov = providerFor(a, s, codexCfg);
    const reasons = [];
    let tokenHeadroom = 'unknown';
    let tokenSource = 'provider does not publish a local headroom';
    if (credits) {
      if (prov.provider === 'openrouter') {
        tokenSource = 'OpenRouter credits';
        if (Number.isFinite(credits.remaining)) tokenHeadroom = credits.remaining <= 0 ? 'exhausted' : credits.remaining < 2 ? 'low' : 'ok';
      }
    }
    const h = (health.agents || {})[a.id] || {};
    if ((h.reasons?.billing || 0) > 0) { tokenHeadroom = 'low'; tokenSource = 'recent billing failures'; reasons.push('billing failures'); }
    if ((h.reasons?.model || 0) > 0 && tokenHeadroom === 'unknown') { tokenSource = 'recent capacity failures'; reasons.push('recent capacity failures'); }
    out[a.id] = {
      agent: a.id,
      model: s.model || a.model?.value || null,
      status: activeRuns ? 'busy' : 'idle',
      activeRuns,
      provider: prov.provider,
      providerSource: prov.source,
      tokenHeadroom,
      tokenSource,
      resetAt: null,
      resetSource: 'not exposed by the agent CLI',
      credits: prov.provider === 'openrouter' && credits
        ? { remaining: credits.remaining ?? null, limit: credits.limit ?? null, usage: credits.usage ?? null, freeTier: !!credits.freeTier, at: credits.at || null }
        : null,
      reasons
    };
  }
  return out;
}
