import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import * as P from './paths.mjs';
import { createAssessmentStore } from './assessment.mjs';
import { recordCoordination } from './coordination.mjs';
import { checkTaskPaths } from './mcp-guard.mjs';
import { redactSecrets } from './strategy.mjs';
import { defaultCoordinators } from './orchestrator-owner.mjs';

const CARD_PATH = '/.well-known/agent-card.json';
const RPC_PATH = '/rpc';
const MAX_BODY = 256 * 1024;
const DECISION_LOCK_MAX_AGE_MS = 10 * 60 * 1000;
const METHODS = new Set(['SendMessage', 'GetTask', 'ListTasks', 'CancelTask']);
const TERMINAL = new Set(['COMPLETED', 'FAILED', 'REJECTED', 'CANCELED']);
const WAITING = new Set(['queued', 'assessing', 'running', 'qualified']);
const LOOPBACK = /^(?:::1|(?:::ffff:)?127(?:\.\d{1,3}){3})$/;
const NON_TEXT = ['raw', 'url', 'data', 'file'];
const PATCH_FIELDS = ['state', 'brief', 'assessmentId', 'reason', 'summary', 'question', 'mergeCommit', 'cancelRequested', 'closed'];
const A2A_ERROR_REASONS = new Map([
  [-32001, 'TASK_NOT_FOUND'],
  [-32002, 'TASK_NOT_CANCELABLE'],
  [-32004, 'UNSUPPORTED_OPERATION'],
  [-32005, 'CONTENT_TYPE_NOT_SUPPORTED'],
  [-32009, 'VERSION_NOT_SUPPORTED']
]);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = (value) => typeof value === 'string' && value.trim().length > 0;
const values = (value) => Array.isArray(value) ? value : [];
const iso = (now) => now().toISOString();

class RpcError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

class ProposalLimitError extends Error {}

const invalidParams = () => new RpcError(-32602, 'Invalid params');
const taskNotFound = () => new RpcError(-32001, 'task not found');

function localAuth(req) {
  return LOOPBACK.test(req.socket.remoteAddress ?? '')
    ? { ok: true, caller: 'local', projects: '*' }
    : { ok: false, status: 401 };
}

function projectFleets(roots, auth, tenant) {
  const fleets = new Map();
  if (!auth.ok) return fleets;
  const allowed = auth.projects === '*' ? null : new Set(auth.projects);
  for (const root of roots) {
    let parent, entries;
    try {
      parent = fs.realpathSync(root);
      entries = fs.readdirSync(parent, { withFileTypes: true });
    } catch { continue; }
    for (const entry of entries) {
      const project = entry.name;
      if (!entry.isDirectory() || fleets.has(project) || (tenant !== undefined && tenant !== project)
        || (allowed && !allowed.has(project))) continue;
      const candidate = `${parent}/${project}`;
      const checked = checkTaskPaths({ projectRoot: candidate }, { roots: [parent] });
      if (!checked.ok) continue;
      let fleet = null;
      try { fleet = JSON.parse(fs.readFileSync(`${checked.projectRoot}/docs/agents/fleet.json`, 'utf8')); }
      catch { /* The registry requires a regular file. An unreadable fleet supplies no skills. */ }
      fleets.set(project, fleet);
    }
  }
  return fleets;
}

function skillIds(project, fleet) {
  const coordinators = fleet?.policy?.coordinators;
  const valid = Array.isArray(coordinators) && coordinators.length > 0
    && coordinators.every((agent) => typeof agent === 'string');
  const excluded = new Set(valid ? coordinators : defaultCoordinators(fleet?.policy));
  const capabilities = new Set();
  for (const lane of values(fleet?.lanes)) {
    if (!isObject(lane) || excluded.has(lane.agent)) continue;
    if (lane.generalist === true) capabilities.add('core');
    for (const capability of values(lane.capabilities)) {
      if (nonempty(capability)) capabilities.add(capability);
    }
  }
  return [...capabilities].sort().map((capability) => `${project}/${capability}`);
}

// Use the assessment store's exclusive lock pattern for both journals.
function withProposalJournalLock(stateDir, fn) {
  const dir = `${stateDir}/a2a`;
  const lock = `${dir}/proposals.jsonl.lock`;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (let i = 0; i < 100; i += 1) {
    let fd;
    try { fd = fs.openSync(lock, 'wx', 0o600); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 30000) fs.unlinkSync(lock); } catch {}
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      continue;
    }
    try { return fn(); }
    finally {
      try { fs.closeSync(fd); } catch {}
      try { fs.unlinkSync(lock); } catch {}
    }
  }
  throw new Error('A2A proposal store is locked');
}

export function withDecisionLock(stateDir, fn, { onBusy } = {}) {
  const lock = `${stateDir}/a2a/proposal-decision.lock`;
  // Serialize stale-lock recovery and release without holding the journal during a decision.
  const fd = withProposalJournalLock(stateDir, () => {
    const existing = fs.statSync(lock, { throwIfNoEntry: false });
    if (existing) {
      if (Date.now() - existing.mtimeMs <= DECISION_LOCK_MAX_AGE_MS) return undefined;
      fs.unlinkSync(lock);
    }
    return fs.openSync(lock, 'wx', 0o600);
  });
  if (fd === undefined) return onBusy?.();

  const ifOwned = (update) => withProposalJournalLock(stateDir, () => {
    const held = fs.fstatSync(fd);
    const current = fs.statSync(lock, { throwIfNoEntry: false });
    if (!current || current.ino !== held.ino || current.dev !== held.dev) return false;
    update();
    return true;
  });
  try {
    return fn(() => ifOwned(() => {
      const at = new Date();
      fs.futimesSync(fd, at, at);
    }));
  } finally {
    try { ifOwned(() => fs.unlinkSync(lock)); }
    finally { fs.closeSync(fd); }
  }
}

function readRecords(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const records = [];
  for (const line of raw.split('\n')) {
    if (!line) continue;
    try {
      const record = JSON.parse(line);
      if (record?.schema === 1 && typeof record.taskId === 'string') records.push(record);
    } catch { /* A torn append is not a record. */ }
  }
  return records;
}

function appendRecord(file, record) {
  const fd = fs.openSync(file, 'a+', 0o600);
  try {
    fs.fchmodSync(fd, 0o600);
    const last = Buffer.alloc(1);
    const { size } = fs.fstatSync(fd);
    // Preserve a torn tail without letting it swallow the next record.
    const prefix = size && fs.readSync(fd, last, 0, 1, size - 1) && last[0] !== 10 ? '\n' : '';
    fs.appendFileSync(fd, prefix + JSON.stringify(record) + '\n');
  } finally { fs.closeSync(fd); }
}

function proposalStore(stateDir, now) {
  const dir = `${stateDir}/a2a`;
  const file = `${dir}/proposals.jsonl`;
  const receipts = `${dir}/receipts.jsonl`;
  const locked = (fn) => withProposalJournalLock(stateDir, fn);
  const latest = () => new Map(readRecords(file).map((proposal) => [proposal.taskId, proposal]));
  function save(proposal, notify) {
    // Append the proposal before emitting its event, then append the notification outcome.
    appendRecord(file, proposal);
    if (!notify) return proposal;
    const notified = notify(proposal);
    try {
      appendRecord(file, notified);
      return notified;
    } catch {
      try { console.error(`[a2a] could not save notification outcome for ${proposal.taskId}`); } catch {}
      return proposal;
    }
  }
  const proposals = {
    list({ project } = {}) {
      return [...latest().values()].reverse()
        .filter((proposal) => project === undefined || proposal.project === project)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    get(taskId) { return latest().get(taskId) ?? null; },
    update(taskId, patch) {
      return locked(() => {
        const proposal = proposals.get(taskId);
        if (!proposal) return null;
        const updated = { ...proposal, updatedAt: iso(now) };
        for (const field of PATCH_FIELDS) {
          if (Object.hasOwn(patch, field)) updated[field] = patch[field];
        }
        return save(updated);
      });
    }
  };
  return {
    locked, latest, proposals, save,
    receipt(caller, messageId) {
      return readRecords(receipts).find((entry) => entry.caller === caller && entry.messageId === messageId);
    },
    receive(caller, messageId, taskId, at) {
      appendRecord(receipts, { schema: 1, caller, messageId, taskId, at });
    }
  };
}

function assessmentFor(id, assessments) {
  const seen = new Set();
  let assessment = id ? assessments.get(id) : null;
  while (assessment && ['cancelled', 'superseded'].includes(assessment.state)
    && assessment.supersededBy && !seen.has(assessment.supersededBy)) {
    seen.add(assessment.supersededBy);
    const successor = assessments.get(assessment.supersededBy);
    if (!successor) break;
    assessment = successor;
  }
  return assessment;
}

function statusFor(proposal, assessment) {
  if (proposal.closed === 'failed' && nonempty(proposal.reason)) return ['FAILED', proposal.reason];
  switch (proposal.state) {
    case 'proposed': return ['SUBMITTED', 'awaiting orchestrator approval'];
    case 'rejected': return ['REJECTED', proposal.reason];
    case 'canceled': return ['CANCELED', proposal.reason || 'canceled'];
  }
  const state = assessment?.state;
  if (state === 'cancelled' || state === 'superseded') return ['CANCELED', proposal.reason || 'canceled'];
  if (state === 'accepted') {
    return nonempty(proposal.mergeCommit) ? ['COMPLETED', proposal.summary] : ['WORKING', 'in review'];
  }
  if (!state || WAITING.has(state)) return ['SUBMITTED', 'approved; waiting for a worker'];
  if (state === 'verifying') return ['WORKING', 'in review'];
  if (state === 'awaiting-orchestrator' || state === 'needs-clarification') {
    if (nonempty(proposal.question)) return ['INPUT_REQUIRED', proposal.question];
  }
  return ['WORKING', 'in progress'];
}

function publicText(value) {
  if (typeof value !== 'string') return '';
  return redactSecrets(value)
    .replace(/(["'`])(?:file:\/\/|[A-Za-z]:[\\/]|\/(?!\/))[^\r\n]*?\1/g, '$1<path>$1')
    .replace(/(?<![\w/])(?:file:\/\/|[A-Za-z]:[\\/]|\/(?!\/))[^\s"'`<>()\[\]{};,]+/g, '<path>');
}

function resultArtifact(proposal, assessment) {
  const verdicts = [];
  for (const result of values(assessment?.steps?.reviewGate?.verdicts)) {
    if (!result?.ok) continue;
    const verdict = result.verdict;
    if (verdict?.verdict !== 'accept' && verdict?.verdict !== 'reject') continue;
    verdicts.push({
      verdict: verdict.verdict,
      findings: values(verdict.findings).map(({ id, severity, summary }) => ({
        id: publicText(id), severity, summary: publicText(summary)
      }))
    });
  }
  return {
    artifactId: 'result', name: 'result',
    parts: [{ data: { summary: publicText(proposal.summary), verdicts, mergeCommit: proposal.mergeCommit } }]
  };
}

function taskView(proposal, assessments) {
  const assessment = proposal.state === 'approved' ? assessmentFor(proposal.assessmentId, assessments) : null;
  const [state, text] = statusFor(proposal, assessment);
  const timestamp = assessment?.updatedAt > proposal.updatedAt ? assessment.updatedAt : proposal.updatedAt;
  return {
    id: proposal.taskId, contextId: proposal.contextId,
    status: {
      state: `TASK_STATE_${state}`, timestamp,
      message: { role: 'ROLE_AGENT', parts: [{ text: publicText(text) }] }
    },
    artifacts: state === 'COMPLETED' ? [resultArtifact(proposal, assessment)] : []
  };
}

function readMessage(message) {
  if (!isObject(message) || message.role !== 'ROLE_USER' || !nonempty(message.messageId)
    || !Array.isArray(message.parts) || message.parts.length === 0
    || (Object.hasOwn(message, 'taskId') && !nonempty(message.taskId))) throw invalidParams();
  const text = [];
  for (const part of message.parts) {
    if (!isObject(part) || NON_TEXT.some((key) => Object.hasOwn(part, key))
      || !Object.hasOwn(part, 'text')) throw new RpcError(-32005, 'Content type not supported');
    if (typeof part.text !== 'string') throw invalidParams();
    text.push(part.text);
  }
  const joined = text.join('\n');
  if (!nonempty(joined)) throw invalidParams();
  return joined;
}

function pageOffset(token) {
  if (token === undefined || token === '') return 0;
  if (typeof token !== 'string' || token.length > 24) throw invalidParams();
  const bytes = Buffer.from(token, 'base64url');
  const text = bytes.toString('utf8');
  const offset = Number(text);
  if (bytes.toString('base64url') !== token || !/^\d+$/.test(text) || !Number.isSafeInteger(offset)) {
    throw invalidParams();
  }
  return offset;
}

async function bodyWithinLimit(req) {
  if (Number(req.headers['content-length']) > MAX_BODY) return null;
  const chunks = [];
  let length = 0;
  // The HTTP handler still needs the socket to send a 413.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length).toString('utf8');
}

function emptyResponse(req, res, statusCode) {
  res.statusCode = statusCode;
  res.end();
  req.resume?.();
}

function jsonResponse(res, json) {
  res.setHeader('Content-Type', 'application/json');
  res.end(json);
}

export function createGateway({
  projectRoots = P.PROJECT_ROOTS,
  stateDir,
  authenticate = localAuth,
  audit = () => {},
  requireVersion = false,
  maxOpenProposals = 20,
  assessments = createAssessmentStore(),
  record = recordCoordination,
  baseUrl,
  version,
  now = () => new Date(),
  randomId = randomUUID
}) {
  const store = proposalStore(stateDir, now);
  const { proposals } = store;
  const url = `${new URL(baseUrl).origin}${RPC_PATH}`;
  const view = (proposal) => taskView(proposal, assessments);
  const isTerminal = (task) => TERMINAL.has(task.status.state.slice('TASK_STATE_'.length));

  function card(auth) {
    const fleets = projectFleets(projectRoots, auth);
    const projects = [...fleets.keys()].sort();
    return {
      name: 'agent2mind fleet',
      description: 'Proposes coding tasks to an Orchestrator-approved fleet. Every task needs human-side approval before work starts.',
      version,
      supportedInterfaces: projects.map((tenant) => ({ url, protocolBinding: 'JSONRPC', protocolVersion: '1.0', tenant })),
      capabilities: { streaming: false, pushNotifications: false, extensions: [], extendedAgentCard: false },
      defaultInputModes: ['text/plain'],
      defaultOutputModes: ['text/plain', 'application/json'],
      skills: projects.flatMap((project) => skillIds(project, fleets.get(project)).map((id) => {
        const capability = id.slice(project.length + 1);
        return {
          id, name: `${capability} (${project})`,
          description: `${capability[0].toUpperCase() + capability.slice(1)} implementation in ${project}. Proposal only; the Orchestrator approves and Hermes picks the worker.`,
          tags: [project, capability]
        };
      })),
      securitySchemes: { bearer: { httpAuthSecurityScheme: { scheme: 'Bearer' } } },
      securityRequirements: [{ bearer: [] }]
    };
  }

  function ownedProposal(id, tenant, caller) {
    const proposal = proposals.get(id);
    if (!proposal || proposal.project !== tenant || proposal.caller !== caller) throw taskNotFound();
    return proposal;
  }

  function emit(type, proposal) {
    const { taskId, project, caller, updatedAt } = proposal;
    let notifyError = 'coordination event write failed';
    try {
      const result = record({ type, at: updatedAt, taskId, project, correlationId: taskId, actor: 'a2a',
        data: { taskId, project, caller } });
      if (isObject(result)) {
        if (result.ok === true) notifyError = undefined;
        else if (result.disabled) notifyError = 'coordination recording is disabled';
      }
    } catch { /* Keep the generic diagnostic if the recorder throws. */ }
    const notified = notifyError === undefined;
    if (!notified) {
      // The console handles stderr stream errors, including asynchronous pipe errors.
      try { console.error(`[a2a] ${type} for ${taskId}: ${notifyError}`); } catch {}
    }
    return type === 'objective.proposed'
      ? { ...proposal, notified, notifyError }
      : { ...proposal, cancelNotified: notified, cancelNotifyError: notifyError };
  }

  function send({ tenant, message, metadata }, caller, fleet) {
    const text = readMessage(message);
    return store.locked(() => {
      const receipt = store.receipt(caller, message.messageId);
      if (receipt) {
        if (message.taskId && message.taskId !== receipt.taskId) throw taskNotFound();
        return view(ownedProposal(receipt.taskId, tenant, caller));
      }
      const at = iso(now);
      if (message.taskId) {
        const proposal = ownedProposal(message.taskId, tenant, caller);
        const task = view(proposal);
        if (isTerminal(task)) throw new RpcError(-32004, 'Unsupported operation');
        store.receive(caller, message.messageId, proposal.taskId, at);
        return view(store.save({
          ...proposal, updatedAt: at, notes: [...proposal.notes, { at, text: text.slice(0, 4000) }]
        }));
      }

      const current = store.latest();
      let open = 0;
      for (const proposal of current.values()) {
        if (proposal.caller === caller && proposal.state === 'proposed' && !proposal.closed) open += 1;
      }
      if (open >= maxOpenProposals) throw new ProposalLimitError();
      const taskId = `a2a-${randomId()}`;
      if (current.has(taskId)) throw new Error('duplicate generated task id');
      const contextId = randomId();
      const skill = skillIds(tenant, fleet).includes(metadata?.skill) ? metadata.skill : null;
      store.receive(caller, message.messageId, taskId, at);
      const proposal = {
        schema: 1, taskId, contextId, caller, project: tenant, skill, request: text.slice(0, 20000),
        notes: [], state: 'proposed', brief: null, assessmentId: null, reason: null, summary: null,
        question: null, createdAt: at, updatedAt: at, channel: 'a2a'
      };
      return view(store.save(proposal, (pending) => emit('objective.proposed', pending)));
    });
  }

  function cancel(tenant, id, caller) {
    const applyCancellation = (canClose) => store.locked(() => {
      const proposal = ownedProposal(id, tenant, caller);
      const task = view(proposal);
      if (isTerminal(task)) throw new RpcError(-32002, 'Task not cancelable');
      const at = iso(now);
      if (canClose && proposal.state === 'proposed') {
        return view(store.save({ ...proposal, state: 'canceled', updatedAt: at }));
      }
      if (!proposal.cancelRequested) {
        const updated = { ...proposal, cancelRequested: at, updatedAt: at };
        return view(store.save(updated, (pending) => emit('objective.cancel.requested', pending)));
      }
      return task;
    });
    if (ownedProposal(id, tenant, caller).state !== 'proposed') return applyCancellation(false);
    return withDecisionLock(stateDir, () => applyCancellation(true), { onBusy: () => applyCancellation(false) });
  }

  function dispatch(method, params, auth) {
    if (!METHODS.has(method)) throw new RpcError(-32601, 'Method not found');
    if (!isObject(params) || !nonempty(params.tenant)) throw invalidParams();
    const { tenant, id } = params;
    const fleets = projectFleets(projectRoots, auth, tenant);
    if (!fleets.has(tenant)) throw taskNotFound();
    const { caller } = auth;
    if (method === 'SendMessage') return { task: send(params, caller, fleets.get(tenant)) };
    if (method === 'ListTasks') {
      const requestedSize = params.pageSize === undefined ? 50 : params.pageSize;
      if (!Number.isInteger(requestedSize) || requestedSize < 1) throw invalidParams();
      const pageSize = Math.min(100, requestedSize);
      const offset = pageOffset(params.pageToken);
      const scoped = proposals.list({ project: tenant }).filter((proposal) => proposal.caller === caller);
      const tasks = scoped.slice(offset, offset + pageSize).map(view);
      const next = offset + tasks.length;
      const nextPageToken = next < scoped.length ? Buffer.from(String(next)).toString('base64url') : '';
      return { tasks, nextPageToken, pageSize, totalSize: scoped.length };
    }
    if (!nonempty(id)) throw invalidParams();
    const task = method === 'CancelTask' ? cancel(tenant, id, caller) : view(ownedProposal(id, tenant, caller));
    return { task };
  }

  async function handle(req, res) {
    const path = req.url.split('?', 1)[0];
    const isCard = req.method === 'GET' && path === CARD_PATH;
    const auditPath = path.replace(/^https?:\/\/[^/]*/i, '') || '/';
    const entry = {
      caller: '-', method: isCard ? 'GET card' : `${req.method} ${auditPath}`, tenant: null, taskId: null, outcome: null
    };
    try {
      const auth = await authenticate(req);
      if (auth?.ok) entry.caller = auth.caller;
      if (Object.hasOwn(req.headers, 'origin')) return emptyResponse(req, res, 403);
      if (!auth?.ok) return emptyResponse(req, res, auth?.status ?? 401);
      const { projects } = auth;
      if (projects !== '*' && !(Array.isArray(projects) && [...projects].every((project) => typeof project === 'string'))) {
        return emptyResponse(req, res, 401);
      }
      if (isCard) {
        const payload = JSON.stringify(card(auth));
        const etag = `"${createHash('sha256').update(payload).digest('hex')}"`;
        res.setHeader('ETag', etag);
        res.setHeader('Cache-Control', 'no-cache');
        const tags = (req.headers['if-none-match'] || '').split(',').map((tag) => tag.trim().replace(/^W\//, ''));
        if (tags.includes('*') || tags.includes(etag)) return emptyResponse(req, res, 304);
        jsonResponse(res, payload);
        entry.outcome = 'ok';
        return;
      }
      if (req.method !== 'POST' || path !== RPC_PATH) return emptyResponse(req, res, 404);

      const protocol = req.headers['a2a-version'];
      if (protocol === undefined && !requireVersion) entry.versionHeader = 'missing';
      const body = await bodyWithinLimit(req);
      if (body === null) return emptyResponse(req, res, 413);
      let id = null;
      let response;
      try {
        let packet;
        try { packet = JSON.parse(body); }
        catch { throw new RpcError(-32700, 'Parse error'); }
        if (typeof packet?.method === 'string') entry.method = packet.method;
        const { tenant, id: taskId, message } = packet?.params ?? {};
        if (typeof tenant === 'string') entry.tenant = tenant;
        const requestedId = packet?.method === 'SendMessage' ? message?.taskId : taskId;
        if (typeof requestedId === 'string') entry.taskId = requestedId;
        const validId = packet?.id === null || typeof packet?.id === 'string' || Number.isFinite(packet?.id);
        if (!isObject(packet) || packet.jsonrpc !== '2.0' || typeof packet.method !== 'string' || !validId) {
          throw new RpcError(-32600, 'Invalid request');
        }
        id = packet.id;
        if (protocol !== '1.0' && (protocol !== undefined || requireVersion)) {
          throw new RpcError(-32009, 'Version not supported');
        }
        response = { result: dispatch(packet.method, packet.params, auth) };
        if (packet.method === 'SendMessage') entry.taskId = response.result.task.id;
      } catch (error) {
        if (error instanceof ProposalLimitError) return emptyResponse(req, res, 429);
        const safe = error instanceof RpcError ? error : new RpcError(-32603, 'Internal error');
        response = { error: { code: safe.code, message: safe.message } };
        const reason = A2A_ERROR_REASONS.get(safe.code);
        if (reason) {
          response.error.data = [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'a2a-protocol.org' }];
        }
      }
      jsonResponse(res, JSON.stringify({ jsonrpc: '2.0', id, ...response }));
      entry.outcome = response.error ? String(response.error.code) : 'ok';
    } catch {
      entry.outcome = '500';
      if (!res.headersSent && !res.destroyed) emptyResponse(req, res, 500);
    } finally {
      // The audit writer takes strings for both HTTP statuses and JSON-RPC codes.
      entry.outcome ??= String(res.statusCode);
      try { await audit(entry); } catch {}
    }
  }

  return { handle, card, proposals };
}
