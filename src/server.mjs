import { Worker } from 'node:worker_threads';
import http from 'node:http';
import os from 'node:os';
import { buildGeoSnapshot, refreshGeoCache } from './geo.mjs';
import { readFleetObservations } from './fleetgeo.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, HOME, STATE_DIR, PROFILE, BASHRC, ENV_FILE, DISPATCH as P_DISPATCH } from './paths.mjs';
import { scanAllAsync, probeBin } from './scan.mjs';
import { readProjectIcon } from './project-icon.mjs';
import { AGENTS, addAgent, byId, recordHeadlessTest, removeAgent } from './agents.mjs';
import { discoverAgents } from './discovery.mjs';
import { fleetHealth, parseRoutingLog, gateStats } from './health.mjs';
import * as S from './strategy.mjs';
import * as OR from './openrouter.mjs';
import { scaffold, scaffoldStacks, bootstrapPlan, bootstrapApply } from './scaffold.mjs';
import { inspectTooling, toolingApply } from './tooling.mjs';
import { TOOL_CATALOG, listState } from './tool-catalog.mjs';
import { backupFile } from './backup.mjs';
import { planMcpRegistration, applyMcpRegistration } from './mcp-register.mjs';
import { thirdPartyPayload } from './third-party.mjs';
import { projectActivityAsync } from './activity.mjs';
import { listRuns, readRunLog, runtimeContext, worktreeBase } from './runs.mjs';
import { orcaSnapshot, orcaWorkerRead } from './orca-monitor.mjs';
import { readProcesses, createSessionTracker, dirHasProcess } from './agent-sessions.mjs';
import {
  createCoordinationWithClaudeMemo, createLiveFeed, liveCoordinationView, normalizeDispatchSnapshot, normalizeSessionTask, normalizeOrcaSnapshot, agentAvailabilityFromScan, serializeLiveMessage
} from './live-state.mjs';
import { projectFacts, planProject, normalizePlan } from './planner.mjs';
import { deployToOrca } from './orca-deploy.mjs';
import { planOrcaSync, applyOrcaSync } from './orca-sync.mjs';
import { buildCapabilities, writeCapabilitiesSnapshot } from './capabilities.mjs';
import { createRegistryStore, createRegistryScheduler, catalogChecks, adviseWorkers, validateAssignment, jevEvidence } from './capability-registry.mjs';
import { checkDecision } from './jev.mjs';
import { profileJevOptions } from './assessor.mjs';
import { codexRateLimits, withProcessSnapshotAsync } from './capacity.mjs';
import { validatePlan } from './routing.mjs';
import * as AA from './keys.mjs';
import * as PR from './provider-registry.mjs';
import * as PV from './provider-vault.mjs';
import * as PA from './provider-apply.mjs';
import * as SVC from './service.mjs';
import * as PD from './provider-discovery.mjs';
import { providerEnvKey } from './provider-kinds.mjs';
import * as RC from './role-config.mjs';
import * as RA from './role-apply.mjs';
import { createRoleApplyQueue, createRoleTestStore, gateRoleApply, roleApplyResponse } from './role-gate.mjs';
import * as RV from './role-validate.mjs';
import { roleCapabilities } from './role-capabilities.mjs';
import { DEFAULT_PROFILE, orchestratorProfiles } from './orchestrator-owner.mjs';
import { DECISION_PROVIDERS, decisionProfiles, resolveDecisionProfile, validateDecisionProfile } from './decision-profile.mjs';
import { REVIEWER_MODES, resolveReviewerProfile, validateReviewerProfile } from './reviewer-profile.mjs';
import * as RR from './role-runtime.mjs';
import * as ST from './strategy-store.mjs';
import { assignProjectAgents } from './projects.mjs';
import { scanProject, lintDocs } from './context.mjs';
import { verifyAgent } from './verify.mjs';
import { ADAPTERS, canBind } from './provider-adapters.mjs';
import { researchProviderSupport, researchCandidate } from './research.mjs';
import { readAssignmentRecords } from './delegation.mjs';
import { readCoordination, readCoordinationByProject, deriveCoordination, readCoordinationInbox, coordinationSignature, coordinationInboxPath } from './coordination.mjs';
import { collectNotices, dismissNotices, readDismissed, runFailures } from './notices.mjs';
import { runFleetAudit, startAuditSchedule } from './audit-schedule.mjs';
import { projectAuditEntry, createProjectsAuditCache } from './projects-audit.mjs';
import { createPlanStore, planSummary } from './plan.mjs';
import { createAdminActions } from './admin-actions.mjs';
import { createBuildInfo, buildLabel } from './build-info.mjs';
import { createClaudeMonitor } from './claude-hooks.mjs';
import { applySecurityHeaders, withFramePolicy } from './security-headers.mjs';

const PORT = Number(process.env.PORT || 7317);
const HOST = process.env.HOST || '127.0.0.1';
const TOKEN = process.env.A2M_TOKEN || '';
const ALLOWED_HOSTS = new Set((process.env.A2M_ALLOWED_HOSTS || '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean));
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);
const isLoopbackPeer = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '');
const cookie = (req) => ((req.headers.cookie || '').match(/(?:^|;\s*)a2m=([^;]+)/) || [])[1];
function authorized(req, url) {
  if (!TOKEN) return isLoopbackPeer(req);
  const h = req.headers.authorization || '';
  const q = url.searchParams.get('token');
  return h === 'Bearer ' + TOKEN || q === TOKEN || cookie(req) === TOKEN;
}
function crossSite(req, url) {
  const { origin } = req.headers;
  if (origin !== undefined) {
    const ownOrigin = req.headers['x-forwarded-proto'] === 'https' ? `https://${url.host}` : url.origin;
    return origin !== ownOrigin;
  }
  const site = req.headers['sec-fetch-site'];
  return site === 'cross-site' || site === 'same-site';
}
function ensureProvider(id, candidate) {
  let provider = PR.providerById(id);
  if (provider) return provider;
  if (candidate && candidate.id === id) {
    // Auto-registration mutates the provider registry, so drop the shared
    // scan cache exactly as the other provider write paths do.
    try { provider = PR.addProvider(candidate); cache = { at: 0, value: null }; } catch {}
    return provider || PR.providerById(id);
  }
  return null;
}

const LOGIN = (msg) => '<!doctype html><meta name=viewport content="width=device-width,initial-scale=1">'
  + '<body style="background:#07090d;color:#e8eef7;font:14px system-ui;display:grid;place-items:center;height:100vh;margin:0">'
  + '<form style="background:#0f141d;border:1px solid #1d2532;border-radius:14px;padding:24px;min-width:300px">'
  + '<h2 style="margin:0 0 6px;font-size:16px">agent2mind</h2>'
  + '<p style="color:#8394ab;margin:0 0 14px;font-size:12px">' + (msg || 'token required') + '</p>'
  + '<input name=token autofocus placeholder="access token" style="width:100%;padding:9px;border-radius:8px;border:1px solid #223049;background:#0a0f16;color:#dbe6f7">'
  + '<button style="margin-top:10px;width:100%;padding:9px;border-radius:8px;border:1px solid #2a3550;background:#16203a;color:#dfe9fb;font-weight:600">open</button>'
  + '</form></body>';

if (TOKEN && LOOPBACK_HOSTS.has(HOST)) console.log('  note      A2M_TOKEN is set; the token is required from every peer, including loopback');
if (!TOKEN && !LOOPBACK_HOSTS.has(HOST)) {
  console.error('refusing to bind ' + HOST + ' without A2M_TOKEN: this dashboard can rewrite agent configs.');
  console.error('set A2M_TOKEN=<long random string>, or keep HOST=127.0.0.1 and use an SSH tunnel.');
  process.exit(2);
}
const PUBLIC = path.join(ROOT, 'public');
const STATE_TTL_MS = Number(process.env.A2M_STATE_TTL_MS) || 15000;
const BACKGROUND_STATE_TTL_MS = Number(process.env.A2M_BACKGROUND_STATE_TTL_MS) || 60000;
let cache = { at: 0, value: null };
const roleTests = createRoleTestStore();
const roleApplyQueue = createRoleApplyQueue();
// Lane-health audit snapshot for the Projects tab; runFleetAudit reads the
// provider-credit cache, so serving this never triggers a credit refresh.
// Concurrent requests share one computation; a refresh during a running
// computation queues at most one more run after it (see projects-audit.mjs).
const projectsAuditCache = createProjectsAuditCache({
  async compute() {
    const scan = await scanAllAsync();
    const projects = {};
    for (const project of scan.projects) {
      if (!project.fleet || !Array.isArray(project.fleet.lanes) || !project.fleet.lanes.length) continue;
      try {
        projects[project.name] = projectAuditEntry(await runFleetAudit({ projectRoot: project.dir, scan }));
      } catch (e) {
        projects[project.name] = { error: String((e && e.message) || e) };
      }
    }
    return { ok: true, at: new Date().toISOString(), projects };
  }
});
// Populate the Codex plan snapshot in the background; the dashboard never
// blocks on the app-server handshake. buildCapacity reads the cache.
codexRateLimits().catch(() => {});
setInterval(() => codexRateLimits().catch(() => {}), 5 * 60e3).unref();

const toolsFile = path.join(STATE_DIR, 'tools.json');
function readTools() {
  try { return JSON.parse(fs.readFileSync(toolsFile, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return { projects: {} }; throw error; }
}
function toolsPayload(project, agent, config) {
  const settings = Object.hasOwn(config.projects || {}, project.name) ? config.projects[project.name] : {};
  const overrides = settings.agentOverrides?.[agent] || {};
  const evidence = inspectTooling(project.dir);
  const installEvidence = {
    rtk: { installed: evidence.rtk, projectFile: evidence.rtk, codexHook: evidence.codexHook },
    jcodemunch: { installed: evidence.agentsPolicy || evidence.claudePolicy, agentsPolicy: evidence.agentsPolicy, claudePolicy: evidence.claudePolicy },
    tokeneconomizer: { installed: evidence.te, ready: evidence.teReady, agents: evidence.teAgents },
    skills: { installed: null }
  };
  return { project: project.name, agent, tools: listState({ projectDefaults: settings.projectDefaults, agentOverrides: overrides })
    .map((tool) => ({ ...tool, override: overrides[tool.id] ?? null, installEvidence: installEvidence[tool.id] })) };
}

function allRows(scan) {
  const rows = [];
  for (const p of scan.projects) {
    try { rows.push(...parseRoutingLog(fs.readFileSync(path.join(p.dir, 'tasks', 'ROUTING-LOG.md'), 'utf8'))); } catch {}
  }
  return rows;
}

let refreshInFlight = null;
function refreshState({ updateClaudeMd = false } = {}) {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        if (process.env.A2M_SCAN_TRACE) {
          try { fs.appendFileSync(process.env.A2M_SCAN_TRACE, new Date().toISOString() + '\n'); } catch {} // best-effort: a trace failure must not fail the refresh
        }
        return await buildState(await scanAllAsync(), { updateClaudeMd });
      } finally { refreshInFlight = null; }
    })();
    // Cached readers do not await this promise; keep the last good snapshot
    // on failure, and let a later request retry.
    refreshInFlight.catch((e) => console.error('state refresh failed:', String(e?.message || e)));
  }
  return refreshInFlight;
}
async function state({ refresh = false, updateClaudeMd = false, maxAgeMs = STATE_TTL_MS } = {}) {
  codexRateLimits().catch(() => {});
  if (refresh || updateClaudeMd || !cache.value || Date.now() - cache.at >= maxAgeMs) {
    const pending = refreshState({ updateClaudeMd });
    return refresh || updateClaudeMd ? pending : cache.value || pending;
  }
  return cache.value;
}

// Rebuild the shared scan cache from one already-taken scan. Provider write
// paths use this after invalidating so the response and the cache share a
// single fresh scan instead of warming the cache and rescanning.
// spendFromSessions parses up to 250 session files synchronously. It runs in a
// worker so a large history cannot stall the dashboard event loop; the shape it
// returns is unchanged, so the state snapshot is identical.
const HEALTH_URL = new URL('./health.mjs', import.meta.url).href;
// A worker that never posts (or exits before posting) must not keep the state
// refresh pending forever: refreshInFlight would never clear and every later
// state() would wait on it. Tests inject a short timeout with
// A2M_SPEND_TIMEOUT_MS.
const SPEND_WORKER_TIMEOUT_MS = Number(process.env.A2M_SPEND_TIMEOUT_MS) || 30e3;
function spendFromSessionsAsync({ timeoutMs = SPEND_WORKER_TIMEOUT_MS } = {}) {
  const code = `const { parentPort } = require('node:worker_threads');
import(${JSON.stringify(HEALTH_URL)}).then((m) => parentPort.postMessage(m.spendFromSessions()))
  .catch((error) => { throw error; });`;
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const worker = new Worker(code, { eval: true });
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate().catch(() => {});
      fn(value);
    };
    timer = setTimeout(() => finish(reject, new Error('spendFromSessions worker timed out after ' + timeoutMs + 'ms')), timeoutMs);
    timer.unref?.();
    worker.once('message', (value) => finish(resolve, value));
    worker.once('error', (error) => finish(reject, error));
    // Any exit before a result is a failure, including exit code 0: the worker
    // only exits after posting its message on the success path.
    worker.once('exit', (exitCode) => finish(reject, new Error('spendFromSessions worker exited before returning a result (code ' + exitCode + ')')));
  });
}

// A live CLI can take up to two minutes. Keep its synchronous runner off the HTTP event loop.
function verifyAgentLive(agent, strategy) {
  const moduleUrl = new URL('./verify.mjs', import.meta.url).href;
  return new Promise((resolve, reject) => {
    const worker = new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      import(${JSON.stringify(moduleUrl)}).then(({ verifyAgent }) => {
        const { agent, strategy } = workerData;
        parentPort.postMessage(verifyAgent(agent, { strategy, live: true }));
      }).catch((error) => { throw error; });
    `, { eval: true, workerData: { agent, strategy } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => reject(new Error(`live verification exited before returning a result (code ${code})`)));
  });
}

async function buildState(scan, { updateClaudeMd = false } = {}) {
  const targetCache = cache;
  const spendPending = spendFromSessionsAsync();
  // Mark handled in case the build throws before it awaits; the await below
  // still sees any rejection and fails the refresh, as the sync call did.
  spendPending.catch(() => {});
  return withProcessSnapshotAsync(async () => {
    for (const p of scan.projects) {
      try { p.tooling = inspectTooling(p.dir); } catch { p.tooling = null; }
    }
    const rows = allRows(scan);
    const health = fleetHealth(rows);
    const strategy = S.loadStrategy(scan);
    const spend = await spendPending;
    const gate = gateStats();
    const plan = S.buildPlan(strategy, scan, { updateClaudeMd });
    const ks = OR.keySource();
    const value = {
      scan, health, strategy, spend, gate, plan: S.redactPlan(plan),
      openrouter: {
        key: OR.keyInfo(),
        models: OR.modelsCache(),
        credits: OR.creditsCache()
      },
      keys: {
        aa: AA.aaKeyInfo()
      },
      providers: PR.providerState(strategy, scan),
      // Latest assignment/exception records for the Orchestrator banner. The log
      // is per-account; an empty or unreadable log simply shows no banner.
      assignments: readAssignmentRecords().slice(-20),
      summary: {
        ready: scan.agents.filter((a) => a.ready).length,
        agents: scan.agents.length,
        dispatches: rows.length,
        projects: scan.projects.length,
        applied: Object.values(strategy.projects).filter((p) => p.apply).length,
        drift: scan.agents.filter((a) => {
          const want = strategy.agents.find((x) => x.id === a.id)?.model;
          return want && a.model.value && want !== a.model.value;
        }).map((a) => a.id)
      }
    };
    try {
      value.capabilities = buildCapabilities({ scan, strategy, health, observed: spend, openrouter: value.openrouter });
      writeCapabilitiesSnapshot(value.capabilities);
    } catch (e) {
      console.error('capabilities snapshot failed:', String((e && e.message) || e));
    }
    if (cache === targetCache) cache = { at: Date.now(), value };
    return value;
  });
}

// Capability registry: advisory profiles with provenance. Off with A2M_CAPABILITY_REGISTRY=off.
const REGISTRY_STORE = createRegistryStore();
const REGISTRY = process.env.A2M_CAPABILITY_REGISTRY === 'off' ? null : createRegistryScheduler({
  store: REGISTRY_STORE,
  refreshMs: (Number(process.env.A2M_CAPABILITY_REFRESH_HOURS) || 24) * 3600e3,
  log: (m) => console.log('  ' + m)
});

// A lane added, removed or switched to another model starts a registry pass.
function registryTick(caps) {
  if (REGISTRY && caps) { const p = REGISTRY.tick(caps); if (p) p.catch(() => {}); }
  return caps;
}

async function safeRefreshCapabilities({ fresh = false } = {}) {
  try {
    if (!fresh && cache.value && Date.now() - cache.at < BACKGROUND_STATE_TTL_MS) return cache.value.capabilities || null;
    return (await refreshState()).capabilities || null;
  }
  catch (e) { console.error('capabilities refresh failed:', String((e && e.message) || e)); return null; }
}

const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
const body = (req) => new Promise((resolve) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 2e6) req.destroy(); }); req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { resolve({}); } }); });

function validateProfiles(roles, scan) {
  const agents = [...(scan.agents || [])];
  // Claude's installed CLI is reported with the coordinators, outside the worker roster.
  const claude = scan.coordinators?.find((c) => c.id === 'claude');
  if (claude) agents.push({ id: claude.id, ready: claude.found });
  return RV.validateOrchestratorProfiles(roles, PR.loadProviders().providers, { agents });
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };

// The inbox file is small but hot: cache the read behind a stat signature so
// repeated polls within the TTL skip parsing. Only the inbox events are
// cached, never the derived notices — options.now / options.dismissed change
// the result, so collectNotices always runs fresh.
const LIVE_TTL_MS = 5000;
const LIVE_POLL_FRESH_MS = Number(process.env.A2M_LIVE_POLL_FRESH_MS) || 1000;
const COORDINATION_TTL_MS = Number(process.env.A2M_COORDINATION_TTL_MS) || 30000;
const COORDINATION_PROJECT_TTL_MS = Number(process.env.A2M_COORDINATION_PROJECT_TTL_MS) || 10000;
let NOTICES_CACHE = { sig: '', at: 0, events: null };
function currentNotices(options) {
  const sig = coordinationSignature({ shared: null, file: coordinationInboxPath() });
  if (!NOTICES_CACHE.events || NOTICES_CACHE.sig !== sig || Date.now() - NOTICES_CACHE.at >= LIVE_TTL_MS) {
    const { events } = readCoordinationInbox({ limit: 200 });
    NOTICES_CACHE = { sig, at: Date.now(), events };
  }
  return collectNotices({ events: NOTICES_CACHE.events, runs: runFailures(), ...options });
}

// Live execution feeds are per source (and per Orca run). They poll only
// while someone is subscribed; a one-shot snapshot read collects once and
// leaves no timer behind.
const LIVE_FEEDS = new Map();
// Claude Code sessions reported by the hook script; see src/claude-hooks.mjs.
const CLAUDE = createClaudeMonitor();
let COORDINATION_CACHE = { sig: '', at: 0, projectsAt: 0, value: null, live: null };
function collectCoordinationEntry() {
  const sig = coordinationSignature();
  const now = Date.now();
  const cached = COORDINATION_CACHE;
  const refreshFleet = !cached.value || cached.sig !== sig || now - cached.at >= COORDINATION_TTL_MS;
  // Project summaries can be reused for up to 10 s by default. The first poll
  // at or after expiry rebuilds their windows even if the log signature is unchanged.
  const refreshProjects = !cached.value || now - cached.projectsAt >= COORDINATION_PROJECT_TTL_MS;
  if (!refreshFleet && !refreshProjects) return cached;
  const limit = 1000;
  const read = refreshProjects ? readCoordinationByProject({ limit, includeFleet: refreshFleet }) : readCoordination({ limit });
  const fleet = refreshFleet ? deriveCoordination(read.events) : cached.value;
  const projects = refreshProjects ? Object.fromEntries(Array.from(read.projects, ([project, events]) => {
    const { recent, ...summary } = deriveCoordination(events, { project });
    return [project, summary];
  })) : cached.value.projects;
  const value = { ...fleet, projects, warnings: read.warnings };
  const live = liveCoordinationView(value);
  COORDINATION_CACHE = { sig, at: refreshFleet ? Date.now() : cached.at, projectsAt: refreshProjects ? now : cached.projectsAt, value, live };
  return COORDINATION_CACHE;
}
function collectCoordinationLive() {
  return collectCoordinationEntry().live;
}

// Claude Code sessions ride the coordination record, so they share its
// snapshot/patch ordering and need no second stream.
const memoCoordinationWithClaude = createCoordinationWithClaudeMemo();
function collectCoordinationWithClaude() {
  return memoCoordinationWithClaude(collectCoordinationLive(), CLAUDE.summary());
}

// Interactive sessions: one tracker for the process, sampled by the dispatch
// feed's 1s poll, so CPU rates are measured between real polls.
const SESSIONS = createSessionTracker();
async function collectDispatchLive() {
  const scan = (await state({ maxAgeMs: BACKGROUND_STATE_TTL_MS })).scan;
  const raw = listRuns(scan.projects);
  const agentIds = new Set(['claude', ...(scan.agents || []).map((a) => a.bin || a.id).filter(Boolean)]);
  const procs = readProcesses({ agentIds });
  const dirs = new Map((scan.projects || []).map((p) => [p.name, p.dir]));
  for (const run of raw) {
    if (run.state !== 'running' || !dirs.get(run.project)) continue;
    run.orphaned = !dirHasProcess(path.join(worktreeBase(dirs.get(run.project)), run.worktree), procs.cwds);
  }
  const sessions = SESSIONS.sample(procs.agents, scan.projects).map((s) => normalizeSessionTask(s)).filter(Boolean);
  return {
    tasks: [...normalizeDispatchSnapshot({ runs: raw }), ...sessions],
    availability: agentAvailabilityFromScan(scan),
    gates: [],
    scopeKind: 'project',
    coordination: collectCoordinationWithClaude(),
    context: runtimeContext(),
    dispatcher: { path: P_DISPATCH, present: fs.existsSync(P_DISPATCH) },
    orca: null,
    run: null
  };
}
async function collectOrcaLive(run) {
  const snap = await orcaSnapshot({ run });
  if (!snap.available) {
    const error = new Error(snap.reason || 'Orca orchestration is unavailable');
    error.orca = snap;
    throw error;
  }
  const normalized = normalizeOrcaSnapshot(snap);
  return {
    tasks: normalized.tasks,
    availability: [],
    gates: normalized.gates,
    scopeKind: 'run',
    runId: normalized.runId,
    coordination: collectCoordinationWithClaude(),
    context: runtimeContext(),
    dispatcher: null,
    orca: {
      available: true, bin: snap.bin, reason: null, runs: snap.runs, run: snap.run, errors: snap.errors || []
    },
    run: snap.run
  };
}
function liveFeed(source, run) {
  const key = source + '|' + (run || '');
  let feed = LIVE_FEEDS.get(key);
  if (!feed) {
    if (LIVE_FEEDS.size >= 8) {
      // Reclaim an idle feed only. A feed with an open SSE client keeps
      // running so an existing dashboard cannot be silently starved.
      const idle = [...LIVE_FEEDS.entries()].find(([, candidate]) => candidate.subscribers === 0);
      if (idle) {
        idle[1].stop();
        LIVE_FEEDS.delete(idle[0]);
      }
    }
    feed = createLiveFeed({
      source,
      runId: run || null,
      scopeKind: source === 'orca' ? 'run' : 'project',
      collect: source === 'orca' ? () => collectOrcaLive(run) : collectDispatchLive,
      pollMs: 1000,
      orcaPollMs: 2000,
      heartbeatMs: 15000
    });
    LIVE_FEEDS.set(key, feed);
  }
  return feed;
}

// The first supervisor ticks replay append-only histories synchronously. Keep
// those histories and the assessment store's incremental cache off the HTTP loop.
async function runDashboardSupervisors(parentPort, { coordination, assessment, testServer }) {
  if (coordination) {
    const { startCoordinationSupervisor } = await import(coordination);
    startCoordinationSupervisor({
      onReport: (result) => console.log('  coordination supervisor: ' + result.appended.length + ' notification(s)')
    });
  }
  let supervisor;
  if (assessment) {
    const { startAssessmentSupervisor } = await import(assessment);
    supervisor = startAssessmentSupervisor({
      ...(!testServer && { sweepGateDirs: true }),
      onReport: (result) => console.log(`  assessment supervisor: ${result.triggered.length} triggered, ${result.ran.length} run`)
    });
  }
  parentPort.on('message', (id) => {
    try {
      const store = supervisor.assessor.deps.store;
      const rows = store.listReadonly().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))).slice(0, 50)
        .map((j) => ({ id: j.id, taskId: j.taskId, project: j.project, revision: j.revision, state: j.state, requires: j.requires || [], summary: j.summary || null, updatedAt: j.updatedAt || null, stages: Object.keys(j.steps || {}) }));
      parentPort.postMessage({ id, value: { ok: true, enabled: true, store: store.file, supervisor: supervisor.status(), assessments: rows } });
    } catch (error) {
      parentPort.postMessage({ id, error: error.message || String(error) });
    }
  });
}

const TEST_SERVER = process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test';
const ASSESSMENTS_ENABLED = process.env.A2M_ASSESSMENTS !== 'off';
function startDashboardSupervisors() {
  if (!ASSESSMENTS_ENABLED && TEST_SERVER) return null;
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    (${runDashboardSupervisors})(parentPort, workerData).catch((error) => { throw error; });
  `, { eval: true, name: 'dashboard-supervisors', workerData: {
    testServer: TEST_SERVER,
    coordination: TEST_SERVER ? null : new URL('./coordination.mjs', import.meta.url).href,
    assessment: ASSESSMENTS_ENABLED ? new URL('./assessment.mjs', import.meta.url).href : null
  } });
  const pending = new Map();
  let nextId = 0;
  let failure;
  function fail(error) {
    if (failure) return;
    failure = error;
    console.error('dashboard supervisors stopped:', error.message);
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  }
  worker.on('message', ({ id, value, error }) => {
    const request = pending.get(id);
    pending.delete(id);
    if (!request) return;
    if (error) request.reject(new Error(error));
    else request.resolve(value);
  });
  worker.on('error', fail);
  worker.on('exit', (code) => fail(new Error('supervisor worker exited (code ' + code + ')')));
  worker.unref();

  return () => new Promise((resolve, reject) => {
    if (failure) return reject(failure);
    const id = nextId++;
    worker.postMessage(id);
    pending.set(id, { resolve, reject });
  });
}
const readAssessments = startDashboardSupervisors();

if (process.env.A2M_FLEET_AUDIT !== 'off' && !TEST_SERVER) {
  startAuditSchedule({
    onReport: ({ posted }) => {
      for (const event of posted) console.log(`  fleet audit supervisor [${event.severity}] ${event.project}: ${event.detail}`);
    }
  });
}

// Allowlisted admin actions, run as this dashboard's own account (no sudo).
const ADMIN = createAdminActions();
// Version + the commit this process started from (captured once, at boot).
const BUILD = createBuildInfo();

const server = http.createServer(async (req, res) => {
  const host = req.headers.host ?? 'localhost';
  const base = 'http://' + (host || 'localhost');
  res.setHeader('cache-control', 'no-store');
  applySecurityHeaders(res);
  try {
    if (!TOKEN) {
      const [, ipv6, name] = /^(?:\[([0-9a-f:.]+)\]|([a-z0-9._-]+))(?::\d+)?$/i.exec(host) || [];
      const hostname = (ipv6 || name || '').toLowerCase();
      if ((!LOOPBACK_HOSTS.has(hostname) && !ALLOWED_HOSTS.has(hostname)) || !URL.canParse(base)) {
        res.writeHead(403, { 'content-type': 'text/plain' });
        return res.end('host not allowed');
      }
    }
    const url = new URL(req.url, base);
    if (!authorized(req, url)) {
      res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(LOGIN('wrong or missing token'));
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && crossSite(req, url)) {
      return json(res, 403, { error: 'same origin required' });
    }
    if (url.searchParams.get('token') === TOKEN && TOKEN) {
      const next = new URL(url); next.searchParams.delete('token');
      const location = next.pathname + (next.search || '');
      res.writeHead(302, { 'set-cookie': 'a2m=' + encodeURIComponent(TOKEN) + '; HttpOnly; SameSite=Strict; Path=/', location });
      return res.end();
    }
    // Coordination records are readable independently of the execution
    // stream: an agent or CLI can inspect handoffs and the supervisor inbox
    // without holding a browser subscription.
    if (url.pathname === '/api/coordination' && req.method === 'GET') {
      return json(res, 200, {
        ok: true,
        source: 'coordination jsonl (shared mirror + service log)',
        ...collectCoordinationEntry().value,
        inbox: readCoordinationInbox({ limit: 50 })
      });
    }
    if (url.pathname === '/api/assessments' && req.method === 'GET') {
      if (!ASSESSMENTS_ENABLED) return json(res, 200, { ok: true, enabled: false, assessments: [] });
      return json(res, 200, await readAssessments());
    }
    if (url.pathname === '/api/plans' && req.method === 'GET') {
      const store = createPlanStore();
      const plans = store.list().map(planSummary).sort((a, b) => String(b.id).localeCompare(String(a.id)));
      return json(res, 200, { ok: true, store: store.file, plans });
    }
    if (url.pathname.startsWith('/api/plans/') && req.method === 'GET') {
      const id = decodeURIComponent(url.pathname.slice('/api/plans/'.length));
      const plan = createPlanStore().get(id);
      if (!plan) return json(res, 404, { ok: false, error: 'plan not found', id });
      return json(res, 200, { ok: true, plan: planSummary(plan) });
    }
    if (url.pathname === '/api/coordination/inbox' && req.method === 'GET') {
      return json(res, 200, { ok: true, ...readCoordinationInbox({ limit: Number(url.searchParams.get('limit') || 50) }) });
    }
    if (url.pathname === '/api/notices' && req.method === 'GET') {
      const at = new Date().toISOString();
      return json(res, 200, { ok: true, at, ...currentNotices({ now: at, dismissed: readDismissed() }) });
    }
    if (url.pathname === '/api/notices/dismiss' && req.method === 'POST') {
      const input = await body(req);
      const fields = input && typeof input === 'object' && !Array.isArray(input) ? Object.keys(input) : [];
      const all = fields.length === 1 && fields[0] === 'all' && input.all === true;
      const ids = fields.length === 1 && fields[0] === 'ids' && Array.isArray(input.ids) && input.ids.length <= 200
        && input.ids.every(id => typeof id === 'string' && /^[0-9a-f]{12}$/.test(id));
      if (!all && !ids) return json(res, 400, { error: 'expected ids (up to 200 notice IDs) or all: true' });
      const { notices } = currentNotices();
      return json(res, 200, { ok: true, ...dismissNotices({ ...input, notices }) });
    }
    if (url.pathname === '/api/hooks/claude' && req.method === 'POST') {
      const result = CLAUDE.ingest(await body(req));
      if (!result.accepted) return json(res, 400, { error: result.reason });
      // Push now instead of waiting for the next poll; idle feeds stay idle.
      for (const feed of LIVE_FEEDS.values()) if (feed.subscribers) feed.refresh().catch(() => {});
      return json(res, 200, {});
    }
    if (url.pathname === '/api/claude/sessions' && req.method === 'GET') {
      return json(res, 200, CLAUDE.summary());
    }
    // Live execution state. One authoritative, revisioned record per task;
    // /api/live/state is the incremental reader, /api/live/stream is the SSE
    // push transport. Both read the same feed, so a reconnect and a poll can
    // never disagree.
    if (url.pathname === '/api/live/state' && req.method === 'GET') {
      const source = url.searchParams.get('source') === 'orca' ? 'orca' : 'dispatch';
      const run = source === 'orca' ? (url.searchParams.get('run') || '') : '';
      if (run && !/^[A-Za-z0-9._:-]+$/.test(run)) return json(res, 400, { error: 'invalid run id' });
      const feed = liveFeed(source, run);
      if (!feed.subscribers) await feed.refresh({ maxAgeMs: LIVE_POLL_FRESH_MS });
      const since = url.searchParams.get('since');
      const boot = url.searchParams.get('boot') || '';
      if (since != null && since !== '') {
        const messages = feed.patchesAfter(since, boot);
        if (messages) return json(res, 200, {
          kind: 'patches', source, bootId: feed.bootId, seq: feed.seq, revision: feed.revision,
          lastSyncAt: feed.lastSyncAt, messages
        });
      }
      const missed = since != null && since !== '' ? feed.missedRange(since) : null;
      const snap = feed.snapshot();
      return json(res, 200, { kind: 'snapshot', snapshot: { ...snap, missed } });
    }
    if (url.pathname === '/api/live/stream' && req.method === 'GET') {
      const source = url.searchParams.get('source') === 'orca' ? 'orca' : 'dispatch';
      const run = source === 'orca' ? (url.searchParams.get('run') || '') : '';
      if (run && !/^[A-Za-z0-9._:-]+$/.test(run)) return json(res, 400, { error: 'invalid run id' });
      const feed = liveFeed(source, run);
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'x-accel-buffering': 'no'
      });
      res.write('retry: 1500\n\n');
      const send = (name, data, id) => {
        try {
          if (id != null) res.write('id: ' + id + '\n');
          res.write('event: ' + name + '\n');
          res.write('data: ' + serializeLiveMessage(data) + '\n\n');
        } catch { /* the close handler removes the subscription */ }
      };
      // Snapshot first: a client never applies a patch before it has a base.
      // If no stream is already maintaining the feed, read once now.
      if (!feed.subscribers) await feed.refresh();
      const lastId = Number(req.headers['last-event-id']);
      const missed = Number.isFinite(lastId) ? feed.missedRange(lastId) : null;
      const snap = feed.snapshot();
      send('snapshot', { type: 'snapshot', seq: snap.seq, revision: snap.revision, snapshot: { ...snap, missed } }, snap.seq);
      const unsubscribe = feed.subscribe((message) => {
        if (message.type === 'heartbeat') return send('heartbeat', message);
        if (message.type === 'snapshot') return send('snapshot', message, message.seq);
        if (message.type === 'patch') return send('patch', message, message.seq);
        if (message.type === 'connection') return send('connection', message, message.seq);
      });
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
      };
      req.on('close', close);
      req.on('aborted', close);
      res.on('error', close);
      return;
    }
    if (url.pathname === '/api/state') {
      const fleetRefresh = url.searchParams.get('refresh') === '1';
      const st = await state({ refresh: fleetRefresh });
      // The dashboard's Refresh is a fleet refresh: re-check capability evidence too
      // (background; cooldown shared with the manual route).
      if (fleetRefresh && REGISTRY && st.capabilities) REGISTRY.manual(st.capabilities, 'fleet refresh').catch(() => {});
      return json(res, 200, st);
    }
    if (url.pathname === '/api/capabilities/profiles' && req.method === 'GET') {
      const version = url.searchParams.get('version');
      const project = url.searchParams.get('project');
      const snap = version ? REGISTRY_STORE.get(version) : REGISTRY_STORE.current();
      if (version && !snap) return json(res, 404, { ok: false, error: 'unknown version' });
      const scoped = snap && project ? { ...snap, workers: snap.workers.filter((w) => w.project === project) } : snap;
      return json(res, 200, { ok: true, enabled: !!REGISTRY, status: REGISTRY ? REGISTRY.status() : null, snapshot: scoped || null });
    }
    // Validate a proposed lane assignment before it is saved (Projects dropdown). Read-only;
    // &jev=1 additionally asks JEV with the real values (one project only: it is a paid call).
    if (url.pathname === '/api/capabilities/validate-assignment' && req.method === 'GET') {
      const q = url.searchParams;
      const agent = q.get('agent') || '';
      if (!agent) return json(res, 400, { ok: false, error: 'agent is required' });
      const projects = (q.get('projects') || '').split(',').map((p) => p.trim()).filter(Boolean);
      if (!projects.length) return json(res, 400, { ok: false, error: 'projects is required' });
      const st = await state({});
      const snap = REGISTRY_STORE.current();
      const out = validateAssignment({ caps: st.capabilities, snapshot: snap, projects, agent, model: q.get('model') || '', catalogModel: q.get('catalogModel') || null });
      if (q.get('jev') === '1') {
        if (projects.length !== 1) return json(res, 400, { ok: false, error: 'JEV checks one project at a time' });
        const r0 = out.results[0];
        const ev = jevEvidence({ version: snap && snap.version, models: snap ? snap.models : {}, workers: [] }, projects[0], []);
        out.jev = await checkDecision({
          task: `Assign ${agent}${out.model ? '/' + out.model : ''} as a lane in project ${projects[0]}`,
          decision: `Lane assignment ${agent}/${out.model || '(agent default)'}: local verdict ${r0.verdict}; checks ${r0.checks.map((c) => c.id + ':' + c.status).join(', ')}`,
          candidates: [`${agent}/${out.model || ''}`],
          evidence: { ...ev, candidates: [{ worker: agent, proposed: true, model: out.model, catalogModel: out.catalogModel, checks: r0.checks, blockers: r0.blockers }] },
          coordination: { project: projects[0], actor: 'dashboard', capabilitySnapshot: snap && snap.version }
        }, profileJevOptions(RC.loadRoles()));
      }
      return json(res, 200, { ok: true, ...out });
    }
    // Advisory routing from registry evidence. Never dispatches.
    if (url.pathname === '/api/capabilities/advise' && req.method === 'GET') {
      const q = url.searchParams;
      const num = (k) => (q.get(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : null);
      const out = adviseWorkers(REGISTRY_STORE.current(), q.get('project') || '', {
        taskType: q.get('taskType') || '',
        tools: (q.get('tools') || '').split(',').map((t) => t.trim()).filter(Boolean).slice(0, 12),
        minContext: num('minContext'), vision: q.get('vision') === '1', maxInputPricePerM: num('maxInputPricePerM')
      });
      return json(res, 200, out);
    }
    // JEV's catalog-consistency check for one worker against one exact snapshot version.
    if (url.pathname === '/api/capabilities/profiles/check' && req.method === 'GET') {
      const version = url.searchParams.get('version');
      const snap = version ? REGISTRY_STORE.get(version) : REGISTRY_STORE.current();
      if (version && !snap) return json(res, 404, { ok: false, error: 'unknown version' });
      const tools = (url.searchParams.get('tools') || '').split(',').map((t) => t.trim()).filter(Boolean).slice(0, 12);
      const out = catalogChecks(snap, url.searchParams.get('worker') || '', { requiredTools: tools });
      return json(res, out.error ? 404 : 200, { ...out, superseded: !!(snap && snap.supersededBy), supersededBy: (snap && snap.supersededBy) || null });
    }
    if (url.pathname === '/api/capabilities/profiles/refresh' && req.method === 'POST') {
      if (!REGISTRY) return json(res, 409, { ok: false, error: 'capability registry is off' });
      const caps = await safeRefreshCapabilities({ fresh: true });
      if (!caps) return json(res, 500, { ok: false, error: 'capabilities could not be built' });
      const out = await REGISTRY.manual(caps);
      return json(res, out.ok ? 200 : out.error === 'cooldown' ? 429 : 409, out);
    }
    if (url.pathname === '/api/capabilities' && req.method === 'GET') {
      const st = await state({ refresh: url.searchParams.get('refresh') === '1' });
      const taskType = url.searchParams.get('taskType') || '';
      const caps = st.capabilities || {};
      return json(res, 200, {
        ...caps,
        taskType: taskType || null,
        recommendation: taskType ? ((caps.recommendations || {})[taskType] || []) : []
      });
    }
    if (url.pathname === '/api/strategy' && req.method === 'POST') {
      const b = await body(req);
      const saved = S.saveStrategy(b.strategy);
      cache = { at: 0, value: null };
      safeRefreshCapabilities().then(registryTick);
      return json(res, 200, { ok: true, strategy: saved });
    }
    if (url.pathname === '/api/plan' && req.method === 'POST') {
      const b = await body(req);
      const scan = await scanAllAsync();
      // Preview is read-only. Saving the posted copy here meant a stale tab could
      // roll data/strategy.json back while merely previewing; validate in memory.
      let s;
      if (b.strategy) {
        const errors = S.validateStrategy(b.strategy);
        if (errors.length) return json(res, 400, { error: 'invalid strategy: ' + errors.join('; '), errors });
        s = b.strategy;
      } else s = S.loadStrategy(scan);
      const sync = b.syncOrca ? planOrcaSync(scan, s) : null;
      const plan = S.redactPlan(S.buildPlan(s, scan, { updateClaudeMd: !!b.updateClaudeMd }));
      return json(res, 200, { ...plan, syncs: sync ? sync.actions : [], syncTarget: sync ? sync.targetDir : null });
    }
    if (url.pathname === '/api/apply' && req.method === 'POST') {
      const b = await body(req);
      let scan = await scanAllAsync();
      const s = b.strategy ? S.saveStrategy(b.strategy) : S.loadStrategy(scan);
      let sync = null;
      if (b.syncOrca && b.confirm === true) {
        const planned = planOrcaSync(scan, s);
        const applied = applyOrcaSync(planned);
        sync = { targetDir: planned.targetDir, actions: planned.actions, applied };
        if (applied.some((a) => a.applied)) scan = await scanAllAsync();
      } else if (b.syncOrca) {
        const planned = planOrcaSync(scan, s);
        sync = { targetDir: planned.targetDir, actions: planned.actions, applied: [] };
      }
      const plan = S.buildPlan(s, scan, { updateClaudeMd: !!b.updateClaudeMd });
      const result = S.applyPlan(plan, { confirm: b.confirm === true });
      cache = { at: 0, value: null };
      safeRefreshCapabilities().then(registryTick);
      return json(res, 200, {
        ...result,
        plan: S.redactPlan(plan),
        privileged: plan.privileged,
        syncs: sync ? sync.actions : [],
        synced: sync ? sync.applied : [],
        syncTarget: sync ? sync.targetDir : null
      });
    }
    // AI Models & Agent Roles — Settings page (roles config, test, apply, restore).
    if (url.pathname === '/api/roles' && req.method === 'GET') {
      const roles = RC.loadRoles();
      // models passes through exactly as the registry holds it (string rows or
      // {id, deployment, ...} rows); a row without models is an empty list, not
      // a synthesized catalog.
      const providers = PR.loadProviders().providers.map((p) => ({ id: p.id, kind: p.kind, label: p.label, endpoint: p.endpoint, models: Array.isArray(p.models) ? p.models : [] }));
      const stale = {};
      for (const [id, cfg] of Object.entries(roles.roles)) {
        const entries = RV.staleRoleEntries(id, cfg, providers);
        if (entries.length) stale[id] = entries;
      }
      return json(res, 200, { ok: true, roles: roles.roles, defaults: RC.DEFAULT_ROLES, rolesConfigured: RC.rolesConfigured(roles.roles), providers, reviewerPolicies: RC.REVIEWER_POLICIES, stale });
    }
    // S4: the complete saved global roles document (roles map plus stored
    // orchestrator/decision/reviewer profiles and their defaults), exactly as
    // loadRoles() normalizes it. Strategy snapshots save this whole document
    // so a snapshot never drops dedicated-reviewer or default-decision
    // configuration. Only stored fields are exposed — no synthetic defaults.
    if (url.pathname === '/api/roles/document' && req.method === 'GET') {
      return json(res, 200, { ok: true, document: RC.loadRoles() });
    }
    if (url.pathname === '/api/roles/save' && req.method === 'POST') {
      const b = await body(req);
      if (!b || typeof b !== 'object' || Array.isArray(b)) {
        return json(res, 400, { ok: false, errors: ['roles save requires an object'] });
      }
      const profileKeys = ['orchestratorProfiles', 'defaultOrchestratorProfile'];
      const scan = profileKeys.some((key) => Object.hasOwn(b, key)) ? (await state()).scan : null;
      if (b.orchestratorProfiles && typeof b.orchestratorProfiles === 'object'
        && !Array.isArray(b.orchestratorProfiles) && Object.hasOwn(b.orchestratorProfiles, 'default')) {
        return json(res, 400, { ok: false, errors: ['"default" is reserved for the built-in profile; edit the Orchestrator role instead'] });
      }
      // Load after any scan so concurrent edits to omitted profile fields survive the merge.
      const merged = { ...RC.loadRoles(), roles: b.roles };
      for (const key of profileKeys) {
        if (Object.hasOwn(b, key)) merged[key] = b[key];
      }
      if (scan) {
        const validation = validateProfiles(merged, scan);
        if (!validation.ok) return json(res, 400, validation);
      }
      const saved = RC.saveRoles(merged);
      return json(res, 200, {
        ok: true, roles: saved.roles, orchestratorProfiles: saved.orchestratorProfiles ?? {},
        defaultOrchestratorProfile: saved.defaultOrchestratorProfile ?? null, backup: saved.backup
      });
    }
    if (url.pathname === '/api/roles/orchestrator-profiles' && req.method === 'GET') {
      const roles = RC.loadRoles();
      return json(res, 200, { ok: true, profiles: orchestratorProfiles(roles), default: roles.defaultOrchestratorProfile || DEFAULT_PROFILE });
    }
    if (url.pathname === '/api/roles/orchestrator-profiles' && req.method === 'POST') {
      const { name, profile } = (await body(req)) ?? {};
      if (typeof name !== 'string' || !/^[a-z0-9-]{1,32}$/.test(name)) {
        return json(res, 400, { ok: false, errors: ['name must contain 1–32 lowercase letters, digits, or hyphens'] });
      }
      if (profile === null && name === DEFAULT_PROFILE) {
        return json(res, 400, { ok: false, errors: ['the default profile cannot be deleted'] });
      }
      if (profile !== null && name === DEFAULT_PROFILE) {
        return json(res, 400, { ok: false, errors: ['"default" is reserved for the built-in profile; edit the Orchestrator role instead'] });
      }
      const { scan } = await state();
      const roles = RC.loadRoles();
      const profiles = { ...roles.orchestratorProfiles };
      if (profile === null) {
        const strategy = S.loadStrategy(scan);
        const projects = Object.entries(strategy.projects)
          .filter(([, config]) => config?.policy?.orchestrator === name)
          .map(([project]) => project);
        const isDefault = roles.defaultOrchestratorProfile === name;
        if (isDefault || projects.length) {
          const error = isDefault ? 'profile is the configured default' : 'profile is selected by projects';
          return json(res, 409, { ok: false, error, projects });
        }
        delete profiles[name];
      } else profiles[name] = profile;
      const merged = { ...roles, orchestratorProfiles: profiles };
      const validation = validateProfiles(merged, scan);
      if (!validation.ok) return json(res, 400, validation);
      const saved = RC.saveRoles(merged);
      return json(res, 200, {
        ok: true, profiles: orchestratorProfiles(saved), default: saved.defaultOrchestratorProfile || DEFAULT_PROFILE, backup: saved.backup
      });
    }
    // Decision profiles (role-profiles R5): same contract as the orchestrator
    // route above — name check, 400 with errors[], 409 with error + projects[],
    // save through RC.saveRoles with its backup returned. options.keyFile is a
    // path and is echoed back as stored; it is never read.
    if (url.pathname === '/api/roles/decision-profiles' && req.method === 'GET') {
      const roles = RC.loadRoles();
      return json(res, 200, {
        ok: true, profiles: decisionProfiles(roles), default: roles.defaultDecisionProfile || 'default',
        providers: DECISION_PROVIDERS, maxFallback: RC.MAX_FALLBACK
      });
    }
    if (url.pathname === '/api/roles/decision-profiles' && req.method === 'POST') {
      const { name, profile } = (await body(req)) ?? {};
      if (typeof name !== 'string' || !/^[a-z0-9-]{1,32}$/.test(name)) {
        return json(res, 400, { ok: false, errors: ['name must contain 1–32 lowercase letters, digits, or hyphens'] });
      }
      if (profile === null && name === 'default') {
        return json(res, 400, { ok: false, errors: ['the default profile cannot be deleted'] });
      }
      if (profile !== null) {
        const validation = validateDecisionProfile(name, profile);
        if (!validation.ok) return json(res, 400, { ok: false, errors: validation.errors });
      }
      const roles = RC.loadRoles();
      const profiles = { ...roles.decisionProfiles };
      if (profile === null) {
        const { scan } = await state();
        const strategy = S.loadStrategy(scan);
        const projects = Object.entries(strategy.projects)
          .filter(([, config]) => config?.policy?.decision === name)
          .map(([project]) => project);
        const isDefault = roles.defaultDecisionProfile === name;
        if (isDefault || projects.length) {
          const error = isDefault ? 'profile is the configured default' : 'profile is selected by projects';
          return json(res, 409, { ok: false, error, projects });
        }
        delete profiles[name];
      } else {
        // Once any profile is stored the built-in default is no longer used, so
        // the first named profile seeds it to keep "default" resolvable for
        // every project without policy.decision.
        if (name !== 'default' && !Object.hasOwn(profiles, 'default')) {
          profiles.default = { provider: 'jev', fallback: ['mai-decision'] };
        }
        profiles[name] = profile;
      }
      const saved = RC.saveRoles({ ...roles, decisionProfiles: profiles });
      return json(res, 200, {
        ok: true, profiles: saved.decisionProfiles ?? {}, default: saved.defaultDecisionProfile || 'default', backup: saved.backup
      });
    }
    // Reviewer profiles (role-profiles R5): same contract as the decision
    // route. Invalid profiles are refused with 400 (not silently parked in
    // invalidReviewerProfiles), and the stored map keeps any prior diagnostics
    // readable through the GET's `invalid`.
    if (url.pathname === '/api/roles/reviewer-profiles' && req.method === 'GET') {
      const roles = RC.loadRoles();
      const profiles = roles.reviewerProfiles && Object.keys(roles.reviewerProfiles).length
        ? roles.reviewerProfiles : { default: { mode: 'lanes' } };
      return json(res, 200, {
        ok: true, profiles, default: roles.defaultReviewerProfile || 'default',
        modes: REVIEWER_MODES, invalid: roles.invalidReviewerProfiles || {}
      });
    }
    if (url.pathname === '/api/roles/reviewer-profiles' && req.method === 'POST') {
      const { name, profile } = (await body(req)) ?? {};
      if (typeof name !== 'string' || !/^[a-z0-9-]{1,32}$/.test(name)) {
        return json(res, 400, { ok: false, errors: ['name must contain 1–32 lowercase letters, digits, or hyphens'] });
      }
      if (profile === null && name === 'default') {
        return json(res, 400, { ok: false, errors: ['the default profile cannot be deleted'] });
      }
      if (profile !== null) {
        const validation = validateReviewerProfile(name, profile);
        if (!validation.ok) return json(res, 400, { ok: false, errors: validation.errors });
      }
      const roles = RC.loadRoles();
      const profiles = { ...roles.reviewerProfiles };
      if (profile === null) {
        const { scan } = await state();
        const strategy = S.loadStrategy(scan);
        const projects = Object.entries(strategy.projects)
          .filter(([, config]) => config?.policy?.reviewer === name)
          .map(([project]) => project);
        const isDefault = roles.defaultReviewerProfile === name;
        if (isDefault || projects.length) {
          const error = isDefault ? 'profile is the configured default' : 'profile is selected by projects';
          return json(res, 409, { ok: false, error, projects });
        }
        delete profiles[name];
      } else {
        // Once any profile is stored the built-in default is no longer used, so
        // the first named profile seeds it to keep "default" resolvable for
        // every project without policy.reviewer.
        if (name !== 'default' && !Object.hasOwn(profiles, 'default')) {
          profiles.default = { mode: 'lanes' };
        }
        profiles[name] = profile;
      }
      const saved = RC.saveRoles({ ...roles, reviewerProfiles: profiles });
      return json(res, 200, {
        ok: true, profiles: saved.reviewerProfiles ?? {}, default: saved.defaultReviewerProfile || 'default',
        invalid: saved.invalidReviewerProfiles ?? {}, backup: saved.backup
      });
    }
    if (url.pathname.startsWith('/api/projects/') && url.pathname.endsWith('/orchestrator') && req.method === 'POST') {
      let name = '';
      try { name = decodeURIComponent(url.pathname.slice('/api/projects/'.length, -'/orchestrator'.length)); } catch {}
      const { profile } = (await body(req)) ?? {};
      const scan = await scanAllAsync();
      const project = scan.projects.find((p) => p.name === name);
      if (!project) return json(res, 404, { ok: false, error: 'unknown project' });
      if (profile !== null && typeof profile !== 'string') {
        return json(res, 400, { ok: false, errors: ['profile must be a string or null'] });
      }
      const fleet = project.fleet;
      if (project.hasFleet && !Array.isArray(fleet?.lanes)) {
        return json(res, 400, { ok: false, errors: ['project fleet.json must contain a lanes array'] });
      }
      const { ok, errors, owner } = RV.validateProjectOrchestrator({
        policy: { ...fleet?.policy, orchestrator: profile }, lanes: fleet?.lanes || []
      }, RC.loadRoles());
      if (!ok) return json(res, 400, { ok, errors });
      const strategy = S.loadStrategy(scan);
      const config = Object.hasOwn(strategy.projects, name) ? strategy.projects[name] : {};
      const policy = { ...config?.policy, orchestrator: profile };
      strategy.projects = { ...strategy.projects, [name]: { ...config, policy } };
      S.saveStrategy(strategy);
      cache = { at: 0, value: null };
      return json(res, 200, { ok: true, project: name, profile, owner, applyRequired: true });
    }
    const projectRole = req.method === 'POST' && /^\/api\/projects\/([^/]+)\/(decision|reviewer)$/.exec(url.pathname);
    if (projectRole) {
      const [, encodedName, key] = projectRole;
      let name = '';
      try { name = decodeURIComponent(encodedName); } catch {}
      const { profile } = (await body(req)) ?? {};
      const scan = await scanAllAsync();
      if (!scan.projects.some((p) => p.name === name)) {
        return json(res, 404, { ok: false, error: 'unknown project' });
      }
      if (profile !== null && typeof profile !== 'string') {
        return json(res, 400, { ok: false, errors: ['profile must be a string or null'] });
      }
      if (profile !== null) {
        const resolve = key === 'decision' ? resolveDecisionProfile : resolveReviewerProfile;
        const { ok, error } = resolve({ [key]: profile }, RC.loadRoles());
        if (!ok) return json(res, 400, { ok, error });
      }
      const strategy = S.loadStrategy(scan);
      const config = Object.hasOwn(strategy.projects, name) ? strategy.projects[name] : {};
      const policy = { ...config?.policy, [key]: profile };
      strategy.projects = { ...strategy.projects, [name]: { ...config, policy } };
      S.saveStrategy(strategy);
      cache = { at: 0, value: null };
      return json(res, 200, { ok: true, project: name, profile, applyRequired: true });
    }
    if (url.pathname === '/api/roles/test' && req.method === 'POST') {
      const b = await body(req);
      const providers = PR.loadProviders().providers;
      // The cached scan answers provider "native" (a ready agent on its own CLI login).
      const result = await RV.testRoleConnection(b.roleId, b.config, providers, { agents: (await state()).scan.agents || [] });
      const stamped = { ...result, at: new Date().toISOString() };
      if (RC.ROLES.includes(b.roleId)) roleTests.remember(b.roleId, stamped);
      return json(res, 200, stamped);
    }
    if (url.pathname === '/api/roles/apply' && req.method === 'POST') {
      const b = await body(req);
      const roleId = b?.roleId;
      const apply = async () => {
        const providers = PR.loadProviders().providers;
        const stored = RC.loadRoles().roles;
        const gate = await gateRoleApply(b, {
          providers, stored, agents: (await state()).scan.agents || [], tests: roleTests
        });
        if (!gate.ok) return json(res, gate.status, gate.body);
        const { v } = gate;
        const read = RA.readRole(v.roleId, { home: HOME });
        const recorded = (stored[v.roleId] && stored[v.roleId].model) || null;
        const before = read && read.ok ? (read.model ?? null) : recorded;
        let result = RA.applyRole(v.roleId, { provider: v.provider, model: v.model, reasoningEffort: v.reasoningEffort, fallback: v.fallback }, { home: HOME });
        if (result && result.ok !== true && /no file target/.test(String(result.error || ''))) {
          // Runtime roles (jev-decision, ms-decision, reviewer) take effect through
          // the roles store; recording provider+model there is this role's apply.
          const saved = RC.saveRoles({ roles: { ...stored, [v.roleId]: { ...stored[v.roleId], provider: v.provider, model: v.model } } });
          result = { ok: true, recorded: saved.roles[v.roleId] };
        }
        if (!result || result.ok !== true) return json(res, 500, { ok: false, error: (result && result.error) || 'apply failed', roleId: v.roleId });
        // writeClaudeModel reports its own `before`; everything else uses the
        // previously applied (file) or recorded (roles store) model.
        return json(res, 200, roleApplyResponse(gate, result.before ?? before, STATE_DIR));
      };
      // A closed response socket does not release the role before its write.
      return await (RC.ROLES.includes(roleId) ? roleApplyQueue.run(roleId, apply) : apply());
    }
    if (url.pathname === '/api/roles/backups' && req.method === 'GET') {
      return json(res, 200, { ok: true, backups: RC.listRoleBackups() });
    }
    if (url.pathname === '/api/roles/restore' && req.method === 'POST') {
      const b = await body(req);
      const result = RC.restoreRoleBackup(b.backup);
      return json(res, 200, result);
    }
    // What the role's runtime supports for the provider/model being edited (effort values or the
    // reason there are none, and the fallback kind). Read-only; the Settings picker calls it on change.
    if (url.pathname === '/api/roles/capabilities' && req.method === 'GET') {
      const q = url.searchParams;
      const roleId = q.get('role') || '';
      if (!RC.ROLES.includes(roleId)) return json(res, 400, { ok: false, error: `unknown role "${roleId}"` });
      return json(res, 200, { ok: true, roleId, maxFallback: RC.MAX_FALLBACK,
        ...roleCapabilities(roleId, { provider: q.get('provider') || '', model: q.get('model') || '' }) });
    }
    if (url.pathname === '/api/roles/usage' && req.method === 'GET') {
      return json(res, 200, { ok: true, usage: RR.readModelUse({ limit: Number(url.searchParams.get('limit')) || 100 }) });
    }
    // Versioned AI strategies: immutable role+policy revisions with per-project
    // assignment. Unbound projects keep the global roles.json behavior.
    if (url.pathname === '/api/strategies' && req.method === 'GET') {
      return json(res, 200, { ok: true, ...ST.listStrategies() });
    }
    if (url.pathname === '/api/strategies' && req.method === 'POST') {
      const b = await body(req);
      const result = ST.createStrategy(b && b.name, { description: b && b.description, from: b && b.from },
        { providers: PR.loadProviders().providers, agents: (await state()).scan.agents || [] });
      if (!result.ok) return json(res, 400, { ok: false, errors: result.errors });
      return json(res, 200, { ok: true, ...result });
    }
    if (url.pathname === '/api/strategies/assignments' && req.method === 'GET') {
      return json(res, 200, { ok: true, assignments: ST.listStrategies().assignments });
    }
    if (url.pathname === '/api/strategies/assign' && req.method === 'POST') {
      const b = await body(req);
      const projects = ((await state()).scan.projects || []).map((p) => p.name);
      const ref = !b || b.strategy == null ? { strategy: null } : { strategy: b.strategy, revision: b.revision };
      const result = ST.assignStrategy(b && b.project, ref, { knownProjects: projects });
      if (!result.ok) return json(res, 400, { ok: false, errors: result.errors });
      return json(res, 200, { ok: true, ...result });
    }
    if (url.pathname.startsWith('/api/strategies/') && url.pathname.endsWith('/diff') && req.method === 'GET') {
      let name = '';
      try { name = decodeURIComponent(url.pathname.slice('/api/strategies/'.length, -'/diff'.length)); } catch {}
      const result = ST.diffRevisions(name, Number(url.searchParams.get('from')), Number(url.searchParams.get('to')));
      if (!result.ok) return json(res, 404, { ok: false, errors: result.errors });
      return json(res, 200, { ok: true, ...result });
    }
    if (url.pathname.startsWith('/api/strategies/') && url.pathname.endsWith('/revisions') && req.method === 'POST') {
      let name = '';
      try { name = decodeURIComponent(url.pathname.slice('/api/strategies/'.length, -'/revisions'.length)); } catch {}
      const b = await body(req);
      const result = ST.saveStrategyRevision(name, { roles: b && b.roles, policy: b && b.policy, description: b && b.description },
        { providers: PR.loadProviders().providers, agents: (await state()).scan.agents || [] });
      if (!result.ok) return json(res, 400, { ok: false, errors: result.errors });
      return json(res, 200, { ok: true, ...result });
    }
    if (url.pathname.startsWith('/api/strategies/') && req.method === 'GET') {
      let name = '';
      try { name = decodeURIComponent(url.pathname.slice('/api/strategies/'.length)); } catch {}
      if (!name || name.includes('/')) return json(res, 404, { ok: false, error: 'unknown strategy' });
      const revisions = ST.listRevisions(name);
      if (!revisions.length && !ST.listStrategies().strategies[name]) return json(res, 404, { ok: false, error: 'unknown strategy' });
      const latest = revisions.length ? Math.max(...revisions) : null;
      return json(res, 200, { ok: true, name, revisions, latest,
        revision: latest === null ? null : ST.loadStrategyRevision(name, latest) });
    }

    // A project's own app icon, found by the scanner. Only the path the scan
    // recorded is served, and readProjectIcon refuses anything outside the
    // project. SVG is sandboxed so opening it directly cannot run script.
    if (url.pathname === '/api/projects/icon' && req.method === 'GET') {
      const name = url.searchParams.get('name') || '';
      const project = ((await state()).scan.projects || []).find((p) => p.name === name);
      const icon = project && project.icon ? readProjectIcon(project.dir, project.icon) : null;
      if (!icon) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('no icon'); }
      res.writeHead(200, {
        'content-type': icon.type,
        'cache-control': 'private, max-age=300',
        'x-content-type-options': 'nosniff',
        'content-security-policy': withFramePolicy("default-src 'none'; style-src 'unsafe-inline'; sandbox")
      });
      return res.end(icon.body);
    }
    if (url.pathname === '/api/projects/agents' && req.method === 'POST') {
      const b = await body(req);
      const scan = await scanAllAsync();
      const strategy = S.loadStrategy(scan);
      const result = assignProjectAgents(strategy, {
        projects: b.projects, agent: b.agent, action: b.action, model: b.model, scan
      });
      if (!result.ok) return json(res, 400, { error: result.errors.join('; '), errors: result.errors });
      const saved = S.saveStrategy(result.strategy);
      // apply: write only the touched projects' fleet.json and lane tables now (backed up like
      // Apply), so a Projects-tab change reaches the files the lead and Hermes read. Global
      // targets (env.sh, agent configs, CLAUDE.md) still go through Preview/Apply.
      let applied = null;
      if (b.apply === true) {
        const targets = new Set(result.updated.map((n) => `project:${n}`));
        // goose keeps its model, deployment and endpoint in config.yaml; write it with the
        // project files so the assigned model is the one goose actually calls.
        if (result.agentConfig) targets.add(`agent:${result.agentConfig}`);
        const plan = S.buildPlan(saved, scan);
        const changes = plan.changes.filter((c) => targets.has(c.target));
        const out = changes.length ? S.applyPlan({ ...plan, changes, pending: [] }, { confirm: true }) : { applied: true, written: [] };
        applied = { ...out, skipped: result.updated.filter((n) => !(saved.projects[n] || {}).apply) };
      }
      cache = { at: 0, value: null };
      safeRefreshCapabilities().then(registryTick);
      return json(res, 200, { ok: true, projects: result.updated, warnings: result.warnings || [], strategy: saved, ...(applied ? { applied } : {}) });
    }
    if (url.pathname.startsWith('/api/projects/') && url.pathname.endsWith('/context') && req.method === 'GET') {
      let name = '';
      try { name = decodeURIComponent(url.pathname.slice('/api/projects/'.length, -'/context'.length)); } catch {}
      const scan = await scanAllAsync();
      const p = scan.projects.find((x) => x.name === name);
      if (!p) return json(res, 404, { error: 'unknown project' });
      try {
        const facts = scanProject(p.dir, { stack: p.stack });
        return json(res, 200, { facts, lint: lintDocs(facts) });
      } catch (e) { return json(res, 500, { error: String((e && e.message) || e) }); }
    }
    // Live execution observer: read-only snapshot of agent-dispatch worktrees.
    if (url.pathname === '/api/runs' && req.method === 'GET' && url.searchParams.get('source') === 'orca') {
      const run = url.searchParams.get('run') || '';
      if (run && !/^[A-Za-z0-9._:-]+$/.test(run)) return json(res, 400, { error: 'invalid run id' });
      const snap = await orcaSnapshot({ run });
      return json(res, 200, { generatedAt: new Date().toISOString(), context: runtimeContext(), source: 'orca orchestration (read-only)', ...snap });
    }
    if (url.pathname === '/api/runs/orca-output' && req.method === 'GET') {
      const out = await orcaWorkerRead(url.searchParams.get('dispatch'), url.searchParams.get('cursor') || '');
      return json(res, out.ok ? 200 : 400, out);
    }
    if (url.pathname === '/api/runs' && req.method === 'GET') {
      const scan = await scanAllAsync();
      const name = url.searchParams.get('project') || '';
      const projects = name ? scan.projects.filter((x) => x.name === name) : scan.projects;
      if (name && !projects.length) return json(res, 404, { error: 'unknown project' });
      return json(res, 200, {
        generatedAt: new Date().toISOString(),
        context: runtimeContext(),
        dispatcher: { path: P_DISPATCH, present: fs.existsSync(P_DISPATCH) },
        source: 'agent-dispatch worktree status files',
        runs: listRuns(projects)
      });
    }
    if (url.pathname === '/api/runs/log' && req.method === 'GET') {
      const scan = await scanAllAsync();
      const p = scan.projects.find((x) => x.name === url.searchParams.get('project'));
      if (!p) return json(res, 404, { error: 'unknown project' });
      const out = readRunLog(p.dir, url.searchParams.get('worktree'), { offset: url.searchParams.get('offset') });
      return json(res, out.ok ? 200 : 400, out);
    }
    if (url.pathname.startsWith('/api/projects/') && url.pathname.endsWith('/activity') && req.method === 'GET') {
      let name = '';
      try { name = decodeURIComponent(url.pathname.slice('/api/projects/'.length, -'/activity'.length)); } catch {}
      const scan = (await state()).scan;
      const p = scan.projects.find((x) => x.name === name);
      if (!p) return json(res, 404, { error: 'unknown project' });
      try { return json(res, 200, await projectActivityAsync(p)); }
      catch (e) { return json(res, 500, { error: String((e && e.message) || e) }); }
    }
    if (url.pathname === '/api/projects/audit' && req.method === 'GET') {
      try {
        return json(res, 200, await projectsAuditCache.get({ refresh: url.searchParams.get('refresh') === '1' }));
      } catch (e) {
        return json(res, 500, { ok: false, error: String((e && e.message) || e) });
      }
    }
    if (url.pathname.startsWith('/api/projects/') && url.pathname.endsWith('/fleet') && req.method === 'GET') {
      let name = '';
      try { name = decodeURIComponent(url.pathname.slice('/api/projects/'.length, -'/fleet'.length)); } catch {}
      const scan = await scanAllAsync();
      const p = scan.projects.find((x) => x.name === name);
      if (!p) return json(res, 404, { error: 'unknown project' });
      if (!p.hasFleet) return json(res, 404, { error: 'docs/agents/fleet.json missing', file: p.fleetPath, manifest: null });
      try {
        const manifest = JSON.parse(fs.readFileSync(p.fleetPath, 'utf8'));
        if (!manifest || !Array.isArray(manifest.lanes)) return json(res, 422, { error: 'fleet.json has no lanes array', file: p.fleetPath });
        return json(res, 200, { ok: true, file: p.fleetPath, manifest });
      } catch (e) {
        return json(res, 500, { error: 'cannot read fleet.json: ' + String((e && e.message) || e), file: p.fleetPath });
      }
    }
    if (url.pathname.startsWith('/api/projects/') && url.pathname.endsWith('/architect') && req.method === 'POST') {
      let name = '';
      try { name = decodeURIComponent(url.pathname.slice('/api/projects/'.length, -'/architect'.length)); } catch {}
      const scan = await scanAllAsync();
      const p = scan.projects.find((x) => x.name === name);
      if (!p) return json(res, 404, { error: 'unknown project' });
      const b = await body(req);
      try {
        const controller = b.controllerModel === 'fable' ? 'fable' : 'opus';
        const deep = b.mode === 'generator';
        const strategy = S.loadStrategy(scan);
        if (deep && !(strategy.projects[p.name] && strategy.projects[p.name].apply)) {
          return json(res, 400, { error: 'check the project in Projects first' });
        }
        const facts = projectFacts(p, strategy, scan, { deep });
        const plan = b.apply
          ? (b.plan ? normalizePlan(b.plan, facts, 'claude') : (await planProject(p, strategy, scan, { controller, deep })).plan)
          : null;
        if (b.apply) {
          if (!plan) return json(res, 400, { error: 'no valid plan to apply' });
          const routing = validatePlan(plan, scan, strategy, p.name, { taskType: b.taskType || '' });
          if (!routing.ok) return json(res, 400, { error: 'routing rejected', routing });
          const cfg = strategy.projects[p.name] || { apply: true, agents: [], lanes: {} };
          cfg.apply = true;
          cfg.controller = { model: controller, fallback: controller === 'opus' ? 'fable' : 'opus' };
          cfg.agents = plan.agents.map((a) => a.id);
          cfg.lanes = {};
          for (const a of plan.agents) cfg.lanes[a.id] = { model: a.model, fallback: a.fallback || [], effort: a.effort, reason: a.reason };
          strategy.projects[p.name] = cfg;
          S.saveStrategy(strategy);
          const full = S.buildPlan(strategy, scan);
          const written = S.applyPlan(full, { confirm: true });
          cache = { at: 0, value: null };
          return json(res, 200, { ok: true, applied: true, plan, routing, controllerModel: controller, written: written.written, orca: 'fleet.json updated' });
        }
        const out = await planProject(p, strategy, scan, { controller, deep });
        const routing = validatePlan(out.plan, scan, strategy, p.name, { taskType: b.taskType || '' });
        return json(res, 200, { ok: true, plan: out.plan, routing, source: out.source, mode: deep ? 'generator' : 'layout', controllerModel: out.controllerModel, controllerFallback: out.controllerFallback });
      } catch (e) {
        return json(res, 500, { error: String((e && e.message) || e) });
      }
    }
    if (url.pathname.startsWith('/api/projects/') && url.pathname.endsWith('/deploy') && req.method === 'POST') {
      let name = '';
      try { name = decodeURIComponent(url.pathname.slice('/api/projects/'.length, -'/deploy'.length)); } catch {}
      const scan = await scanAllAsync();
      const p = scan.projects.find((x) => x.name === name);
      if (!p) return json(res, 404, { error: 'unknown project' });
      const b = await body(req);
      try {
        const strategy = S.loadStrategy(scan);
        const cfg = strategy.projects[p.name] || {};
        if (!cfg.apply) return json(res, 400, { error: 'check the project in Projects first' });
        const controller = b.controllerModel === 'fable' ? 'fable' : 'opus';
        const facts = projectFacts(p, strategy, scan);
        const plan = normalizePlan(b.plan, facts, 'claude');
        if (!plan) return json(res, 400, { error: 'no valid plan to deploy' });
        const routing = validatePlan(plan, scan, strategy, p.name, { taskType: b.taskType || '' });
        if (!routing.ok) return json(res, 400, { error: 'routing rejected', routing });
        cfg.agents = plan.agents.map((a) => a.id);
        cfg.lanes = {};
        for (const a of plan.agents) cfg.lanes[a.id] = { model: a.model, fallback: a.fallback || [], effort: a.effort, reason: a.reason };
        cfg.controller = { model: controller, fallback: controller === 'opus' ? 'fable' : 'opus' };
        strategy.projects[p.name] = cfg;
        S.saveStrategy(strategy);
        const full = S.buildPlan(strategy, scan);
        const written = S.applyPlan(full, { confirm: true });
        const deployed = deployToOrca(p, plan);
        cache = { at: 0, value: null };
        return json(res, 200, { ok: true, applied: true, deployed, routing, written: written.written, orca: 'worker-start requested' });
      } catch (e) {
        return json(res, 500, { error: String((e && e.message) || e) });
      }
    }
    if (url.pathname === '/api/routing/check' && req.method === 'POST') {
      const b = await body(req);
      const scan = await scanAllAsync();
      const p = scan.projects.find((x) => x.name === b.project);
      if (!p) return json(res, 404, { error: 'unknown project' });
      const strategy = S.loadStrategy(scan);
      const facts = projectFacts(p, strategy, scan);
      const plan = normalizePlan(b.plan, facts, 'claude');
      if (!plan) return json(res, 400, { error: 'no valid plan' });
      return json(res, 200, validatePlan(plan, scan, strategy, p.name, { taskType: b.taskType || '' }));
    }
    if (url.pathname === '/api/third-party' && req.method === 'GET') {
      return json(res, 200, thirdPartyPayload());
    }
    if ((url.pathname === '/api/tools' && req.method === 'GET') ||
        (url.pathname === '/api/tools/override' && req.method === 'POST')) {
      const write = req.method === 'POST';
      const input = write ? await body(req) : Object.fromEntries(url.searchParams);
      // Project lookup only needs names/paths; share the cached scan instead
      // of rescanning the machine (same root cause as the provider routes:
      // a fresh scan here can wait ~5s on hanging CLI model listings).
      const scan = (await state()).scan;
      const project = scan.projects.find((p) => p.name === input.project);
      if (!project) return json(res, 400, { error: 'unknown project' });
      if (!AGENTS.some((a) => a.id === input.agent)) return json(res, 400, { error: 'unknown agent' });
      if (write && !TOOL_CATALOG.some((t) => t.id === input.tool)) return json(res, 400, { error: 'unknown tool' });
      if (write && input.enabled !== null && typeof input.enabled !== 'boolean') {
        return json(res, 400, { error: 'enabled must be a boolean or null (inherit)' });
      }
      const config = readTools();
      if (write) {
        config.projects = Object.assign(Object.create(null), config.projects);
        const settings = config.projects[project.name] ||= {};
        settings.agentOverrides ||= {};
        const overrides = settings.agentOverrides[input.agent] ||= {};
        if (input.enabled === null) delete overrides[input.tool];
        else overrides[input.tool] = input.enabled;
        fs.mkdirSync(STATE_DIR, { recursive: true });
        backupFile(toolsFile);
        const temporary = toolsFile + '.tmp';
        fs.writeFileSync(temporary, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
        fs.renameSync(temporary, toolsFile);
      }
      return json(res, 200, toolsPayload(project, input.agent, config));
    }
    if (url.pathname === '/api/tooling' && req.method === 'POST') {
      const b = await body(req);
      if (b.apply === true && b.acceptThirdParty !== true) {
        return json(res, 428, {
          error: 'third-party consent required',
          hint: 'Review the tools and licences, then retry with acceptThirdParty: true.',
          thirdParty: thirdPartyPayload()
        });
      }
      const scan = await scanAllAsync();
      const wanted = b.project === 'all' ? scan.projects.map((p) => p.name) : [String(b.project || '')];
      const targets = scan.projects.filter((p) => wanted.includes(p.name));
      if (!targets.length) return json(res, 400, { error: 'unknown project' });
      const results = [];
      for (const p of targets) {
        try {
          const r = toolingApply({ dir: p.dir, apply: b.apply === true });
          results.push({
            project: p.name, ok: r.ok, applied: r.applied, status: r.status,
            trimmed: !!r.trimmed, backups: r.backups, error: r.error || '',
            commands: r.results.map((x) => ({ cmd: x.cmd, exit: x.status, stdout: (x.stdout || '').slice(-500), error: (x.stderr || '').slice(-500) }))
          });
        } catch (e) {
          results.push({ project: p.name, ok: false, error: String((e && e.message) || e) });
        }
      }
      let mcp = null;
      if (b.mcp !== false) {
        try {
          const plan = planMcpRegistration();
          if (b.apply === true) {
            const out = applyMcpRegistration(plan);
            const adds = out.results.filter((r) => r.action === 'add');
            mcp = {
              ok: !!out.command && adds.every((r) => r.applied),
              command: out.command,
              results: adds.map((r) => ({
                agent: r.id, applied: !!r.applied, cmd: r.cmd || r.file || '',
                status: r.status ?? null, error: String(r.error || r.stderr || '').slice(-300)
              }))
            };
          } else {
            mcp = { ok: true, command: plan.command, plan: plan.actions };
          }
        } catch (e) { mcp = { ok: false, error: String((e && e.message) || e) }; }
      }
      cache = { at: 0, value: null };
      return json(res, 200, { ok: results.every((x) => x.ok) && (!mcp || mcp.ok !== false), results, mcp });
    }
    if (url.pathname === '/api/scaffold' && req.method === 'POST') {
      const b = await body(req);
      try {
        const st = S.loadStrategy(await scanAllAsync());
        const out = scaffold({ name: b.name, stack: b.stack, root: b.root, git: b.git !== false, lanes: b.lanes || [], strategy: st });
        S.saveStrategy(st);
        cache = { at: 0, value: null };
        return json(res, 200, { ok: true, ...out, stacks: scaffoldStacks });
      } catch (e) { return json(res, 400, { error: String((e && e.message) || e) }); }
    }
    // Projects → Rescan docs: preview/apply only the checked projects and only
    // the document set; setup hooks and brief templates are not touched.
    if (url.pathname === '/api/projects/rescan' && req.method === 'POST') {
      const b = await body(req);
      const scan = await scanAllAsync();
      const st = S.loadStrategy(scan);
      const names = [...new Set((Array.isArray(b.projects) ? b.projects : [])
        .filter((x) => typeof x === 'string')
        .map((x) => x.trim())
        .filter(Boolean))].slice(0, 50);
      if (!names.length) return json(res, 400, { error: 'select at least one checked project' });
      const results = [];
      for (const name of names) {
        const cfg = st.projects[name];
        if (!cfg || cfg.apply !== true) {
          results.push({ project: name, error: 'project is not checked' });
          continue;
        }
        try {
          const plan = bootstrapPlan({ project: name, strategy: st, scan, docsOnly: true });
          const preview = { ...plan, entries: plan.entries.map(({ content, append, ...e }) => e) };
          if (b.apply === true) {
            const out = bootstrapApply(plan);
            results.push({ project: name, applied: true, plan: preview, written: out.written });
          } else {
            results.push({ project: name, applied: false, plan: preview });
          }
        } catch (e) {
          results.push({ project: name, error: String((e && e.message) || e) });
        }
      }
      if (b.apply === true) cache = { at: 0, value: null };
      return json(res, 200, { ok: !results.some((r) => r.error), applied: b.apply === true, results });
    }
    if (url.pathname === '/api/bootstrap' && req.method === 'POST') {
      const b = await body(req);
      try {
        const scan = await scanAllAsync();
        const st = S.loadStrategy(scan);
        const plan = bootstrapPlan({ project: b.project, strategy: st, scan });
        if (b.apply === true) {
          const out = bootstrapApply(plan);
          cache = { at: 0, value: null };
          return json(res, 200, { ...out, plan });
        }
        return json(res, 200, { applied: false, plan });
      } catch (e) { return json(res, 400, { error: String((e && e.message) || e) }); }
    }
    if (url.pathname === '/api/agents/discover' && req.method === 'POST') {
      const b = await body(req);
      try {
        const candidates = discoverAgents();
        if (b.apply !== true) return json(res, 200, { ok: true, applied: false, candidates });
        const wanted = Array.isArray(b.ids) ? new Set(b.ids) : null;
        const added = [];
        const errors = [];
        const research = [];
        for (const c of candidates) {
          if (wanted && !wanted.has(c.id)) continue;
          let next = c;
          try {
            const got = await researchCandidate(c);
            if (got.headless) {
              // runTemplate resolves curated argv directly. Registry tokens have their own validation.
              const { run, ...headless } = got.headless;
              next = { ...c, headless };
            }
            research.push({ id: c.id, ...got.research });
            next = { ...next, research: got.research };
          } catch (e) {
            research.push({ id: c.id, status: 'unverified', source: 'none', error: String((e && e.message) || e) });
          }
          try { added.push(addAgent(next).id); }
          catch (e) { errors.push({ id: c.id, error: String((e && e.message) || e) }); }
        }
        if (added.length) cache = { at: 0, value: null };
        return json(res, 200, { ok: errors.length === 0, applied: true, candidates, added, errors, research });
      } catch (e) { return json(res, 400, { error: String((e && e.message) || e) }); }
    }
    if (url.pathname === '/api/agents' && req.method === 'POST') {
      const b = await body(req);
      try {
        if (b.action === 'remove') {
          const ids = removeAgent(b.id);
          const st = S.loadStrategy(await scanAllAsync());
          st.agents = st.agents.filter((a) => a.id !== b.id);
          for (const p of Object.values(st.projects)) p.agents = (p.agents || []).filter((x) => x !== b.id);
          S.saveStrategy(st);
          cache = { at: 0, value: null };
          return json(res, 200, { ok: true, removed: b.id, agents: ids });
        }
        const added = addAgent(b);
        cache = { at: 0, value: null };
        return json(res, 200, { ok: true, added, agents: AGENTS.map((a) => a.id) });
      } catch (e) { return json(res, 400, { error: String((e && e.message) || e) }); }
    }
    if (url.pathname.startsWith('/api/agents/') && url.pathname.endsWith('/verify') && req.method === 'POST') {
      let id = '';
      try { id = decodeURIComponent(url.pathname.slice('/api/agents/'.length, -'/verify'.length)); } catch {}
      const live = (await body(req))?.live === true;
      const scan = await scanAllAsync();
      const a = scan.agents.find((x) => x.id === id);
      if (!a) {
        const inStrategy = !!S.loadStrategy(scan).agents.find((x) => x.id === id);
        return json(res, 404, {
          error: `agent "${id}" is not in data/agents.json`,
          hint: inStrategy
            ? 'It exists in strategy data but not the roster. Refresh Fleet and register it with Scan & register.'
            : 'Refresh Fleet; if this is a scanned candidate, register it first.'
        });
      }
      try {
        const strategy = S.loadStrategy(scan);
        const sa = strategy.agents.find((x) => x.id === id) || {};
        if (!live) return json(res, 200, verifyAgent(a, { strategy: sa }));
        const registered = byId(id);
        const result = await verifyAgentLive(a, sa);
        if (byId(id) !== registered) return json(res, 409, { error: 'agent registration changed during the live test' });
        const check = result.checks.find((c) => c.id === 'live');
        recordHeadlessTest(id, { ok: check.status === 'pass', at: result.checkedAt, output: check.output });
        cache = { at: 0, value: null };
        return json(res, 200, result);
      } catch (e) {
        console.error('verify failed', id, e && e.stack || e);
        return json(res, 500, { error: String((e && e.message) || e) });
      }
    }
    if (url.pathname === '/api/agents/probe' && req.method === 'POST') {
      const b = await body(req);
      return json(res, 200, probeBin(String(b.bin || '')));
    }
    if (url.pathname === '/api/keys/aa' && req.method === 'GET') {
      return json(res, 200, { ok: true, key: AA.aaKeyInfo() });
    }
    if (url.pathname === '/api/keys/aa' && req.method === 'POST') {
      const b = await body(req);
      try {
        if (b.action === 'remove') {
          const removed = AA.removeAaKey();
          cache = { at: 0, value: null };
          return json(res, 200, { ok: true, ...removed, key: AA.aaKeyInfo() });
        }
        const key = String(b.key || '').trim();
        if (!key) return json(res, 400, { error: 'key is required' });
        let test = null;
        if (b.test !== false) {
          test = await AA.testAaKey(key);
          if (!test.ok) return json(res, 400, { error: 'key test failed', detail: test, key: AA.aaKeyInfo() });
        }
        const saved = AA.saveAaKey(key);
        cache = { at: 0, value: null };
        return json(res, 200, { ok: true, saved, test, key: AA.aaKeyInfo() });
      } catch (e) {
        return json(res, 400, { error: String((e && e.message) || e) });
      }
    }
    if (url.pathname === '/api/openrouter/key' && req.method === 'POST') {
      const b = await body(req);
      try {
        if (b.action === 'remove') { OR.removeKey(); cache = { at: 0, value: null }; return json(res, 200, { ok: true, removed: true, key: OR.keyInfo() }); }
        const saved = OR.saveKey(b.key);
        await OR.refreshCredits().catch(() => {});
        cache = { at: 0, value: null };
        return json(res, 200, { ok: true, ...saved, key: OR.keyInfo(), credits: OR.creditsCache() });
      } catch (e) { return json(res, 400, { error: String((e && e.message) || e) }); }
    }
    if (url.pathname === '/api/openrouter/refresh' && req.method === 'POST') {
      const [m, c] = await Promise.allSettled([OR.refreshModels(), OR.refreshCredits()]);
      cache = { at: 0, value: null };
      return json(res, 200, {
        models: m.status === 'fulfilled' ? { count: m.value.count, free: m.value.free } : { error: String(m.reason && m.reason.message || m.reason) },
        credits: c.status === 'fulfilled' ? c.value : { ok: false, error: String(c.reason && c.reason.message || c.reason) }
      });
    }
    // These routes share the handler's token/loopback authorization gate.
    if (['/api/setup', '/api/geo'].includes(url.pathname) && req.method === 'GET') {
      const current = await state();
      const target = PR.resolveTarget(current.strategy);
      const registry = PR.loadProviders();
      const bindings = current.strategy.agents.map((agent) => {
        const binding = PR.resolveBinding(current.strategy, agent.id);
        return { agent: agent.id, provider: binding.providerId || 'native',
          mode: binding.mode, model: binding.modelId || agent.model || null,
          fallback: binding.fallback, target: target.id };
      });
      const geo = buildGeoSnapshot({ providers: registry.providers, bindings, host: { hostname: os.hostname() }, observations: readFleetObservations() });
      if (url.pathname === '/api/geo') return json(res, 200, geo);
      const preview = PA.plan({ targets: [target], agents: current.strategy.agents,
        bindings: current.strategy.bindings || [] });
      return json(res, 200, { ok: true, ...current.providers,
        providers: current.providers.providers.map((provider) => ({ ...provider,
          agents: bindings.filter((b) => b.provider === provider.id || b.fallback.includes(provider.id)).map((b) => b.agent),
          credentials: [{ target: target.id, account: target.account, ...provider.credential }] })),
        models: registry.models || [], targets: [target], bindings, geo,
        capabilities: current.capabilities || null,
        summary: { drift: current.summary.drift, pending: preview.pending,
          changes: preview.targets.reduce((n, t) => n + t.changes.length, 0), findings: preview.findings } });
    }
    if (req.method === 'POST' && ['/api/providers/plan', '/api/providers/apply', '/api/providers/verify'].includes(url.pathname)) {
      const b = await body(req);
      // Read-only preview/verify work shares the server's cached scan; the
      // apply path below drops the cache exactly as before.
      const { scan, strategy } = await state();
      const target = PR.resolveTarget(strategy);
      if (url.pathname === '/api/providers/verify') {
        const agent = strategy.agents.find((a) => a.id === b.agent);
        if (!agent) return json(res, 400, { error: 'unknown agent' });
        return json(res, 200, await PA.verify(agent, target));
      }
      // Never accept client-supplied targets, paths, rendered files or force.
      const preview = PA.plan({ targets: [target], agents: strategy.agents, bindings: strategy.bindings || [] });
      if (url.pathname === '/api/providers/plan') {
        // Do not expose before/after config text, which may contain credentials.
        return json(res, 200, { targets: preview.targets.map((t) => ({ target: t.target.id,
          changes: t.changes.map((c) => ({ file: c.file, agent: c.agent })), skipped: t.skipped })),
          pending: preview.pending, findings: preview.findings });
      }
      if (b.confirm !== true) return json(res, 400, { error: 'apply requires confirm: true' });
      if (preview.findings.length) return json(res, 409, { error: 'resolve plan findings before applying', findings: preview.findings });
      const result = PA.apply(preview, { yes: true });
      cache = { at: 0, value: null };
      return json(res, 200, result);
    }
    if (url.pathname === '/api/providers' && req.method === 'GET') {
      return json(res, 200, { ok: true, ...(await state()).providers });
    }
    if (req.method === 'POST' && PR.providerRouteId(url.pathname, 'compatible-agents') !== null) {
      const id = PR.providerRouteId(url.pathname, 'compatible-agents');
      const provider = PR.providerById(id);
      if (!provider) return json(res, 404, { error: `provider not registered: ${id}` });
      const b = await body(req);
      // Share the server's cached scan/strategy/providers instead of
      // rescanning the machine on every compatible-agents call.
      const current = await state();
      const scan = current.scan;
      const strategy = current.strategy;
      const pstate = current.providers;
      const ids = [...new Set([...scan.agents.map((a) => a.id), ...Object.keys(ADAPTERS)])];
      const rows = ids.map((agentId) => {
        const seen = scan.agents.find((a) => a.id === agentId);
        const check = canBind(agentId, provider);
        const binding = pstate.bindings.find((b) => b.agent === agentId);
        const currentProvider = binding?.provider || 'native';
        return { agent: agentId, label: check.adapter?.label || agentId, ready: !!seen?.ready,
          dispatchable: seen?.id ? seen.dispatchable !== false : false,
          supported: check.ok, experimental: !!check.experimental, writes: check.adapter?.writes || null,
          note: check.adapter?.note || check.reason || null, currentProvider,
          currentModel: binding?.model || seen?.model?.value || null,
          alreadyAssignedHere: currentProvider === provider.id,
          alreadyAssignedElsewhere: Boolean(currentProvider && currentProvider !== 'native' && currentProvider !== provider.id), context7: null };
      });
      if (b.research === true) await Promise.all(rows.filter((r) => !r.supported).map(async (row) => {
        const seen = scan.agents.find((a) => a.id === row.agent);
        row.context7 = await researchProviderSupport(seen || { id: row.agent, bin: row.agent }, provider);
      }));
      let jev = null;
      if (b.jev === true) {
        try {
          const compatible = rows.filter((r) => r.supported);
          const result = await checkDecision({ task: `Assess provider configuration suitability for ${provider.id}`,
            decision: `Bind ${provider.kind} using the local adapters for: ${compatible.map((r) => r.agent).join(', ')}`,
            candidates: compatible.map((r) => r.agent), evidence: { candidates: compatible } }, profileJevOptions(RC.loadRoles()));
          jev = { outcome: result.ok ? result.verdict : 'unavailable',
            detail: result.reasons?.join('; ') || result.hint || result.error || 'No suitability verdict', via: 'jev' };
        } catch (e) { jev = { outcome: 'unavailable', detail: String(e?.message || e), via: 'jev' }; }
      }
      return json(res, 200, { ok: true, provider, agents: rows, jev });
    }
    if (req.method === 'POST' && url.pathname === '/api/providers/assign-batch') {
      const b = await body(req);
      const provider = PR.providerById(b.providerId);
      if (!provider) return json(res, 404, { error: `provider not registered: ${b.providerId}` });
      const assignments = b.assignments || [];
      if (!Array.isArray(assignments) || !assignments.length) return json(res, 400, { error: 'assignments must be a nonempty array' });
      // Validate against the shared cached scan; the save below drops the
      // cache exactly as before, and the response reuses the saved strategy.
      const current = await state();
      const scan = current.scan;
      let strategy = current.strategy;
      try {
        // Validate the entire batch before saving any of it.
        for (const row of assignments) {
          if (!row || typeof row !== 'object') throw new Error('invalid assignment');
          strategy = PR.bindProvider(strategy, { agent: row.agent, provider: provider.id,
            model: row.model || '', fallback: row.fallback || [] }).strategy;
        }
        S.saveStrategy(strategy);
        cache = { at: 0, value: null };
        let applied = null;
        if (b.applyNow !== false) {
          const plan = S.buildPlan(strategy, scan);
          // buildPlan updates existing login files. Fresh accounts also need
          // an entry point to the same generated environment as dispatch.
          const envPath = "'" + ENV_FILE.replace(/'/g, "'\\''") + "'";
          for (const file of [PROFILE, BASHRC]) {
            if (!fs.existsSync(file)) plan.changes.push({ target: 'env', kind: 'dotfile', file, before: '',
              after: `# agent2mind environment\nif [ -r ${envPath} ]; then . ${envPath}; fi\n` });
          }
          applied = S.applyPlan(plan, { confirm: true });
        }
        // Rebuild the shared cache from the same scan (the saved strategy is
        // reloaded from disk) so the next provider call stays cache-fast.
        return json(res, 200, { ok: true, providerId: provider.id, bound: assignments.map((r) => r.agent),
          applied, providers: (await buildState(scan)).providers });
      } catch (e) { return json(res, 400, { error: String(e?.message || e) }); }
    }
    if (req.method === 'POST' && PR.providerRouteId(url.pathname, 'discover') !== null) {
      const id = PR.providerRouteId(url.pathname, 'discover');
      const b = await body(req);
      const provider = ensureProvider(id, b.provider);
      if (!provider) { const known = PR.loadProviders().providers.map((p) => p.id); return json(res, 404, { error: `provider not registered: ${id}`, hint: known.length ? `registered: ${known.join(', ')}` : 'no providers registered yet; use Register provider' }); }
      const key = PV.readProviderKey(provider.id, { envKey: providerEnvKey(provider) });
      if (!key) return json(res, 400, { error: `provider ${provider.id} has no stored key; save the key first` });
      try {
        const out = await PD.discoverProviderModels(provider, key);
        if (!out.ok) return json(res, 400, { error: 'model discovery failed', detail: out });
        const updated = PR.updateProvider(provider.id, { models: out.models });
        cache = { at: 0, value: null };
        return json(res, 200, { ok: true, ...out, provider: updated, providers: (await buildState(await scanAllAsync())).providers });
      } catch (e) {
        return json(res, 400, { error: String((e && e.message) || e) });
      }
    }
    if (url.pathname === '/api/providers/validate' && req.method === 'POST') {
      const b = await body(req);
      const errors = PR.validateProvider(b.provider);
      if (errors.length) return json(res, 400, { ok: false, error: errors.join('; ') });
      const candidate = PR.normalizeProvider(b.provider);
      const key = String(b.key || '').trim() || PV.readProviderKey(candidate.id, { envKey: providerEnvKey(candidate) }) || '';
      const validation = await PV.validateProviderRegistration(candidate, { key, method: b.method || candidate.registrationMethod || 'api-key' });
      let discovery = null;
      if (validation.ok && (key || ['azure-cli', 'none'].includes(candidate.auth.mode))) {
        try { discovery = await PD.discoverProviderModels(candidate, key); }
        catch { discovery = { ok: false, error: 'Model discovery unavailable for this authentication mode; enter models manually.' }; }
      }
      return json(res, validation.ok ? 200 : 400, { ...validation, validation, models: discovery?.models || [], discovery });
    }
    if (url.pathname === '/api/providers/discover' && req.method === 'POST') {
      const b = await body(req);
      try {
        const out = await PD.discoverProviderModels(b.provider || {}, b.key || '');
        if (!out.ok) return json(res, 400, { error: 'model discovery failed', detail: out });
        return json(res, 200, { ok: true, ...out });
      } catch (e) {
        return json(res, 400, { error: String((e && e.message) || e) });
      }
    }
    if (url.pathname === '/api/providers' && req.method === 'POST') {
      const b = await body(req);
      try {
        let out;
        if (b.action === 'remove') {
          // A destructive action must echo the id back. This also neutralises a
          // stale cached card whose old "x" button only sent {action,id}.
          if (b.confirm !== b.id) return json(res, 400, { error: 'remove requires confirm equal to the provider id' });
          out = { providers: PR.removeProvider(b.id) };
          const key = PV.removeProviderKey(b.id);
          out.keyRemoved = key.removed;
          const unbound = PR.unbindProvider((await state()).strategy, b.id);
          if (unbound.changed) S.saveStrategy(unbound.strategy);
        } else if (b.action === 'bind') {
          const bound = PR.bindProvider((await state()).strategy, {
            agent: b.agent, provider: b.provider, fallback: b.fallback, model: b.model
          });
          S.saveStrategy(bound.strategy);
          out = { bound: { agent: b.agent, provider: bound.provider ? bound.provider.id : 'native', fallback: bound.fallback.map((p) => p.id), model: bound.model } };
        } else {
          const candidate = b.action === 'update'
            ? PR.normalizeProvider({ ...PR.providerById(b.id), ...b.provider, id: b.id })
            : PR.normalizeProvider(b.provider || {});
          delete candidate.validation;
          if (b.validate === true) {
            candidate.validation = await PV.validateProviderRegistration(candidate, { key: b.key || '', method: candidate.registrationMethod || 'api-key' });
            if (!candidate.validation.ok) return json(res, 400, { error: candidate.validation.detail });
          }
          out = { provider: b.action === 'update' ? PR.updateProvider(b.id, { ...candidate, region: candidate.region ?? '', geo: candidate.geo ?? null }) : PR.addProvider(candidate) };
        }
        cache = { at: 0, value: null };
        return json(res, 200, { ok: true, ...out, providers: (await buildState(await scanAllAsync())).providers });
      } catch (e) {
        return json(res, e && e.status ? e.status : 400, { error: String((e && e.message) || e) });
      }
    }
    if (req.method === 'POST' && PR.providerRouteId(url.pathname, 'key') !== null) {
      const id = PR.providerRouteId(url.pathname, 'key');
      const b = await body(req);
      const provider = ensureProvider(id, b.provider);
      if (!provider) { const known = PR.loadProviders().providers.map((p) => p.id); return json(res, 404, { error: `provider not registered: ${id}`, hint: known.length ? `registered: ${known.join(', ')}` : 'no providers registered yet; use Register provider' }); }
      try {
        if (b.action === 'remove') {
          const removed = PV.removeProviderKey(provider.id);
          PR.updateProvider(provider.id, { validation: undefined });
          cache = { at: 0, value: null };
          return json(res, 200, { ok: true, ...removed, key: PV.providerKeyInfo(provider.id, { kind: provider.kind, envKey: providerEnvKey(provider) }) });
        }
        const key = String(b.key || '').trim();
        if (!key) return json(res, 400, { error: 'key is required' });
        let test = null;
        // Tencent (CodeBuddy Pro / Token Plan) keys are stored for the codebuddy CLI and never sent to an endpoint (T33).
        const noProbe = PV.neverProbed(provider.kind);
        if (b.test !== false && !noProbe) {
          test = await PV.testProviderCredential(provider, key);
          if (!test.ok && b.force !== true) {
            return json(res, 400, { error: 'key test failed', detail: test, key: PV.providerKeyInfo(provider.id, { kind: provider.kind, envKey: providerEnvKey(provider) }) });
          }
        }
        const saved = PV.saveProviderKey(provider.id, key);
        PR.updateProvider(provider.id, { validation: { ok: test?.ok === true, status: test?.ok ? 'accepted' : 'unverified', method: provider.registrationMethod || 'api-key', validatedAt: new Date().toISOString(), detail: test?.ok ? 'Credential and endpoint validated' : noProbe ? 'Key stored for the codebuddy CLI; not tested against an endpoint (Tencent Token Plan terms)' : 'Key saved without successful live validation' } });
        cache = { at: 0, value: null };
        return json(res, 200, { ok: true, saved, test, key: PV.providerKeyInfo(provider.id, { kind: provider.kind, envKey: providerEnvKey(provider) }) });
      } catch (e) {
        return json(res, 400, { error: String((e && e.message) || e) });
      }
    }
    if (req.method === 'POST' && PR.providerRouteId(url.pathname, 'test') !== null) {
      const id = PR.providerRouteId(url.pathname, 'test');
      const b = await body(req);
      const provider = ensureProvider(id, b.provider);
      if (!provider) { const known = PR.loadProviders().providers.map((p) => p.id); return json(res, 404, { error: `provider not registered: ${id}`, hint: known.length ? `registered: ${known.join(', ')}` : 'no providers registered yet; use Register provider' }); }
      const key = PV.readProviderKey(provider.id, { envKey: providerEnvKey(provider) });
      const test = await PV.validateProviderRegistration(provider, { key: key || '', method: provider.registrationMethod || (provider.auth?.mode === 'azure-cli' ? 'cli' : 'api-key') });
      PR.updateProvider(provider.id, { validation: test });
      cache = { at: 0, value: null };
      return json(res, test.ok ? 200 : 400, { ok: test.ok, test, key: PV.providerKeyInfo(provider.id, { kind: provider.kind, envKey: providerEnvKey(provider) }) });
    }
    if (url.pathname === '/api/service' && req.method === 'GET') {
      return json(res, 200, { ok: true, ...SVC.serviceStatus(), setup: SVC.serviceSetup() });
    }
    if (url.pathname === '/api/version' && req.method === 'GET') {
      const b = BUILD();
      return json(res, 200, { ok: true, ...b, label: buildLabel(b) });
    }
    if (url.pathname === '/api/admin/actions' && req.method === 'GET') {
      return json(res, 200, { ok: true, account: ADMIN.account.user, hermesHome: ADMIN.account.hermesHome, actions: ADMIN.list() });
    }
    if (url.pathname === '/api/admin/run' && req.method === 'POST') {
      const b = await body(req);
      // Only these three fields are read; any command, path or argument is ignored.
      const out = ADMIN.run(String(b.action || ''), { confirm: b.confirm === true, previewToken: typeof b.previewToken === 'string' ? b.previewToken : null });
      return json(res, out.ok ? 200 : (out.status || 400), out);
    }
    if (url.pathname === '/api/service/restart' && req.method === 'POST') {
      const status = SVC.serviceStatus();
      if (!status.canRestart) {
        return json(res, 412, {
          error: 'the one-time restart trigger is not installed or not active',
          setup: SVC.serviceSetup(),
          service: status
        });
      }
      try {
        const out = SVC.requestRestart();
        return json(res, 200, { ...out, service: status });
      } catch (e) {
        return json(res, 500, { error: String((e && e.message) || e) });
      }
    }
    if (url.pathname === '/api/export') {
      const st = await state();
      res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8' });
      return res.end(S.exportMarkdown(st.strategy, st.scan, st.health, st.spend, st.gate));
    }
    // static
    let rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    const file = path.join(PUBLIC, path.normalize(rel));
    if (!file.startsWith(PUBLIC)) return json(res, 403, { error: 'forbidden' });
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
      return res.end(fs.readFileSync(file));
    }
    json(res, 404, { error: 'not found' });
  } catch (e) {
    json(res, e && e.status ? e.status : 500, { error: String(e && e.message || e) });
  }
});

async function refreshOpenRouterOnStartup() {
  for (const [label, fn] of [['models', OR.refreshModels], ['credits', OR.refreshCredits]]) {
    try { await fn(); } catch (e) { console.log('  openrouter ' + label + ': ' + (e && e.message || e)); }
  }
}

setInterval(() => { safeRefreshCapabilities().then(registryTick); }, 60000).unref();

// Background observations only; request handlers never wait on geo lookup work.
if (process.env.A2M_GEO_REFRESH !== 'off' && !TEST_SERVER) {
  const refreshGeo = () => refreshGeoCache({ providers: PR.loadProviders().providers, host: { hostname: os.hostname() }, edgeFetchImpl: globalThis.fetch }).catch(() => {});
  refreshGeo();
  setInterval(refreshGeo, 900_000).unref();
}

server.listen(PORT, HOST, async () => {
  const shown = HOST === '0.0.0.0' ? '<this-host>' : HOST;
  console.log('agent2mind  http://' + shown + ':' + server.address().port + (TOKEN ? '  (token required)' : '  (loopback only, no token)'));
  refreshOpenRouterOnStartup();
  let st;
  try { st = await state(); } catch { return; }
  console.log(`  home      ${st.scan.home}`);
  console.log(`  agents    ${st.summary.ready}/${st.summary.agents} ready`);
  console.log(`  projects  ${st.summary.projects} (${st.summary.applied} with this strategy applied)`);
  console.log(`  history   ${st.summary.dispatches} dispatches logged`);
  if (!st.scan.agentHomeWritable) console.log('  WARN      agent home is read-only here: dashboard will be preview-only');
});
