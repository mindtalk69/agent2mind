import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { AsyncLocalStorage } from 'node:async_hooks';
import * as P from './paths.mjs';
import { billingProvider } from './provider-credit.mjs';

const exec = promisify(execFile);
const processSnapshot = new AsyncLocalStorage();
const DISPATCH_RUN = /^\s*(?:(?:\S*\/)?(?:bash|sh)\s+)?(?:\S*\/)?agent-dispatch\s+run\s+(\S+)(?:\s+(\S+))?/;

// Scope the async ps sample to this build, including nested buildCapabilities
// calls. Sync CLI callers still take their own fresh sample as before.
export async function withProcessSnapshotAsync(build, { run = async (bin, args, options) => (await exec(bin, args, options)).stdout } = {}) {
  let lines = null;
  try { lines = String(await run('ps', ['-eo', 'args='], { encoding: 'utf8', timeout: 3000 })).split('\n'); } catch {}
  return processSnapshot.run(lines, build);
}

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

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

const yamlScalar = (v) => {
  let value = String(v == null ? '' : v).trim();
  if (!value) return '';
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  }
  return value.replace(/\s+#.*$/, '').trim();
};

// Goose stores provider/model either as the current active_provider/providers
// shape or as the legacy flat GOOSE_PROVIDER/GOOSE_MODEL keys. Read both, and
// never invent a value when the config is missing.
export function parseGooseConfig(raw) {
  const out = { activeProvider: null, legacyProvider: null, legacyModel: null, providers: {} };
  let inProviders = false;
  let current = null;
  for (const line of String(raw || '').split('\n')) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const indent = (line.match(/^\s*/) || [''])[0].length;
    if (indent === 0) {
      inProviders = /^providers\s*:\s*$/.test(line);
      current = null;
      const active = line.match(/^active_provider\s*:\s*(.+)$/);
      if (active) out.activeProvider = yamlScalar(active[1]);
      const legacyProvider = line.match(/^GOOSE_PROVIDER\s*:\s*(.+)$/);
      if (legacyProvider) out.legacyProvider = yamlScalar(legacyProvider[1]);
      const legacyModel = line.match(/^GOOSE_MODEL\s*:\s*(.+)$/);
      if (legacyModel) out.legacyModel = yamlScalar(legacyModel[1]);
      continue;
    }
    if (!inProviders) continue;
    const provider = line.match(/^ {2}["']?([A-Za-z0-9_-]+)["']?\s*:\s*(.*)$/);
    if (provider) {
      current = provider[1];
      out.providers[current] = out.providers[current] || {};
      if (provider[2].trim()) out.providers[current].value = yamlScalar(provider[2]);
      continue;
    }
    if (!current) continue;
    const kv = line.match(/^ {4}["']?([A-Za-z0-9_-]+)["']?\s*:\s*(.*)$/);
    if (kv) out.providers[current][kv[1]] = yamlScalar(kv[2]);
  }
  const provider = out.activeProvider || out.legacyProvider || null;
  const model = (provider && out.providers[provider] && out.providers[provider].model) || out.legacyModel || null;
  return { provider, model, providers: out.providers };
}

export function readGooseProvider(file = path.join(P.HOME, '.config', 'goose', 'config.yaml')) {
  const parsed = parseGooseConfig(read(file));
  return { provider: parsed.provider, model: parsed.model, source: file };
}

function processCounts(agents, lines) {
  const counts = Object.fromEntries(agents.map((a) => [a.id, 0]));
  for (const line of lines || []) {
    // Resident app-server processes are up regardless of active turns.
    if (/(?:^|\s)app-server(?:\s|$)/.test(line)) continue;
    const [command] = line.trimStart().split(/\s+/, 1);
    const executable = path.basename(command);
    const dispatchedAgent = line.match(/^\s*(?:\S*\/)?(?:bash|sh)\s+-c\s+run_agent "\$@"\s+_\s+(\S+)/)?.[1]
      ?? line.match(DISPATCH_RUN)?.[1];
    for (const a of agents) {
      if (a.bin && (executable === a.bin || dispatchedAgent === a.id)) counts[a.id]++;
    }
  }
  return counts;
}

export function readProcessLines() {
  const snapshot = processSnapshot.getStore();
  if (snapshot !== undefined) return snapshot;
  try {
    const r = spawnSync('ps', ['-eo', 'args='], { encoding: 'utf8', timeout: 3000 });
    return r.error || r.status !== 0 ? null : r.stdout.split('\n');
  } catch { return null; }
}

export function dispatcherRunning(lines, agent, branch) {
  return !!branch && (lines || []).some((line) => {
    const match = line.match(DISPATCH_RUN);
    return match?.[1] === agent && match?.[2] === branch;
  });
}

function readWorktreeBranch(dir) {
  const gitdir = read(path.join(dir, '.git')).match(/^gitdir: ([^\0\r\n]+)\r?\n?$/)?.[1];
  if (!gitdir) return null;
  const head = read(path.resolve(dir, gitdir, 'HEAD'));
  return head.match(/^ref: refs\/heads\/([^\s\0]+)\r?\n?$/)?.[1] ?? null;
}

function worktreeCounts(agents, projects, lines) {
  const runs = new Map(agents.map((a) => [a.id, { activeRuns: 0, orphanedRuns: [] }]));
  const dispatcherDirs = new Set();
  for (const line of lines || []) {
    const match = line.match(DISPATCH_RUN);
    if (!match?.[2]) continue;
    const [, id, branch] = match;
    dispatcherDirs.add(`${id} ${branch.replaceAll('/', '-')}`);
  }
  for (const p of projects || []) {
    if (!p || !p.dir) continue;
    const projectDir = path.basename(p.dir);
    const base = path.join(path.dirname(p.dir), '.worktrees', projectDir);
    let branches = [];
    try { branches = fs.readdirSync(base); } catch { continue; }
    for (const worktree of branches) {
      const dir = path.join(base, worktree);
      const status = read(path.join(dir, '.agent-status'));
      if (!/(?:^|\s)state=running(?:\s|$)/.test(status)) continue;
      const id = status.match(/(?:^|\s)agent=(\S+)/)?.[1];
      const agentRuns = runs.get(id);
      if (!agentRuns) continue;
      if (lines === null) {
        agentRuns.activeRuns++;
        continue;
      }
      const branch = readWorktreeBranch(dir);
      const hasDispatcher = branch === null
        ? dispatcherDirs.has(`${id} ${worktree}`)
        : dispatcherRunning(lines, id, branch);
      if (hasDispatcher) {
        agentRuns.activeRuns++;
      } else {
        const started = status.match(/(?:^|\s)started=(\S+)/)?.[1] ?? null;
        agentRuns.orphanedRuns.push({ project: p.name ?? projectDir, worktree, started, branch });
      }
    }
  }
  return runs;
}

function providerFor(a, s, codex, goose) {
  const model = String(s?.model || a.model?.value || '');
  if (/^openrouter\//.test(model) || /\bopenrouter\//.test(model)) return { provider: 'openrouter', source: 'model prefix' };
  if (/azure|azure-openai/i.test(model)) return { provider: 'azure', source: 'model prefix' };
  if (a.id === 'goose' && goose && goose.provider) {
    const id = String(goose.provider);
    if (/azure/i.test(id)) return { provider: 'azure', source: goose.source };
    if (/openrouter/i.test(id)) return { provider: 'openrouter', source: goose.source };
    return { provider: id.replace(/_/g, '-'), source: goose.source };
  }
  if (a.id === 'codex' && codex) {
    if (/azure/i.test(`${codex.provider || ''} ${codex.baseUrl || ''}`)) return { provider: 'azure', source: codex.source };
    if (codex.provider) return { provider: codex.provider, source: codex.source };
  }
  if (a.openrouter === 'native' || a.openrouter === 'supported') return { provider: 'openrouter', source: a.openrouter };
  if (a.openrouter === 'vendor') return { provider: 'vendor', source: 'agent mode' };
  return { provider: a.openrouter || 'unknown', source: 'agent mode' };
}

const CODEX_RATE_CACHE = { at: 0, value: null };

function codexRateValue(r) {
  const bucket = (r.rateLimitsByLimitId && r.rateLimitsByLimitId.codex) || r.rateLimits || {};
  const primary = bucket.primary || null;
  const secondary = bucket.secondary || null;
  const used = Math.max(Number(primary?.usedPercent ?? 0), Number(secondary?.usedPercent ?? 0));
  const resetsAt = primary?.resetsAt ?? secondary?.resetsAt ?? null;
  const resetAt = resetsAt == null ? null : new Date(Number(resetsAt) < 1e12 ? Number(resetsAt) * 1000 : Number(resetsAt)).toISOString();
  const headroom = used >= 100 ? 'exhausted' : used >= 85 ? 'low' : 'ok';
  return {
    ok: true, at: new Date().toISOString(), usedPercent: used, tokenHeadroom: headroom,
    resetAt, planType: bucket.planType || null, primary, secondary,
    credits: bucket.credits || null, source: 'codex app-server account/rateLimits/read'
  };
}

export function readCodexRateLimits({ codexBin = 'codex', timeoutMs = 5000, spawnImpl = spawn } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnImpl(codexBin, ['app-server', '--listen', 'stdio://'], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: process.env
      });
    } catch (e) { resolve({ ok: false, error: String((e && e.message) || e) }); return; }
    let buffer = '';
    let err = '';
    let done = false;
    let timer;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { child.kill(); } catch {}
      resolve(value);
    };
    const handleLine = (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.id !== 2) return;
      if (msg.result) finish(codexRateValue(msg.result));
      else finish({ ok: false, error: msg.error?.message || 'codex app-server rate-limit read failed' });
    };
    timer = setTimeout(() => finish({ ok: false, error: 'codex app-server timed out' }), timeoutMs);
    child.stdout.on('data', (d) => {
      buffer += d;
      for (;;) {
        const i = buffer.indexOf('\n');
        if (i < 0) break;
        const line = buffer.slice(0, i).trim();
        buffer = buffer.slice(i + 1);
        if (line) handleLine(line);
      }
    });
    child.stderr.on('data', (d) => { err += d; });
    // A CLI can close stdin while the JSON-RPC handshake is still in flight.
    // Swallow the async EPIPE so a background capacity probe cannot take the
    // dashboard down; the existing timeout/close handlers resolve the result.
    child.stdin.on('error', () => {});
    child.on('error', (e) => finish({ ok: false, error: String((e && e.message) || e) }));
    child.on('close', () => {
      if (!done) finish({ ok: false, error: err.trim().split('\n').slice(-1)[0] || 'codex app-server exited without rate limits' });
    });
    const send = (o) => { try { child.stdin.write(JSON.stringify(o) + '\n'); } catch {} };
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'agent2mind', version: '1' } } });
    setTimeout(() => send({ jsonrpc: '2.0', method: 'initialized', params: {} }), 100);
    setTimeout(() => send({ jsonrpc: '2.0', id: 2, method: 'account/rateLimits/read', params: {} }), 200);
  });
}

export async function codexRateLimits(opts = {}) {
  if (CODEX_RATE_CACHE.value && Date.now() - CODEX_RATE_CACHE.at < 60e3) return CODEX_RATE_CACHE.value;
  const value = await readCodexRateLimits(opts);
  CODEX_RATE_CACHE.at = Date.now();
  CODEX_RATE_CACHE.value = value;
  return value;
}

export function readCapacityOverrides(file = P.dataFile('capacity.json')) {
  try {
    const j = JSON.parse(read(file) || '{}');
    return j && typeof j.agents === 'object' ? j.agents : {};
  } catch { return {}; }
}

function readGrokBilling(file = path.join(P.HOME, '.grok', 'auth.json')) {
  try {
    const j = JSON.parse(read(file) || '{}');
    const first = Object.values(j).find((v) => v && typeof v === 'object');
    const mode = first && first.auth_mode;
    return mode === 'oidc' ? { billing: 'plan', authMode: mode } : mode ? { billing: 'account', authMode: mode } : null;
  } catch { return null; }
}

export function creditFailureCapacity(capacity, at) {
  if (!Number.isFinite(Date.parse(at))) return capacity;
  return { ...capacity, tokenHeadroom: 'exhausted', tokenSource: `credits failure ${at}; cleared by the operator` };
}

// Build one capacity record per registered agent, with the same rules for all.
// Unknowns stay explicit: token headroom and reset time are not invented.
export function buildCapacity({
  agents = [], strategy = [], health = {}, openrouter = {}, projects = [],
  processLines = readProcessLines(), codex = undefined, codexRate = undefined, overrides = null, goose = undefined,
  providerCredits = null
} = {}) {
  const strat = new Map((strategy || []).map((s) => [s.id, s]));
  const ps = processCounts(agents, processLines);
  const wt = worktreeCounts(agents, projects, processLines);
  const codexCfg = codex === undefined ? readCodexProvider() : codex;
  const gooseCfg = goose === undefined ? readGooseProvider() : goose;
  const credits = openrouter && openrouter.credits && openrouter.credits.ok ? openrouter.credits : null;
  const cov = overrides === null ? readCapacityOverrides() : overrides;
  const grokBilling = readGrokBilling();
  const effectiveCodexRate = codexRate === null ? null : (codexRate || CODEX_RATE_CACHE.value);
  const out = {};
  for (const a of agents) {
    const s = strat.get(a.id) || {};
    const { activeRuns: worktreeRuns, orphanedRuns } = wt.get(a.id);
    const activeRuns = (ps[a.id] || 0) + worktreeRuns;
    const prov = providerFor(a, s, codexCfg, gooseCfg);
    const reasons = [];
    for (const { branch, worktree } of orphanedRuns) {
      reasons.push(branch === null
        ? `orphaned run in ${worktree}: dispatcher not running (branch unknown; see agent-dispatch list)`
        : `orphaned run: dispatcher not running (agent-dispatch clean ${branch})`);
    }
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
    let resetAt = null;
    let resetSource = 'not exposed by the agent CLI';
    let planType = null;
    let codexPlan = null;
    if (a.id === 'codex' && effectiveCodexRate && effectiveCodexRate.ok) {
      tokenHeadroom = effectiveCodexRate.tokenHeadroom || 'unknown';
      tokenSource = effectiveCodexRate.source || 'codex app-server';
      resetAt = effectiveCodexRate.resetAt || null;
      resetSource = effectiveCodexRate.source || 'codex app-server';
      planType = effectiveCodexRate.planType || null;
      codexPlan = effectiveCodexRate;
      reasons.push(`codex ${effectiveCodexRate.usedPercent}% used`);
    }
    const creditProvider = billingProvider({ id: a.id, capacity: { provider: prov.provider } });
    const entry = creditProvider && providerCredits?.providers?.[creditProvider];
    const credit = entry ? { provider: creditProvider, status: entry.status, at: entry.at } : null;
    if (credit?.status === 'empty') {
      tokenHeadroom = 'exhausted';
      tokenSource = `${credit.provider} balance ${credit.at}`;
      reasons.push(`${credit.provider} account empty`);
    } else if ((credit?.status === 'low' && tokenHeadroom !== 'exhausted')
      || (credit?.status === 'ok' && tokenHeadroom === 'unknown')) {
      tokenHeadroom = credit.status;
      tokenSource = `${credit.provider} balance ${credit.at}`;
    }
    const o = (cov && cov[a.id]) || {};
    if (o.provider) { prov.provider = String(o.provider); prov.source = 'data/capacity.json'; }
    if (o.tokenHeadroom) { tokenHeadroom = String(o.tokenHeadroom); tokenSource = 'data/capacity.json'; }
    else if (Number.isFinite(o.usedPercent)) { tokenHeadroom = o.usedPercent >= 100 ? 'exhausted' : o.usedPercent >= 85 ? 'low' : 'ok'; tokenSource = 'data/capacity.json'; }
    if (o.resetAt) { resetAt = String(o.resetAt); resetSource = 'data/capacity.json'; }
    if (o.planType) planType = String(o.planType);
    const billing = o.billing || (prov.provider === 'openrouter' ? 'credits' : planType ? 'plan' : a.id === 'grok' && grokBilling ? grokBilling.billing : 'account');
    out[a.id] = {
      agent: a.id,
      model: s.model || a.model?.value || null,
      liveModel: a.model?.value || null,
      status: activeRuns ? 'busy' : 'idle',
      activeRuns,
      ...(orphanedRuns.length ? { orphanedRuns } : {}),
      provider: prov.provider,
      providerSource: prov.source,
      tokenHeadroom,
      tokenSource,
      resetAt,
      resetSource,
      planType,
      billing,
      codexPlan,
      credit,
      credits: prov.provider === 'openrouter' && credits
        ? { remaining: credits.remaining ?? null, limit: credits.limit ?? null, usage: credits.usage ?? null, freeTier: !!credits.freeTier, at: credits.at || null }
        : null,
      reasons
    };
  }
  return out;
}

// Reading freshness never records a verification.
export function laneFreshness(lane = {}, { liveModel = null, freshnessDays = 14, now = Date.now() } = {}) {
  const days = typeof freshnessDays === 'number' && Number.isFinite(freshnessDays) && freshnessDays >= 0 ? freshnessDays : 14;
  const reasons = [];
  const codes = [];
  if (!liveModel) { reasons.push('live model is unknown'); codes.push('live-unknown'); }
  else if (lane.model !== liveModel) {
    reasons.push(`configured model ${lane.model || '(missing)'} differs from live model ${liveModel}`);
    codes.push('pin-live-drift');
  }
  const checkedAt = new Date(now).getTime();
  const verified = Date.parse(lane.verifiedAt);
  if (!lane.verifiedAt) { reasons.push('verifiedAt is missing'); codes.push('verification-missing'); }
  else if (!Number.isFinite(verified) || verified > checkedAt) { reasons.push('verifiedAt is invalid or in the future'); codes.push('verification-invalid'); }
  else if (checkedAt - verified > days * 86400000) { reasons.push(`verification is older than ${days} days`); codes.push('verification-old'); }
  return { model: lane.model || null, verifiedAt: lane.verifiedAt || null, liveModel, freshnessDays: days, stale: reasons.length > 0, reasons, codes };
}

export function laneModelAvailability({ lane = null, model, modelRow = null, freshnessDays = 14, now = Date.now() } = {}) {
  if (modelRow?.available === true) {
    return { available: true, source: 'advertised', reason: modelRow.reason || 'advertised by the agent' };
  }
  if (modelRow?.available === false) {
    const reason = modelRow.reason || 'not advertised by this agent';
    const source = /\bnot[ -](?:ready|dispatchable)\b/i.test(reason) ? 'not-ready' : 'not-advertised';
    return { available: false, source, reason };
  }
  if (lane && model && lane.model === model) {
    const { codes } = laneFreshness(lane, { liveModel: model, freshnessDays, now });
    if (!codes.some((code) => code.startsWith('verification-'))) {
      return { available: true, source: 'lane-verified', reason: 'the lane has a fresh verification for this model' };
    }
  }
  return { available: null, source: 'unknown', reason: 'no model list or fresh lane verification for this model' };
}
