import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import * as P from './paths.mjs';
import { redactSecrets } from './strategy.mjs';
import { PLAN_STATE_LABELS, PLAN_TONES, ORCHESTRATOR_PLAN_LABELS, HERMES_PLAN_LABELS } from './plan.mjs';

// Coordination records are edges of the orchestration graph, not worker runs.
//
//   objective.submitted ──▶ hermes.acknowledged ──▶ jev.check.requested
//        │                                             │
//        └──────────── dispatch.requested ◀── assignment.authorized
//                              │
//                       dispatch.acknowledged ──▶ result.reported
//
// A worker task can start without any of these events (the dispatcher is not
// instrumented at that boundary), and an objective can be sent before a task
// exists. That is why coordination records have their own correlated identity
// and are not guesses derived from a task list.
//
// Records are append-only JSONL. The coordinator account writes a private log
// plus a shared mirror the orca service can read; the service writes its own
// log. Nothing here mutates a worker, dispatches work or accepts a result.

export const SCHEMA_VERSION = 1;

export const EVENT_TYPES = Object.freeze([
  'objective.submitted',
  'objective.proposed',
  'objective.proposal.decided',
  'objective.cancel.requested',
  'hermes.acknowledged',
  'assessment.local.checked',
  'evidence.requested',
  'evidence.received',
  'evidence.unavailable',
  'assessment.blocked',
  'jev.check.requested',
  'jev.check.completed',
  'jev.check.failed',
  'assignment.verified',
  'assignment.authorized',
  'assignment.rejected',
  'dispatch.requested',
  'dispatch.acknowledged',
  'dispatch.failed',
  'handoff.received',
  'worker.done',
  'result.reported',
  'orchestrator.decision',
  'plan.preparation',
  'plan.drafted',
  'plan.submitted',
  'plan.validated',
  'plan.decision.reviewed',
  'plan.authorized',
  'plan.amended',
  'plan.task.dispatched',
  'plan.task.verifying',
  'plan.task.accepted',
  'plan.task.failed',
  'plan.accepted',
  'plan.cancelled',
  'notification',
  'supervision.report'
]);

const TYPE_SET = new Set(EVENT_TYPES);
const COORDINATION_TYPES = new Set(EVENT_TYPES);
const HANDOFF_TYPES = new Set(EVENT_TYPES.filter((type) => type !== 'notification' && type !== 'supervision.report' && !type.startsWith('plan.')));
const DEFAULT_STALE = Object.freeze({
  ackMs: 2 * 60 * 1000,
  checkMs: 2 * 60 * 1000,
  dispatchMs: 2 * 60 * 1000,
  decisionMs: 5 * 60 * 1000,
  activeMs: 10 * 60 * 1000
});
const MAX_EVENTS = 2000;
const MAX_RETURNED = 500;

const text = (value, max = 4000) => (value == null ? '' : redactSecrets(String(value)).slice(0, max).trim());
const iso = (value, fallback = null) => {
  if (value == null || value === '') return fallback;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
};
const slug = (value, max = 60) => {
  const out = String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return out.slice(0, max) || 'objective';
};
const str = (value) => (value == null || value === '' ? null : String(value));
const list = (value) => (Array.isArray(value) ? value.map(String).filter(Boolean) : value == null || value === '' ? [] : [String(value)]);

export function defaultCoordinationLog() {
  return process.env.AGENT2MIND_COORDINATION_LOG || path.join(P.STATE_DIR, 'coordination.jsonl');
}

export function sharedCoordinationLog() {
  return process.env.AGENT2MIND_SHARED_COORDINATION_LOG || P.dataFile('coordination.jsonl');
}

// Cheap change detector for the live snapshot cache in src/server.mjs: one
// `dev:ino:size:mtimeMs` segment per log, from `fs.statSync`. No file content
// is read, so an unchanged log costs two stats instead of a full replay.
// A missing log (or a null path) contributes `-`.
export function coordinationSignature({ shared = sharedCoordinationLog(), file = defaultCoordinationLog() } = {}) {
  const segment = (target) => {
    if (!target) return '-';
    try {
      const stat = fs.statSync(path.resolve(target));
      return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}`;
    } catch { return '-'; }
  };
  return `${segment(shared)}|${segment(file)}`;
}

// Supervisor reports are persisted separately so an inbox read does not have
// to replay every coordination event. The service account may not be able to
// write the repo's shared mirror; the private state path is always tried.
export function coordinationInboxPath() {
  return process.env.AGENT2MIND_COORDINATION_INBOX || path.join(P.STATE_DIR, 'coordination-inbox.jsonl');
}

function append(file, event, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.appendFileSync(file, JSON.stringify(event) + '\n', { mode });
  try { fs.chmodSync(file, mode); } catch {}
}

export function appendCoordinationInbox(event, { file = coordinationInboxPath() } = {}) {
  try { append(file, event); return true; }
  catch { return false; /* the coordination log is authoritative */ }
}

const coordinationIndexes = new Map();
const fingerprint = (data) => createHash('sha256').update(data.subarray(-4096)).digest('hex');
const readRange = (fd, start, length) => {
  const data = Buffer.alloc(length);
  let bytesRead = 0;
  while (bytesRead < data.length) {
    const n = fs.readSync(fd, data, bytesRead, data.length - bytesRead, start + bytesRead);
    if (!n) break;
    bytesRead += n;
  }
  return data.subarray(0, bytesRead);
};
const readFingerprintWindow = (fd, end) => readRange(fd, Math.max(0, end - 4096), Math.min(end, 4096));

export function resetCoordinationCache() { coordinationIndexes.clear(); }

function readIndex(file, warnings) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const stat = fs.fstatSync(fd);
    if (stat.isDirectory()) throw Object.assign(new Error('path is a directory'), { code: 'EISDIR' });
    const snapshot = coordinationIndexes.get(file);
    const sameIdentity = snapshot && stat.dev === snapshot.dev && stat.ino === snapshot.ino;
    if (sameIdentity && stat.size === snapshot.size && stat.mtimeMs === snapshot.mtimeMs) return snapshot.entries;
    if (sameIdentity && stat.size === snapshot.size && stat.mtimeMs !== snapshot.mtimeMs) {
      const endFingerprint = fingerprint(readFingerprintWindow(fd, stat.size));
      if (endFingerprint === snapshot.endFingerprint) {
        coordinationIndexes.set(file, { ...snapshot, mtimeMs: stat.mtimeMs, endFingerprint });
        return snapshot.entries;
      }
      const data = readRange(fd, 0, stat.size);
      if (data.length !== stat.size) throw new Error('short read');
      const entries = [];
      let start = 0;
      for (let end; (end = data.indexOf(10, start)) !== -1; start = end + 1) {
        const line = data.subarray(start, end);
        if (!line.toString('utf8').trim()) continue;
        try {
          const event = JSON.parse(line.toString('utf8'));
          if (event && event.type) entries.push({ id: event.id, at: event.at, type: event.type, project: event.project, correlationId: event.correlationId, to: event.to, start, length: end - start });
        } catch { /* invalid complete line is indexed as skipped */ }
      }
      const tail = Buffer.from(data.subarray(start));
      const offset = stat.size - tail.length;
      coordinationIndexes.set(file, { dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs,
        offset, fingerprint: fingerprint(readFingerprintWindow(fd, offset)), endFingerprint, tail, entries });
      return entries;
    }
    const sameFile = sameIdentity && stat.size >= snapshot.size;
    const probe = sameFile && stat.size > snapshot.size ? readFingerprintWindow(fd, snapshot.offset) : null;
    const unchangedPrefix = sameFile && (stat.size === snapshot.size || fingerprint(probe) === snapshot.fingerprint);
    const reload = !sameFile || !unchangedPrefix;
    const offset = reload ? 0 : snapshot.offset;
    const dataStart = reload ? 0 : snapshot.offset + snapshot.tail.length;
    const data = readRange(fd, dataStart, stat.size - dataStart);
    if (data.length !== stat.size - dataStart) throw new Error('short read');
    const previousTailLength = !reload ? snapshot.tail.length : 0;
    const raw = previousTailLength ? Buffer.concat([snapshot.tail, data]) : data;
    const entries = reload ? [] : snapshot.entries.slice();
    let start = 0;
    for (let end; (end = raw.indexOf(10, start)) !== -1; start = end + 1) {
      const line = raw.subarray(start, end);
      if (!line.toString('utf8').trim()) continue;
      try {
        const event = JSON.parse(line.toString('utf8'));
        if (event && event.type) entries.push({ id: event.id, at: event.at, type: event.type, project: event.project, correlationId: event.correlationId, to: event.to, start: dataStart - previousTailLength + start, length: end - start });
      } catch { /* invalid complete line is indexed as skipped */ }
    }
    const tail = Buffer.from(raw.subarray(start));
    const newOffset = stat.size - tail.length;
    const endFingerprintData = readFingerprintWindow(fd, stat.size);
    const offsetFingerprint = tail.length ? fingerprint(readFingerprintWindow(fd, newOffset)) : fingerprint(endFingerprintData);
    const endFingerprint = fingerprint(endFingerprintData);
    coordinationIndexes.set(file, { dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs,
      offset: newOffset, fingerprint: offsetFingerprint, endFingerprint, tail, entries });
    return entries;
  } catch (e) {
    if (e && e.code !== 'ENOENT') warnings.push(`${file}: ${e.code || e.message}`);
    if (e && e.code === 'ENOENT') coordinationIndexes.delete(file);
    return [];
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}

function readIndexedEvents(file, entries) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    return entries.map((entry) => JSON.parse(readRange(fd, entry.start, entry.length).toString('utf8')));
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}

export function normalizeCoordinationEvent(input = {}, { now = new Date() } = {}) {
  const type = text(input.type, 80);
  if (!TYPE_SET.has(type)) return { ok: false, error: `unknown coordination event type: ${type || '(missing)'}`, allowed: EVENT_TYPES };
  const at = iso(input.at, now.toISOString());
  const correlationId = text(input.correlationId, 160) || `corr-${randomUUID()}`;
  const project = text(input.project, 160) || null;
  const objective = text(input.objective, 2000) || null;
  const objectiveId = text(input.objectiveId, 160) || (objective ? slug(objective) : correlationId);
  const handoffId = text(input.handoffId, 240) || `${project || 'fleet'}/${objectiveId}/${correlationId}`;
  const id = text(input.id, 240) || `${correlationId}:${type}:${at}:${randomUUID().slice(0, 8)}`;
  const event = {
    schemaVersion: SCHEMA_VERSION,
    id,
    type,
    at,
    project,
    objective,
    objectiveId,
    correlationId,
    handoffId,
    taskId: str(input.taskId),
    attemptId: str(input.attemptId),
    agent: str(input.agent),
    from: str(input.from),
    to: str(input.to),
    status: str(input.status),
    detail: text(input.detail, 1200) || null,
    requires: list(input.requires),
    actor: text(input.actor, 80) || 'unknown',
    severity: text(input.severity, 40) || null,
    // The capability-registry snapshot this event was decided against (12 hex chars).
    // Absent when the sender did not name one; never filled in here.
    capabilitySnapshot: /^[0-9a-f]{12}$/.test(String(input.capabilitySnapshot || '')) ? String(input.capabilitySnapshot) : null,
    data: input.data && typeof input.data === 'object' ? JSON.parse(redactSecrets(JSON.stringify(input.data))) : null
  };
  // Drop nulls so the log stays compact and easy to read.
  for (const key of Object.keys(event)) if (event[key] == null) delete event[key];
  return { ok: true, event };
}

// Append one record. Primary and shared writes are independent: a permission
// failure in the shared mirror must not lose the event in the writer's log.
export function recordCoordination(input = {}, { file = defaultCoordinationLog(), shared = sharedCoordinationLog(), now = new Date() } = {}) {
  if (process.env.AGENT2MIND_COORDINATION === 'off') return { ok: false, disabled: true, error: 'coordination recording is disabled' };
  // A late event often carries only the correlation id. Inherit the handoff
  // identity from the first record for that correlation instead of minting a
  // second handoff from a missing objective.
  let enriched = input;
  if (input && input.correlationId) {
    const prior = readCoordination({ file, shared, correlationId: String(input.correlationId), limit: 200 }).events;
    const anchor = prior.find((event) => event.type === 'objective.submitted') || prior[0];
    if (anchor) {
      enriched = { ...input };
      for (const key of ['project', 'objective', 'objectiveId', 'handoffId']) {
        if ((enriched[key] == null || enriched[key] === '') && anchor[key]) enriched[key] = anchor[key];
      }
    }
  }
  const normalized = normalizeCoordinationEvent(enriched, { now });
  if (!normalized.ok) return normalized;
  const event = normalized.event;
  const duplicate = [shared, file].some((target) => {
    if (!target) return false;
    return readIndex(path.resolve(target), []).some((entry) => entry.id === event.id && entry.correlationId === event.correlationId);
  });
  if (duplicate) return { ok: true, duplicate: true, event, file, shared, warnings: [] };
  const warnings = [];
  let wrote = false;
  const written = new Set();
  for (const [target, mode] of [[file, 0o600], [shared, 0o644]]) {
    if (!target) continue;
    const resolved = path.resolve(target);
    if (written.has(resolved)) continue;
    written.add(resolved);
    try { append(resolved, event, mode); wrote = true; }
    catch (e) { warnings.push(`${resolved}: ${e.code || e.message}`); }
  }
  return { ok: wrote, event, file, shared, warnings };
}

function coordinationIndexesFor(sources, warnings) {
  return sources.map((target) => {
    const resolved = path.resolve(target);
    return [resolved, readIndex(resolved, warnings)];
  });
}

const compareIndexedEvents = (a, b) => String(a.entry.at || '').localeCompare(String(b.entry.at || ''))
  || String(a.entry.id).localeCompare(String(b.entry.id));

const matchesCoordinationFilters = (entry, correlationId, since) =>
  (!correlationId || entry.correlationId === correlationId) && (!since || String(entry.at || '') >= String(since));

function selectCoordinationWindow(entries, limit, compare = compareIndexedEvents) {
  const requested = Number(limit);
  const max = limit === Infinity ? Infinity : Math.floor(Math.max(1, Math.min(requested || MAX_RETURNED, MAX_EVENTS)));
  const values = [...entries.values()];
  if (values.length <= max) return values.sort(compare);

  // The append-order tail gives a cutoff for the sort. Earlier entries that
  // compare equal to the cutoff also lose the stable-sort tie to this tail.
  const start = values.length - max;
  const tail = values.slice(start).sort(compare);
  const candidates = [];
  for (let i = 0; i < start; i++) {
    if (compare(values[i], tail[0]) > 0) candidates.push(values[i]);
  }
  return candidates.length ? candidates.concat(tail).sort(compare).slice(-max) : tail;
}

function readCoordinationWindows(windows) {
  const readers = new Map();
  const payloads = windows.length > 1 ? new Map() : null;
  try {
    return windows.map((window) => window.map(({ entry, file }) => {
      const cached = payloads?.get(entry);
      if (cached !== undefined) return cached;
      if (!readers.has(file)) readers.set(file, fs.openSync(file, 'r'));
      const event = JSON.parse(readRange(readers.get(file), entry.start, entry.length).toString('utf8'));
      payloads?.set(entry, event);
      return event;
    }));
  } finally { for (const fd of readers.values()) fs.closeSync(fd); }
}

// Discover projects from index metadata without reading the event payloads.
export function listCoordinationProjects({ file = defaultCoordinationLog(), shared = sharedCoordinationLog(), warnings = [] } = {}) {
  const projects = new Set();
  for (const [, index] of coordinationIndexesFor([shared, file].filter(Boolean), warnings)) {
    for (const entry of index) {
      if (entry.id && entry.project) projects.add(entry.project);
    }
  }
  return [...projects];
}

export function readCoordination({
  file = defaultCoordinationLog(),
  shared = sharedCoordinationLog(),
  limit = MAX_RETURNED,
  project = null,
  correlationId = null,
  since = null
} = {}) {
  const warnings = [];
  const sources = [shared, file].filter(Boolean);
  const seen = new Map();
  for (const [resolved, index] of coordinationIndexesFor(sources, warnings)) {
    for (const entry of index) {
      if (!entry.id) continue;
      if (project && entry.project && entry.project !== project) continue;
      if (!matchesCoordinationFilters(entry, correlationId, since)) continue;
      seen.set(entry.id, { entry, file: resolved });
    }
  }
  const [events] = readCoordinationWindows([selectCoordinationWindow(seen, limit)]);
  return { events, warnings, sources };
}

export function readCoordinationByProject({
  file = defaultCoordinationLog(),
  shared = sharedCoordinationLog(),
  limit = MAX_RETURNED,
  includeFleet = false,
  correlationId = null,
  since = null
} = {}) {
  const sources = [shared, file].filter(Boolean);
  const warnings = [];
  const buckets = new Map();
  const common = new Map();
  const fleet = includeFleet ? new Map() : null;
  let order = 0;
  for (const [resolved, index] of coordinationIndexesFor(sources, warnings)) {
    for (const entry of index) {
      if (!entry.id) continue;
      let bucket = common;
      if (entry.project) {
        bucket = buckets.get(entry.project);
        if (!bucket) buckets.set(entry.project, bucket = new Map());
      }
      if (!matchesCoordinationFilters(entry, correlationId, since)) continue;
      const indexed = { entry, file: resolved, order, firstOrder: bucket.get(entry.id)?.firstOrder ?? order };
      order++;
      bucket.set(entry.id, indexed);
      fleet?.set(entry.id, indexed);
    }
  }
  const windows = [fleet ? selectCoordinationWindow(fleet, limit) : []];
  // Merge projectless records before taking the tail. Dedupe after applying the
  // project filter: the last eligible occurrence wins, and the first sets the
  // stable order when two timestamps and IDs compare equal.
  const compare = (a, b) => compareIndexedEvents(a, b) || a.firstOrder - b.firstOrder;
  for (const bucket of buckets.values()) {
    for (const [id, projectless] of common) {
      const local = bucket.get(id);
      bucket.set(id, local
        ? { ...(local.order > projectless.order ? local : projectless), firstOrder: Math.min(local.firstOrder, projectless.firstOrder) }
        : projectless);
    }
    windows.push(selectCoordinationWindow(bucket, limit, compare));
  }
  const [events, ...projectEvents] = readCoordinationWindows(windows);
  const projects = new Map([...buckets.keys()].map((project, i) => [project, projectEvents[i]]));
  return { events, projects, warnings, sources };
}

/* ---------- derivation ---------------------------------------------------------------------- */

function statusFor(group) {
  const flags = group.flags;
  if (flags.cancelled) return { status: 'cancelled', label: 'Cancelled', tone: 'idle', requires: [] };
  if (flags.resultAt) return { status: 'result-reported', label: 'Result reported', tone: 'mint', requires: [] };
  if (flags.dispatchAckAt) return { status: 'dispatch-acknowledged', label: 'Dispatch acknowledged', tone: 'cyan', requires: ['result'] };
  if (flags.dispatchFailedAt) return { status: 'dispatch-failed', label: 'Dispatch failed', tone: 'coral', requires: ['orchestrator-decision'] };
  if (flags.dispatchRequestedAt) return { status: 'dispatch-requested', label: 'Awaiting dispatch acknowledgment', tone: 'amber', requires: ['dispatch-ack'] };
  if (flags.assignmentRejectedAt) return { status: 'assignment-rejected', label: 'Assignment rejected', tone: 'coral', requires: ['orchestrator-decision'] };
  if (flags.assignmentAuthorizedAt) return { status: 'assignment-authorized', label: 'Assignment authorized', tone: 'violet', requires: ['dispatch-ack'] };
  if (flags.blockedAt && (!flags.unblockedAt || flags.unblockedAt < flags.blockedAt)) {
    const blocked = group.events.filter((e) => e.type === 'assessment.blocked').slice(-1)[0];
    return { status: 'assessment-blocked', label: `Blocked${blocked && blocked.detail ? ': ' + blocked.detail : ''}`.slice(0, 160), tone: 'coral', requires: (blocked && blocked.requires && blocked.requires.length) ? blocked.requires : ['orchestrator-decision'] };
  }
  if (flags.assignmentVerifiedAt && (!flags.jevRequestedAt || flags.assignmentVerifiedAt >= flags.jevRequestedAt)) return { status: 'assignment-verified', label: 'Qualified — awaiting dispatch authority', tone: 'violet', requires: ['dispatch-authorization'] };
  if (flags.jevFailedAt) return { status: 'jev-failed', label: 'JEV check failed', tone: 'coral', requires: ['hermes-decision'] };
  if (flags.jevCompletedAt) {
    const verdict = group.events.filter((e) => e.type === 'jev.check.completed').slice(-1)[0];
    const value = verdict && verdict.data && verdict.data.verdict;
    return { status: 'jev-completed', label: `JEV returned${value ? ': ' + value : ''}`, tone: value === 'escalate' ? 'amber' : 'mint', requires: ['assignment'] };
  }
  if (flags.jevRequestedAt) return { status: 'jev-requested', label: 'JEV check in progress', tone: 'cyan', requires: ['jev-result'] };
  if (flags.evidenceRequestedAt && !(flags.evidenceDoneAt && flags.evidenceDoneAt >= flags.evidenceRequestedAt)) return { status: 'researching', label: 'Requesting external evidence', tone: 'cyan', requires: ['evidence'] };
  if (flags.evidenceDoneAt) return { status: 'evidence-received', label: 'External evidence recorded', tone: 'cyan', requires: ['jev-result'] };
  if (flags.localCheckedAt) return { status: 'eligibility-checked', label: 'Local eligibility checked', tone: 'cyan', requires: ['evidence'] };
  if (flags.ackAt) return { status: 'acknowledged', label: 'Hermes acknowledged', tone: 'cyan', requires: ['assignment'] };
  if (flags.sentAt) return { status: 'awaiting-ack', label: 'Awaiting Hermes acknowledgment', tone: 'amber', requires: ['hermes-ack'] };
  return { status: 'recorded', label: 'Recorded', tone: 'idle', requires: [] };
}

function handoffFrom(group, now) {
  const events = group.events;
  const flags = group.flags;
  const first = events[0];
  const last = events[events.length - 1];
  const status = statusFor(group);
  const lastAt = Date.parse(last.at || '') || now;
  const ageMs = Math.max(0, now - lastAt);
  const activeMs = group.staleMs.activeMs;
  const agent = [...events].reverse().map((e) => e.agent).find(Boolean) || null;
  const taskId = [...events].reverse().map((e) => e.taskId).find(Boolean) || null;
  const attemptId = [...events].reverse().map((e) => e.attemptId).find(Boolean) || null;
  return {
    id: first.handoffId || first.correlationId || first.id,
    handoffId: first.handoffId || null,
    correlationId: first.correlationId || null,
    project: first.project || null,
    objective: first.objective || null,
    objectiveId: first.objectiveId || null,
    agent,
    taskId,
    attemptId,
    status: status.status,
    stateLabel: status.label,
    tone: status.tone,
    requires: status.requires,
    sentAt: flags.sentAt,
    acknowledgedAt: flags.ackAt,
    checkRequestedAt: flags.jevRequestedAt,
    checkCompletedAt: flags.jevCompletedAt,
    dispatchRequestedAt: flags.dispatchRequestedAt,
    dispatchAcknowledgedAt: flags.dispatchAckAt,
    resultAt: flags.resultAt,
    lastAt: last.at || null,
    lastType: last.type,
    lastDetail: last.detail || null,
    ageMs,
    stale: status.requires.length > 0 && ageMs > activeMs,
    active: ['acknowledged', 'eligibility-checked', 'researching', 'evidence-received', 'jev-requested'].includes(status.status) && ageMs <= activeMs,
    eventCount: events.length,
    events: events.slice(-12).map((e) => ({
      id: e.id, type: e.type, at: e.at, actor: e.actor, status: e.status || null,
      detail: e.detail || null, agent: e.agent || null, taskId: e.taskId || null
    }))
  };
}

// Plans are their own coordination stream. A plan record carries the revision
// and the state transition; task execution events carry only the task, so a
// plan can be "Authorized" without pretending a worker is running.
export function derivePlan(events, { now = Date.now(), staleMs = {} } = {}) {
  const thresholds = { ...DEFAULT_STALE, ...(staleMs || {}) };
  const planEvents = (Array.isArray(events) ? events : []).filter((event) => event && typeof event.type === 'string' && event.type.startsWith('plan.'));
  if (!planEvents.length) {
    return {
      observed: false, id: null, revision: null, state: 'none', stateLabel: 'No plan recorded', tone: 'idle',
      orchestratorLabel: 'Preparing plan', hermesLabel: 'No plan submitted', blocking: [], advisory: [],
      authorization: null, jev: null, tasks: [], counts: {}, lastAt: null, hermes: null
    };
  }
  const groups = new Map();
  for (const event of planEvents) {
    const key = (event.data && event.data.planId) || event.handoffId || event.correlationId || event.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }
  const [id, group] = [...groups.entries()].sort((a, b) => {
    const at = (rows) => String((rows[rows.length - 1] || {}).at || '');
    return at(b[1]).localeCompare(at(a[1])) || String(a[0]).localeCompare(String(b[0]));
  })[0];
  const ordered = group.slice().sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
  let revision = null;
  let state = 'draft';
  let findings = [];
  let authorization = null;
  let jev = null;
  let project = null;
  let objective = null;
  const tasks = new Map();
  for (const event of ordered) {
    const data = event.data && typeof event.data === 'object' ? event.data : {};
    if (event.project) project = event.project;
    if (event.objective) objective = event.objective;
    if (data.revision != null) revision = Number(data.revision);
    if (data.findings) findings = data.findings;
    if (data.authorization) authorization = data.authorization;
    if (data.jev) jev = data.jev;
    if (data.task && (data.task.id || data.task.taskId)) {
      const taskId = data.task.id || data.task.taskId;
      tasks.set(taskId, { ...(tasks.get(taskId) || {}), ...data.task, id: taskId, at: event.at });
    }
    switch (event.type) {
      case 'plan.preparation': state = data.phase === 'planning' ? 'planning' : 'clarifying'; break;
      case 'plan.drafted': state = 'draft'; break;
      case 'plan.submitted': state = 'validating'; break;
      case 'plan.validated': state = data.state || ((data.blocking || []).length ? 'needs-revision' : 'ready'); break;
      case 'plan.decision.reviewed': state = data.state || 'ready'; break;
      case 'plan.authorized': state = 'authorized'; break;
      case 'plan.amended': state = 'needs-revision'; break;
      case 'plan.task.dispatched': state = 'executing'; break;
      case 'plan.task.verifying': state = 'verifying'; break;
      case 'plan.task.accepted': state = tasks.size && [...tasks.values()].every((task) => task.state === 'accepted') ? 'verifying' : 'executing'; break;
      case 'plan.task.failed': state = data.state || 'executing'; break;
      case 'plan.accepted': state = 'accepted'; break;
      case 'plan.cancelled': state = 'cancelled'; break;
      default: break;
    }
    if (data.state && ['plan.validated', 'plan.task.failed', 'plan.task.accepted', 'plan.amended', 'plan.decision.reviewed'].includes(event.type)) state = data.state;
  }
  const last = ordered[ordered.length - 1];
  const lastAt = last.at || null;
  const ageMs = lastAt ? Math.max(0, now - (Date.parse(lastAt) || now)) : null;
  const blocking = (findings || []).filter((f) => f && f.severity === 'blocking' && !f.resolved);
  const advisory = (findings || []).filter((f) => f && f.severity === 'advisory' && !f.resolved);
  const stateLabel = PLAN_STATE_LABELS[state] || state;
  const tone = PLAN_TONES[state] || 'idle';
  const taskRows = [...tasks.values()].map((task) => ({
    id: task.id,
    state: task.state || 'queued',
    agent: task.agent || null,
    attempt: task.attempt == null ? null : Number(task.attempt),
    revision: task.revision == null ? revision : Number(task.revision),
    at: task.at || null
  }));
  const count = (value) => taskRows.filter((task) => task.state === value).length;
  const active = ageMs != null && ageMs <= thresholds.activeMs;
  const failedTask = taskRows.find((task) => task.state === 'awaiting-orchestrator' || task.state === 'awaiting-human');
  const hermesState = state === 'validating'
    ? { state: active ? 'running' : 'waiting', stateLabel: active ? 'Validating plan' : 'Plan validation overdue', tone: active ? 'cyan' : 'amber', active, requires: ['plan-result'] }
    : state === 'decision-review'
      ? { state: 'waiting', stateLabel: 'Awaiting decision review', tone: 'amber', active: false, requires: ['jev-result'] }
      : state === 'ready' || state === 'authorized'
        ? { state: 'waiting', stateLabel: 'Qualifying assignments', tone: 'violet', active: false, requires: taskRows.some((task) => task.state === 'queued') ? ['capacity'] : [] }
        : state === 'executing'
          ? { state: active ? 'running' : 'waiting', stateLabel: failedTask ? 'Awaiting Orchestrator decision' : 'Dispatching approved revision', tone: failedTask ? 'coral' : active ? 'cyan' : 'amber', active: active && !failedTask, requires: failedTask ? ['orchestrator-decision'] : ['execution'] }
          : state === 'verifying'
            ? { state: 'running', stateLabel: 'Validating returned evidence', tone: 'amber', active: active, requires: ['review'] }
            : state === 'accepted'
              ? { state: 'completed', stateLabel: 'Plan accepted', tone: 'mint', active: false, requires: [] }
              : state === 'cancelled'
                ? { state: 'idle', stateLabel: 'Cancelled', tone: 'idle', active: false, requires: ['operator-restart'] }
                : state === 'needs-revision' || state === 'blocked'
                  ? { state: 'waiting', stateLabel: 'Awaiting revised plan', tone: state === 'blocked' ? 'coral' : 'amber', active: false, requires: ['revision'] }
                  : { state: 'unknown', stateLabel: 'No plan submitted', tone: 'idle', active: false, requires: ['plan'] };
  return {
    observed: true,
    id,
    revision,
    project,
    objective,
    state,
    stateLabel,
    tone,
    orchestratorLabel: ORCHESTRATOR_PLAN_LABELS[state] || stateLabel,
    hermesLabel: HERMES_PLAN_LABELS[state] || hermesState.stateLabel,
    blocking,
    advisory,
    authorization,
    jev: jev || (blocking.length ? { state: 'blocked', required: true } : null),
    tasks: taskRows,
    counts: {
      tasks: taskRows.length,
      queued: count('queued') + count('ready'),
      dispatched: count('dispatched'),
      running: count('running'),
      verifying: count('verifying'),
      accepted: count('accepted'),
      paused: count('needs-revision') + count('blocked'),
      awaitingDecision: count('awaiting-orchestrator') + count('awaiting-human')
    },
    lastAt,
    ageMs,
    hermes: {
      observed: true,
      ...hermesState,
      detail: `${stateLabel}${revision != null ? ` · revision ${revision}` : ''}${blocking.length ? ` · ${blocking.length} blocking` : ''}`,
      handoffId: id
    }
  };
}

export function deriveCoordination(events, { project = null, now = Date.now(), staleMs = {} } = {}) {
  const thresholds = { ...DEFAULT_STALE, ...(staleMs || {}) };
  const scoped = (Array.isArray(events) ? events : []).filter((event) => {
    if (!event || !event.type) return false;
    if (project && event.project && event.project !== project) return false;
    return true;
  });
  const groups = new Map();
  for (const event of scoped) {
    if (!HANDOFF_TYPES.has(event.type)) continue;
    const key = event.correlationId || event.handoffId || event.id;
    let group = groups.get(key);
    if (!group) {
      group = { key, events: [], flags: {}, staleMs: thresholds };
      groups.set(key, group);
    }
    group.events.push(event);
    switch (event.type) {
      case 'objective.submitted': group.flags.sentAt = group.flags.sentAt || event.at; break;
      case 'hermes.acknowledged':
        group.flags.ackAt = event.at;
        if (group.flags.blockedAt) group.flags.unblockedAt = event.at;
        break;
      case 'assessment.local.checked': group.flags.localCheckedAt = event.at; break;
      case 'evidence.requested': group.flags.evidenceRequestedAt = event.at; break;
      case 'evidence.received':
      case 'evidence.unavailable': group.flags.evidenceDoneAt = event.at; break;
      case 'assessment.blocked': group.flags.blockedAt = event.at; break;
      case 'jev.check.requested': group.flags.jevRequestedAt = event.at; break;
      case 'jev.check.completed': group.flags.jevCompletedAt = event.at; break;
      case 'jev.check.failed': group.flags.jevFailedAt = event.at; break;
      case 'assignment.verified': group.flags.assignmentVerifiedAt = event.at; break;
      case 'assignment.authorized': group.flags.assignmentAuthorizedAt = event.at; break;
      case 'assignment.rejected': group.flags.assignmentRejectedAt = event.at; break;
      case 'dispatch.requested': group.flags.dispatchRequestedAt = event.at; break;
      case 'dispatch.acknowledged': group.flags.dispatchAckAt = event.at; break;
      case 'dispatch.failed': group.flags.dispatchFailedAt = event.at; break;
      case 'worker.done':
      case 'result.reported': group.flags.resultAt = event.at; break;
      case 'orchestrator.decision':
        group.flags.decisionAt = event.at;
        if (group.flags.blockedAt) group.flags.unblockedAt = event.at;
        break;
      case 'handoff.received': group.flags.handoffAt = event.at; break;
      default: break;
    }
  }
  const handoffs = [...groups.values()]
    .map((group) => handoffFrom(group, now))
    .sort((a, b) => String(b.lastAt || '').localeCompare(String(a.lastAt || '')) || String(a.id).localeCompare(String(b.id)));
  const latest = handoffs[0] || null;
  const observed = handoffs.length > 0;
  let hermes;
  if (!observed) {
    hermes = {
      observed: false, state: 'unknown', stateLabel: 'Not observed', tone: 'idle', active: false,
      detail: 'No coordination exchange is recorded in this view; dashboard planning does not prove Hermes activity.',
      handoffId: null, requires: ['instrumentation']
    };
  } else if (latest.status === 'awaiting-ack') {
    hermes = { observed: true, state: 'waiting', stateLabel: 'Awaiting Hermes acknowledgment', tone: 'amber', active: false, detail: latest.objective || latest.lastDetail || 'objective sent', handoffId: latest.id, requires: latest.requires };
  } else if (latest.status === 'dispatch-requested') {
    hermes = { observed: true, state: 'waiting', stateLabel: 'Awaiting dispatch acknowledgment', tone: 'amber', active: false, detail: latest.objective || latest.lastDetail || 'dispatch requested', handoffId: latest.id, requires: latest.requires };
  } else if (latest.status === 'dispatch-failed') {
    hermes = { observed: true, state: 'failed', stateLabel: 'Dispatch failed', tone: 'coral', active: false, detail: latest.lastDetail || 'dispatch failed', handoffId: latest.id, requires: latest.requires };
  } else if (latest.status === 'result-reported') {
    hermes = { observed: true, state: 'completed', stateLabel: 'Result reported', tone: 'mint', active: false, detail: latest.lastDetail || latest.objective || 'result reported', handoffId: latest.id, requires: [] };
  } else if (latest.status === 'assessment-blocked') {
    hermes = { observed: true, state: 'blocked', stateLabel: 'Blocked — awaiting Orchestrator decision', tone: 'coral', active: false, detail: latest.lastDetail || latest.objective || 'assessment blocked', handoffId: latest.id, requires: latest.requires };
  } else if (['dispatch-acknowledged', 'acknowledged', 'assignment-authorized', 'assignment-verified', 'jev-requested', 'jev-completed', 'eligibility-checked', 'researching', 'evidence-received'].includes(latest.status)) {
    const dispatched = latest.status === 'dispatch-acknowledged';
    hermes = {
      observed: true,
      state: dispatched ? 'running' : latest.active ? 'running' : 'waiting',
      stateLabel: dispatched ? 'Dispatched' : latest.status === 'researching' ? 'Researching' : latest.status === 'assignment-verified' ? 'Qualified' : 'Coordinating',
      tone: dispatched ? 'cyan' : latest.active ? 'cyan' : 'amber',
      active: latest.active,
      detail: latest.objective || latest.lastDetail || latest.stateLabel,
      handoffId: latest.id,
      requires: latest.requires
    };
  } else {
    hermes = { observed: true, state: 'waiting', stateLabel: latest.stateLabel, tone: latest.tone, active: false, detail: latest.lastDetail || latest.objective || '', handoffId: latest.id, requires: latest.requires };
  }
  // A plan transition can be newer than the latest task handoff. It outranks a
  // dashboard guess but not a real worker execution event.
  const plan = derivePlan(scoped, { now, staleMs: thresholds });
  if (plan.observed && plan.hermes && (!latest || String(plan.lastAt || '') >= String(latest.lastAt || ''))) {
    hermes = { ...hermes, ...plan.hermes, planId: plan.id, planRevision: plan.revision };
  }

  const checkEvents = scoped.filter((event) => ['jev.check.requested', 'jev.check.completed', 'jev.check.failed'].includes(event.type));
  const lastCheckEvent = checkEvents[checkEvents.length - 1] || null;
  let jev;
  if (!lastCheckEvent) {
    jev = {
      observed: false, state: 'unknown', stateLabel: 'Not observed', tone: 'idle', active: false,
      detail: 'No JEV check is recorded in this view; silence is not a decision or an approval.',
      check: null, requires: ['instrumentation']
    };
  } else {
    const related = checkEvents.filter((event) => event.correlationId === lastCheckEvent.correlationId);
    const requested = related.filter((event) => event.type === 'jev.check.requested').slice(-1)[0] || null;
    const completed = related.filter((event) => event.type === 'jev.check.completed').slice(-1)[0] || null;
    const failed = related.filter((event) => event.type === 'jev.check.failed').slice(-1)[0] || null;
    const lastAt = Date.parse((failed || completed || requested || lastCheckEvent).at || '') || now;
    const ageMs = Math.max(0, now - lastAt);
    const check = {
      correlationId: lastCheckEvent.correlationId || null,
      handoffId: lastCheckEvent.handoffId || null,
      project: lastCheckEvent.project || null,
      requestedAt: requested ? requested.at : null,
      completedAt: completed ? completed.at : null,
      failedAt: failed ? failed.at : null,
      verdict: completed && completed.data ? completed.data.verdict || null : null,
      probability: completed && completed.data ? completed.data.probability ?? null : null,
      confidence: completed && completed.data ? completed.data.confidence ?? null : null,
      inScope: completed && completed.data ? completed.data.inScope ?? null : null,
      error: failed ? (failed.data && failed.data.error) || failed.detail || 'check failed' : null,
      ageMs
    };
    if (completed) {
      jev = { observed: true, state: 'completed', stateLabel: `JEV returned${check.verdict ? ': ' + check.verdict : ''}`, tone: check.verdict === 'escalate' ? 'amber' : 'mint', active: false, detail: check.verdict ? `verdict ${check.verdict}${check.probability != null ? ' · probability ' + check.probability : ''}` : 'check completed', check, requires: check.verdict === 'escalate' ? ['hermes-decision'] : [] };
    } else if (failed) {
      jev = { observed: true, state: 'failed', stateLabel: 'JEV check failed', tone: 'coral', active: false, detail: check.error, check, requires: ['hermes-decision'] };
    } else if (requested) {
      const active = ageMs <= thresholds.activeMs;
      jev = { observed: true, state: active ? 'running' : 'waiting', stateLabel: active ? 'Checking' : 'Check overdue', tone: active ? 'cyan' : 'amber', active, detail: lastCheckEvent.detail || lastCheckEvent.objective || 'JEV check requested', check, requires: ['jev-result'] };
    } else {
      jev = { observed: true, state: 'unknown', stateLabel: 'Unknown', tone: 'idle', active: false, detail: 'check record has no usable stage', check, requires: ['instrumentation'] };
    }
  }

  const notifications = scoped
    .filter((event) => event.type === 'notification' || event.type === 'supervision.report')
    .slice(-50)
    .reverse()
    .map((event) => ({
      id: event.id, type: event.type, at: event.at, project: event.project || null,
      correlationId: event.correlationId || null, handoffId: event.handoffId || null,
      severity: event.severity || 'warning', detail: event.detail || null,
      requires: event.requires || [], actor: event.actor || 'supervisor',
      dedupeKey: event.data && event.data.dedupeKey ? event.data.dedupeKey : null
    }));
  const counts = {
    handoffs: handoffs.length,
    awaitingAck: handoffs.filter((h) => h.status === 'awaiting-ack').length,
    checking: jev.state === 'running' ? 1 : 0,
    awaitingDispatchAck: handoffs.filter((h) => h.status === 'dispatch-requested').length,
    awaitingDecision: handoffs.filter((h) => h.status === 'jev-failed' || h.status === 'dispatch-failed' || h.status === 'assessment-blocked').length,
    results: handoffs.filter((h) => h.status === 'result-reported').length,
    notifications: notifications.length,
    unresolved: notifications.filter((n) => n.requires && n.requires.length).length,
    plans: plan.observed ? 1 : 0,
    planBlocking: plan.blocking ? plan.blocking.length : 0,
    planTasks: plan.counts ? plan.counts.tasks || 0 : 0
  };
  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: new Date(now).toISOString(),
    project: project || null,
    observed,
    plan,
    hermes,
    jev,
    collaboration: {
      live: observed && jev.observed,
      label: jev.observed ? jev.stateLabel : 'Not observed',
      direction: 'bidirectional'
    },
    handoffs,
    assessments: deriveAssessments(scoped, now),
    notifications,
    counts,
    recent: scoped.filter((event) => HANDOFF_TYPES.has(event.type) || event.type === 'notification' || event.type.startsWith('plan.')).slice(-100)
  };
}

// Assessment view for the inspector, derived only from recorded events so it
// works across accounts (the shared mirror carries every stage).
const ASSESSMENT_STAGES = ['hermes.acknowledged', 'assessment.local.checked', 'evidence.requested', 'evidence.received', 'evidence.unavailable', 'jev.check.requested', 'jev.check.completed', 'jev.check.failed', 'assignment.verified', 'assessment.blocked', 'assignment.authorized', 'dispatch.requested', 'dispatch.acknowledged', 'dispatch.failed', 'supervision.report'];
export function deriveAssessments(events, now = Date.now()) {
  const byId = new Map();
  const byCorrelation = new Map();
  for (const event of events || []) {
    const id = event && event.data && event.data.assessmentId;
    if (id && event.correlationId) byCorrelation.set(event.correlationId, id);
  }
  for (const event of events || []) {
    if (!event || !ASSESSMENT_STAGES.includes(event.type)) continue;
    // JEV events are written by jev.mjs without assessment data; join them by correlation.
    const id = (event.data && event.data.assessmentId) || byCorrelation.get(event.correlationId);
    if (!id) continue;
    let a = byId.get(id);
    if (!a) {
      a = { assessmentId: id, project: event.project || null, objective: event.objective || null, objectiveId: event.objectiveId || null, taskId: event.taskId || null, correlationId: event.correlationId || null, revision: null, stages: {}, evidence: [], jev: null, selected: null, dispatch: null, blocked: null, report: null, firstAt: event.at, lastAt: event.at };
      byId.set(id, a);
    }
    a.lastAt = event.at;
    if (event.data && event.data.revision) a.revision = event.data.revision;
    a.stages[event.type] = event.at;
    if (event.type === 'evidence.received' || event.type === 'evidence.unavailable') {
      a.evidence = []; // the latest run's evidence replaces earlier runs
      for (const row of (event.data && event.data.evidence) || []) {
        a.evidence.push({ source: row.source, status: row.status, model: row.requested && row.requested.model, matched: row.matched ? row.matched.slug || row.matched.id : null, fetchedAt: row.fetchedAt || null, cached: !!row.cached, ageMs: row.fetchedAt ? Math.max(0, now - Date.parse(row.fetchedAt)) : null });
      }
    }
    if (event.type === 'assessment.local.checked' && event.data) a.selected = event.data.proposed || a.selected;
    if (event.type === 'jev.check.completed') a.jev = { outcome: (event.data && event.data.verdict) || 'completed', probability: event.data ? event.data.probability ?? null : null, at: event.at };
    if (event.type === 'jev.check.failed') a.jev = { outcome: 'unavailable', error: (event.data && event.data.error) || event.detail || null, at: event.at };
    if (event.type === 'assignment.verified' && event.data && event.data.policyRef) a.jev = { outcome: 'policy-reused', policyRef: event.data.policyRef, at: event.at };
    if (event.type === 'assessment.blocked') a.blocked = { detail: event.detail || null, requires: event.requires || [], at: event.at };
    if (event.type === 'dispatch.acknowledged') a.dispatch = { status: 'acknowledged', at: event.at, detail: event.detail || null };
    if (event.type === 'dispatch.failed') a.dispatch = { status: 'failed', at: event.at, detail: event.detail || null };
    if (event.type === 'dispatch.requested' && !a.dispatch) a.dispatch = { status: 'requested', at: event.at };
    if (event.type === 'supervision.report') a.report = { detail: event.detail || null, at: event.at };
  }
  const order = ['hermes.acknowledged', 'assessment.local.checked', 'evidence', 'jev', 'dispatch'];
  return [...byId.values()].map((a) => {
    const done = {
      'hermes.acknowledged': !!a.stages['hermes.acknowledged'],
      'assessment.local.checked': !!a.stages['assessment.local.checked'],
      evidence: !!(a.stages['evidence.received'] || a.stages['evidence.unavailable']),
      jev: !!(a.stages['jev.check.completed'] || a.stages['jev.check.failed'] || a.stages['assignment.verified']),
      dispatch: !!(a.dispatch && a.dispatch.status !== 'requested')
    };
    const pending = a.blocked ? [] : order.filter((k) => !done[k]);
    const ages = a.evidence.map((e) => e.ageMs).filter((n) => n != null);
    return { ...a, pending, evidenceAgeMs: ages.length ? Math.max(...ages) : null };
  }).sort((x, y) => String(y.lastAt || '').localeCompare(String(x.lastAt || ''))).slice(0, 20);
}

export function coordinationEffects(events) {
  const effects = [];
  for (const event of events || []) {
    if (!event || !event.type) continue;
    if (event.type === 'hermes.acknowledged') {
      effects.push({ kind: 'orchestrator-dispatch', to: 'hermes', label: event.detail || event.objective || 'objective acknowledged', handoffId: event.handoffId, correlationId: event.correlationId });
    } else if (event.type === 'jev.check.requested') {
      effects.push({ kind: 'collab', from: 'hermes', label: event.detail || 'routing check requested', handoffId: event.handoffId, correlationId: event.correlationId });
    } else if (event.type === 'jev.check.completed' || event.type === 'jev.check.failed') {
      effects.push({ kind: 'collab', from: 'jev', label: event.detail || (event.data && event.data.verdict ? `JEV: ${event.data.verdict}` : 'JEV check returned'), handoffId: event.handoffId, correlationId: event.correlationId });
    } else if (event.type === 'dispatch.acknowledged') {
      effects.push({ kind: 'assign', agent: event.agent || null, taskId: event.taskId || null, label: event.detail || event.objective || 'dispatch acknowledged', handoffId: event.handoffId });
    } else if (event.type === 'worker.done' || event.type === 'result.reported') {
      effects.push({ kind: 'return', agent: event.agent || null, taskId: event.taskId || null, label: event.detail || event.objective || 'result reported', handoffId: event.handoffId });
    }
  }
  return effects;
}

/* ---------- supervision --------------------------------------------------------------------- */

const severityFor = (requires) => (requires.includes('orchestrator-decision') || requires.includes('hermes-decision') ? 'high' : 'warning');

function notificationFor(handoff, condition, requires, ageMs) {
  return {
    type: 'notification',
    project: handoff.project || null,
    objective: handoff.objective || null,
    objectiveId: handoff.objectiveId || null,
    correlationId: handoff.correlationId,
    handoffId: handoff.id,
    taskId: handoff.taskId,
    agent: handoff.agent,
    status: 'open',
    severity: severityFor(requires),
    detail: condition,
    requires,
    actor: 'supervisor',
    data: { dedupeKey: `${handoff.correlationId}:${requires.join('+')}`, condition, handoffStatus: handoff.status, ageMs, lastAt: handoff.lastAt }
  };
}

// Pure enough for tests: read the append-only log, derive handoffs, append one
// notification per unresolved condition. Dedupe keys are read from earlier
// notification records, so repeated supervisor ticks do not spam the log.
export function superviseCoordination({
  now = Date.now(),
  events = null,
  file = defaultCoordinationLog(),
  shared = sharedCoordinationLog(),
  inbox = coordinationInboxPath(),
  staleMs = {},
  record = recordCoordination
} = {}) {
  const thresholds = { ...DEFAULT_STALE, ...(staleMs || {}) };
  const all = Array.isArray(events) ? events : readCoordination({ file, shared, limit: MAX_EVENTS }).events;
  const derived = deriveCoordination(all, { now, staleMs: thresholds });
  const existing = new Set(all.filter((event) => event.type === 'notification').map((event) => event.data && event.data.dedupeKey).filter(Boolean));
  const appended = [];
  for (const handoff of derived.handoffs) {
    const age = Number(handoff.ageMs) || 0;
    let condition = null;
    let requires = [];
    if (handoff.status === 'awaiting-ack' && age > thresholds.ackMs) {
      condition = `objective sent ${Math.round(age / 1000)}s ago; Hermes has not acknowledged it`;
      requires = ['hermes-ack'];
    } else if (handoff.status === 'jev-requested' && age > thresholds.checkMs) {
      condition = `JEV check requested ${Math.round(age / 1000)}s ago; no result is recorded`;
      requires = ['jev-result'];
    } else if (handoff.status === 'dispatch-requested' && age > thresholds.dispatchMs) {
      condition = `dispatch requested ${Math.round(age / 1000)}s ago; no acknowledgment is recorded`;
      requires = ['dispatch-ack'];
    } else if ((handoff.status === 'jev-failed' || handoff.status === 'dispatch-failed' || handoff.status === 'assessment-blocked') && age > thresholds.decisionMs) {
      condition = `${handoff.stateLabel} ${Math.round(age / 1000)}s ago; the decision is still open`;
      requires = ['orchestrator-decision'];
    }
    if (!condition) continue;
    const candidate = notificationFor(handoff, condition, requires, age);
    const key = candidate.data.dedupeKey;
    if (existing.has(key)) continue;
    const result = record(candidate, { file, shared, inbox, now: new Date(now) });
    if (result && result.ok) {
      existing.add(key);
      appended.push(result.event);
    }
  }
  // Reports are also written to the inbox path when it differs from the main
  // log, so a consumer does not have to parse coordination history.
  for (const event of appended) {
    try {
      const target = path.resolve(inbox);
      if (target !== path.resolve(file) && target !== path.resolve(shared)) append(target, event, 0o644);
    } catch { /* delivery is best effort; the primary log is authoritative */ }
  }
  return { ok: true, checkedAt: new Date(now).toISOString(), handoffs: derived.handoffs.length, appended };
}

export function startCoordinationSupervisor({ intervalMs = 30000, staleMs = {}, onReport = null } = {}) {
  let timer = null;
  let stopped = false;
  let last = null;
  let running = false;
  const tick = () => {
    if (stopped || running) return;
    running = true;
    try {
      last = superviseCoordination({ staleMs });
      if (onReport && last.appended.length) onReport(last);
    } catch (e) {
      last = { ok: false, error: String((e && e.message) || e) };
    } finally {
      running = false;
    }
  };
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
  const warmup = setTimeout(tick, 2500);
  warmup.unref?.();
  return {
    stop() { stopped = true; clearInterval(timer); clearTimeout(warmup); },
    status() { return { running: !stopped, intervalMs, last }; }
  };
}

export function readCoordinationInbox({ file = coordinationInboxPath(), limit = 50, owner } = {}) {
  const warnings = [];
  const filterByOwner = typeof owner === 'string' && owner.length > 0;
  const resolved = path.resolve(file);
  const entries = readIndex(resolved, warnings)
    .filter((entry) => entry.type === 'notification' || entry.type === 'supervision.report')
    .filter((entry) => !filterByOwner || !entry.to || entry.to === 'hermes' || entry.to === owner)
    .slice(-Math.max(1, Math.min(Number(limit) || 50, 200)))
    .reverse();
  const events = entries.length ? readIndexedEvents(resolved, entries) : [];
  return { events, warnings, file };
}

export const COORDINATION_EVENT_TYPES = [...COORDINATION_TYPES];
export const COORDINATION_STALE_DEFAULTS = DEFAULT_STALE;
export const COORDINATION_EVENT_CAP = MAX_EVENTS;
