import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as P from './paths.mjs';
import { scanProjectInventory } from './scan.mjs';
import { readFleet } from './lane.mjs';
import { createRegistryStore } from './capability-registry.mjs';
import { auditFleet, auditMarkdown, auditSummaryLine, dispatchRuns } from './fleet-audit.mjs';
import { AGENT_BILLING, billingProvider, readProviderCredits, refreshProviderCredits } from './provider-credit.mjs';
import { appendCoordinationInbox, normalizeCoordinationEvent, recordCoordination } from './coordination.mjs';
import { normalizeRoles, rolesFile } from './role-config.mjs';
import { createAssessmentStore } from './assessment.mjs';

export const AUDIT_INTERVAL_MS = 7 * 24 * 3600e3;
export const CREDIT_INTERVAL_MS = 6 * 3600e3;
const LOCK_STALE_MS = 30 * 60e3;

function capabilitiesSnapshot({ readCapabilities = () => JSON.parse(fs.readFileSync(P.dataFile('capabilities.json'), 'utf8')) }) {
  try {
    const snapshot = readCapabilities();
    if (Array.isArray(snapshot?.agents)) return snapshot;
  } catch { /* a missing snapshot leaves live evidence unknown */ }
  return { agents: [], generatedAt: null };
}

function readAssessmentMarks(readDryAgents = () => createAssessmentStore().dryAgents()) {
  try { return readDryAgents(); }
  catch { return undefined; }
}

export async function runFleetAudit({ projectRoot, scan, since, refreshCredits = false, deps = {} }) {
  const {
    readFleet: loadFleet = readFleet,
    registrySnapshot = () => createRegistryStore().current(),
    dispatchRuns: loadRuns = dispatchRuns,
    refreshProviderCredits: refresh = refreshProviderCredits,
    readProviderCredits: readCredits = readProviderCredits,
    readDryAgents,
    now
  } = deps;
  try {
    const found = loadFleet(projectRoot);
    if (found.error) return { ok: false, report: null, error: found.error };
    const project = found.fleet.project || path.basename(projectRoot);
    const root = P.PROJECT_ROOTS.map((dir) => path.resolve(dir))
      .find((dir) => projectRoot === dir || projectRoot.startsWith(dir + path.sep));
    const worktreeRoot = path.join(root || path.dirname(projectRoot), '.worktrees', project);
    let snapshot = null;
    try { snapshot = registrySnapshot(); } catch { /* registry evidence is unavailable */ }
    const caps = capabilitiesSnapshot(deps);
    const stamp = now?.();
    const runs = [];
    const agents = new Set(found.fleet.lanes.map((lane) => lane?.agent).filter(Boolean));
    for (const agent of agents) {
      runs.push(...await loadRuns({ agent, home: scan?.home ?? P.HOME, worktreeRoot, since, now: stamp }));
    }
    // The fleet pin update and dispatcher's env file both affect flags.
    const flagTimes = [];
    const fleetUpdated = Date.parse(found.fleet.updated);
    if (Number.isFinite(fleetUpdated)) flagTimes.push(fleetUpdated);
    try { flagTimes.push(fs.statSync(P.ENV_FILE).mtimeMs); } catch { /* a missing env file contributes nothing */ }
    const flagsChangedAt = flagTimes.length ? Math.max(...flagTimes) : null;
    let credits;
    try {
      credits = refreshCredits ? await refresh({ now: stamp }) : readCredits(undefined, { now: stamp });
    } catch {
      return { ok: false, report: null, error: 'provider credit check failed' };
    }
    const dryAgents = readAssessmentMarks(readDryAgents);
    let roles;
    // loadRoles() supplies defaults even when the file cannot be read.
    try { roles = normalizeRoles(JSON.parse(fs.readFileSync(rolesFile(), 'utf8'))); }
    catch { /* audit role evidence is unavailable */ }
    const report = auditFleet({
      fleet: found.fleet, agents: caps.agents, agentsGeneratedAt: caps.generatedAt, snapshot, runs, roles,
      project, freshnessDays: found.fleet.policy?.freshnessDays, flagsChangedAt, credits, dryAgents, now: stamp
    });
    return { ok: true, report, error: null };
  } catch (error) {
    return { ok: false, report: null, error: error.message || String(error) };
  }
}

function readState(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; }
  catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return {};
    throw error;
  }
}

function writePrivate(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600, flag: 'wx' });
  try { fs.renameSync(tmp, file); }
  finally { fs.rmSync(tmp, { force: true }); }
}

function removeLock(lock, owner) {
  const current = fs.statSync(lock, { throwIfNoEntry: false });
  if (current?.dev !== owner.dev || current.ino !== owner.ino) return;
  try { fs.unlinkSync(lock); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function openScheduleLock(lock, stamp) {
  try { return fs.openSync(lock, 'wx', 0o600); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }

  const existing = fs.statSync(lock, { throwIfNoEntry: false });
  if (existing) {
    let timestamp;
    try {
      const { at } = JSON.parse(fs.readFileSync(lock, 'utf8'));
      timestamp = typeof at === 'number' ? at : Date.parse(at);
    } catch { /* an incomplete or unreadable lock falls back to mtime */ }
    const lockedAt = Number.isFinite(timestamp) ? timestamp : existing.mtimeMs;
    if (stamp - lockedAt <= LOCK_STALE_MS) return null;
    removeLock(lock, existing);
  }

  try { return fs.openSync(lock, 'wx', 0o600); }
  catch (error) {
    if (error.code === 'EEXIST') return null;
    throw error;
  }
}

function due(last, now, interval) {
  const previous = Date.parse(last);
  return !Number.isFinite(previous) || now - previous > interval;
}

const PROVIDER_NAMES = new Map([['deepseek', 'DeepSeek'], ['openrouter', 'OpenRouter']]);

function creditNotice(provider, status, previous, agents) {
  if (status === previous) return null;
  const name = PROVIDER_NAMES.get(provider) ?? provider;
  const lanes = [...agents.values()].filter((agent) => billingProvider(agent) === provider)
    .map((agent) => agent.id).sort().join(', ') || 'none identified';
  if (status === 'empty') return { severity: 'high', detail: `${name} account is empty - needs a top-up. Paused lanes: ${lanes}` };
  if (status === 'low') return { severity: 'medium', detail: `${name} account is running low - top up soon. Lanes: ${lanes}` };
  if (status === 'ok' && (previous === 'empty' || previous === 'low')) {
    return { severity: 'info', detail: `${name} account topped up - lanes back: ${lanes}` };
  }
  return null;
}

export async function scheduleTick({ now = Date.now(), deps = {} } = {}) {
  const { stateFile = P.dataFile('fleet-audit-state.json') } = deps;
  const date = new Date(now);
  const stamp = date.getTime();
  const at = date.toISOString();
  const lock = `${stateFile}.lock`;
  fs.mkdirSync(path.dirname(lock), { recursive: true, mode: 0o700 });
  const fd = openScheduleLock(lock, stamp);
  if (fd === null) return { credits: null, audits: [], posted: [], skipped: 'locked' };

  try {
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at }));
    return await runScheduledTick({ stateFile, date, stamp, at, deps });
  } finally {
    try { removeLock(lock, fs.fstatSync(fd)); }
    finally { fs.closeSync(fd); }
  }
}

async function runScheduledTick({ stateFile, date, stamp, at, deps }) {
  const {
    reportDir = P.dataFile('fleet-audit'),
    scanAll = async () => ({ home: P.HOME, projects: await scanProjectInventory() }),
    refreshProviderCredits: refresh = refreshProviderCredits,
    inboxFile,
    coordinationOptions
  } = deps;
  const state = { lastAuditAt: null, lastCreditsAt: null, lastStatus: {}, ...readState(stateFile) };
  const posted = [];
  const audits = [];
  let credits = null;
  const saveState = () => writePrivate(stateFile, JSON.stringify(state, null, 2) + '\n');
  const post = ({ status, project, severity, detail, summary }) => {
    const input = {
      at, type: 'supervision.report', actor: 'hermes', to: 'claude', status, project, severity, detail, data: { summary }
    };
    // Let the recorder assign a fresh correlation ID. Passing a normalized
    // event makes it replay the logs to look for an existing handoff.
    let event;
    try { ({ event } = recordCoordination(input, coordinationOptions)); } catch { /* the inbox is written independently */ }
    event ||= normalizeCoordinationEvent(input, { now: date }).event;
    if (appendCoordinationInbox(event, { file: inboxFile })) {
      posted.push(event);
      return true;
    }
    return false;
  };

  if (due(state.lastCreditsAt, stamp, CREDIT_INTERVAL_MS)) {
    try { credits = await refresh({ now: stamp }); }
    catch { credits = { ok: false, error: 'provider credit refresh failed' }; }
    if (credits?.providers) {
      const agents = new Map(Object.keys(AGENT_BILLING).map((id) => [id, { id }]));
      for (const agent of capabilitiesSnapshot(deps).agents) {
        if (agent?.id) agents.set(agent.id, agent);
      }
      const lastStatus = new Map(Object.entries(state.lastStatus || {}));
      for (const [provider, entry] of Object.entries(credits.providers)) {
        const status = entry?.status;
        // Preserve the last known balance state through a temporary provider failure.
        if (status !== 'ok' && status !== 'empty' && status !== 'low') continue;
        const notice = creditNotice(provider, status, lastStatus.get(provider), agents);
        if (!notice || post({ ...notice, status: 'provider-credit', project: 'fleet', summary: notice.detail })) {
          lastStatus.set(provider, status);
        }
      }
      state.lastStatus = Object.fromEntries(lastStatus);
      state.lastCreditsAt = at;
      saveState();
    }
  }

  if (due(state.lastAuditAt, stamp, AUDIT_INTERVAL_MS)) {
    let scan;
    try { scan = await scanAll(); }
    catch (error) {
      audits.push({ ok: false, error: error.message || String(error) });
      return { credits, audits, posted };
    }
    const projects = scan.projects.filter((project) => project.fleet?.lanes?.length);
    const marks = projects.length ? readAssessmentMarks(deps.readDryAgents) : undefined;
    const auditDeps = { ...deps, readDryAgents: () => marks, now: () => stamp };
    for (const project of projects) {
      try {
        const result = await runFleetAudit({ projectRoot: project.dir, scan, deps: auditDeps });
        if (!result.ok) {
          audits.push({ project: project.name, ok: false, error: result.error });
          continue;
        }
        const { report } = result;
        const file = path.join(reportDir, `${project.name}-${at.slice(0, 10)}.md`);
        writePrivate(file, auditMarkdown(report));
        const severity = report.summary.notRoutable ? 'high' : report.summary.stale ? 'medium' : 'info';
        post({ status: 'fleet-audit', project: project.name, severity, detail: `${auditSummaryLine(report.summary)} · ${file}`, summary: report.summary });
        audits.push({ project: project.name, ok: true, report, file });
      } catch (error) {
        audits.push({ project: project.name, ok: false, error: error.message || String(error) });
      }
    }
    state.lastAuditAt = at;
    saveState();
  }
  return { credits, audits, posted };
}

export function startAuditSchedule({ checkEveryMs = 3600e3, onReport } = {}) {
  let stopped = false;
  let running = false;
  let last = null;
  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      last = await scheduleTick();
      if (last.posted.length) onReport?.(last);
    } catch (error) {
      last = { ok: false, error: error.message || String(error) };
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, checkEveryMs);
  timer.unref?.();
  const warmup = setTimeout(tick, 2500);
  warmup.unref?.();
  return {
    stop() { stopped = true; clearInterval(timer); clearTimeout(warmup); },
    status() { return { running: !stopped, intervalMs: checkEveryMs, last }; }
  };
}
