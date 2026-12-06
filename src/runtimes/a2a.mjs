// A2A Protocol 1.0.0: https://a2a-protocol.org/v1.0.0/specification/
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile, stat as statFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import * as P from '../paths.mjs';
import { verdictPathFor } from '../review-verdict.mjs';
import { redactSecrets } from '../strategy.mjs';

const A2A_WIRE = Object.freeze({
  protocolVersion: '1.0',
  agentCardPath: '/.well-known/agent-card.json',
  versionHeader: 'A2A-Version',
  jsonRpcVersion: '2.0',
  jsonContentType: 'application/json',
  a2aContentType: 'application/a2a+json',
  bindings: Object.freeze({
    jsonRpc: 'JSONRPC',
    httpJson: 'HTTP+JSON'
  }),
  methods: Object.freeze({
    send: 'SendMessage',
    get: 'GetTask',
    cancel: 'CancelTask'
  }),
  paths: Object.freeze({
    send: 'message:send',
    get: 'tasks',
    cancel: 'tasks'
  }),
  states: Object.freeze({
    submitted: 'submitted',
    working: 'working',
    inputRequired: 'input-required',
    authRequired: 'auth-required',
    completed: 'completed',
    failed: 'failed',
    rejected: 'rejected',
    canceled: 'canceled'
  }),
  role: 'ROLE_USER',
  timeoutMs: 30000,
  cardTtlMs: 5 * 60 * 1000
});

const loopbackHosts = new Set(['127.0.0.1', '::1', 'localhost']);
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const hasControlChar = (path) => /[\u0000-\u001f\u007f]/.test(path);
const execFileAsync = promisify(execFile);
const briefLimit = 256 * 1024;
const reviewDiffLimit = 400 * 1024;
const reviewFileLimit = 128 * 1024;
const reviewFilesLimit = 300 * 1024;
const reviewNamesBufferLimit = 16 * 1024 * 1024;

function execGit(command, args, options) {
  if (args[2] !== 'show') return execFileAsync(command, args, options);

  // Count the full blob and look for NULs while retaining only includable content.
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'ignore'], signal: AbortSignal.timeout(options.timeout)
    });
    const chunks = [];
    let bytes = 0;
    let binary = false;
    child.stdout.on('data', (chunk) => {
      bytes += chunk.length;
      binary ||= chunk.includes(0);
      if (binary || bytes > reviewFileLimit) chunks.length = 0;
      else chunks.push(chunk);
    });
    child.stdout.once('error', reject);
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve({ stdout: Buffer.concat(chunks), bytes, binary });
      else reject(new Error('git show failed'));
    });
  });
}

export function loadA2AConfig({
  file = P.dataFile('runtimes.json'),
  onInvalid = (code) => console.error(`a2a: data/runtimes.json ignored (${code})`)
} = {}) {
  let config;
  try {
    config = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    // JSON parse errors can quote file contents, and read errors can include the path.
    if (error.code !== 'ENOENT') onInvalid(error.code || 'invalid', error.code || 'invalid JSON');
    return null;
  }
  const endpoints = config?.endpoints;
  if (endpoints && typeof endpoints === 'object' && !Array.isArray(endpoints)) return { endpoints };
  onInvalid('invalid', 'endpoints must be an object');
  return null;
}

function safeUrl(raw) {
  let url;
  try { url = new URL(String(raw)); } catch { return null; }
  const hostname = url.hostname.replace(/^\[(.*)\]$/, '$1');
  const allowed = url.protocol === 'https:' || (url.protocol === 'http:' && loopbackHosts.has(hostname));
  if (!allowed || url.username || url.password || url.search || url.hash) return null;
  return url;
}

function endpointFor(endpoints, reference) {
  const name = typeof reference === 'string'
    ? reference
    : reference && typeof reference === 'object'
      && typeof reference.endpoint === 'string'
      ? reference.endpoint
      : null;
  if (typeof name !== 'string' || !name) return null;
  if (!endpoints || typeof endpoints !== 'object' || !own(endpoints, name)) return null;
  const configured = endpoints[name];
  if (!configured || typeof configured !== 'object') return null;
  const url = safeUrl(configured.url);
  if (!url) return null;
  return {
    name,
    url,
    origin: url.origin,
    cardUrl: new URL(A2A_WIRE.agentCardPath, url.origin),
    tokenRef: configured.tokenRef,
    tenant: typeof configured.tenant === 'string' ? configured.tenant : undefined
  };
}

function cleanString(value, token) {
  let text = cleanText(value, token);
  return text.slice(0, 300);
}

function cleanText(value, token) {
  // The exact token must go first: redactSecrets would otherwise shorten a
  // secret-shaped token so redactToken can no longer match it, leaving its tail.
  return redactSecrets(redactToken(String(value ?? ''), token));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function redactToken(text, token) {
  if (!token) return text;
  // Consume secret-shaped characters right after the token too: a longer
  // secret that starts with the token must not leave its tail visible.
  const pattern = new RegExp(`${escapeRegExp(String(token))}[A-Za-z0-9._~+/=-]*`, 'g');
  return text.replace(pattern, '…redacted…');
}

function cleanValue(value, token) {
  if (typeof value === 'string') return cleanText(value, token);
  if (Array.isArray(value)) return value.map((item) => cleanValue(item, token));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      cleanText(key, token),
      cleanValue(item, token)
    ]));
  }
  return value;
}

function failure(error, detail, token) {
  return { ok: false, error, detail: cleanString(detail, token) };
}

function headers(token, hasBody = false, binding = A2A_WIRE.bindings.jsonRpc) {
  const result = {
    accept: `${A2A_WIRE.a2aContentType}, ${A2A_WIRE.jsonContentType}`,
    [A2A_WIRE.versionHeader]: A2A_WIRE.protocolVersion
  };
  if (hasBody) {
    result['content-type'] = binding === A2A_WIRE.bindings.jsonRpc
      ? A2A_WIRE.jsonContentType
      : A2A_WIRE.a2aContentType;
  }
  if (token) result.authorization = `Bearer ${token}`;
  return result;
}

function messageText(message) {
  if (!message || !Array.isArray(message.parts)) return '';
  return message.parts
    .map((part) => part && typeof part.text === 'string' ? part.text : '')
    .filter(Boolean)
    .join('\n');
}

function rpcResult(data, token) {
  if (data && data.error) {
    return failure('a2a_protocol', data.error.message || `A2A error ${data.error.code || ''}`.trim(), token);
  }
  return { ok: true, data: data && Object.hasOwn(data, 'result') ? data.result : data };
}

async function loadBrief(task, read, stat) {
  let text = task?.briefText;
  if (typeof text !== 'string' || !text) {
    if (typeof task?.brief !== 'string' || !task.brief) return { ok: false, error: 'a2a_brief_unreadable' };
    try {
      if ((await stat(task.brief)).size > briefLimit) return { ok: false, error: 'a2a_brief_too_large' };
      text = await read(task.brief, 'utf8');
    } catch { return { ok: false, error: 'a2a_brief_unreadable' }; }
  }
  if (!text) return { ok: false, error: 'a2a_brief_unreadable' };
  if (Buffer.byteLength(text) > briefLimit) return { ok: false, error: 'a2a_brief_too_large' };
  return { ok: true, text };
}

async function reviewMessage(task, text, exec) {
  const { base, head, reportPath } = task.reviewOf;
  if (base.startsWith('-') || head.startsWith('-')) {
    return { ok: false, error: 'a2a_diff_failed' };
  }

  let diff;
  try {
    ({ stdout: diff } = await exec('git', ['-C', task.projectRoot, 'diff', base, head], {
      encoding: 'utf8', maxBuffer: reviewDiffLimit, timeout: 5000
    }));
  } catch (error) {
    const tooLarge = error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
    return { ok: false, error: tooLarge ? 'a2a_diff_too_large' : 'a2a_diff_failed' };
  }
  if (Buffer.byteLength(diff) > reviewDiffLimit) return { ok: false, error: 'a2a_diff_too_large' };

  const changedFiles = [`## Changed files at ${head}`];
  const omitted = [];
  let totalBytes = 0;
  try {
    const { stdout: names } = await exec('git', [
      '-C', task.projectRoot, 'diff', '--name-only', '--diff-filter=AMR', '-z', base, head
    ], { encoding: 'utf8', maxBuffer: reviewNamesBufferLimit, timeout: 5000 });
    for (const path of names.split('\0').slice(0, -1)) {
      if (hasControlChar(path)) {
        omitted.push(`- ${JSON.stringify(path).replaceAll('\u007f', '\\u007f')}: unsafe path`);
        continue;
      }
      const blob = await exec('git', ['-C', task.projectRoot, 'show', `${head}:${path}`], {
        encoding: 'buffer', maxBuffer: Infinity, timeout: 5000
      });
      const content = Buffer.isBuffer(blob.stdout) ? blob.stdout : Buffer.from(blob.stdout);
      const bytes = blob.bytes ?? content.length;
      let reason;
      if (blob.binary ?? content.includes(0)) reason = 'binary';
      else if (bytes > reviewFileLimit) reason = 'over 128 KiB';
      else if (totalBytes + bytes > reviewFilesLimit) reason = 'total limit';
      if (reason) {
        omitted.push(`- ${path} (${bytes} ${bytes === 1 ? 'byte' : 'bytes'}): ${reason}`);
        continue;
      }

      totalBytes += bytes;
      const fileText = content.toString('utf8');
      let fenceLength = 3;
      for (const [backticks] of fileText.matchAll(/`{3,}/g)) {
        fenceLength = Math.max(fenceLength, backticks.length + 1);
      }
      const fence = '`'.repeat(fenceLength);
      const newline = fileText && !fileText.endsWith('\n') ? '\n' : '';
      changedFiles.push(`### ${path}\n${fence}\n${fileText}${newline}${fence}`);
    }
    const { stdout: typeChanged } = await exec('git', [
      '-C', task.projectRoot, 'diff', '--name-only', '--diff-filter=T', '-z', base, head
    ], { encoding: 'utf8', maxBuffer: reviewNamesBufferLimit, timeout: 5000 });
    for (const path of typeChanged.split('\0').slice(0, -1)) {
      omitted.push(hasControlChar(path)
        ? `- ${JSON.stringify(path).replaceAll('\u007f', '\\u007f')}: unsafe path`
        : `- ${path}: type changed`);
    }
  } catch {
    return { ok: false, error: 'a2a_context_failed' };
  }
  if (omitted.length) changedFiles.push(`## Files not included\n${omitted.join('\n')}`);

  return {
    ok: true,
    text: [
      text,
      `## Diff (git diff ${base} ${head})\n${diff}`,
      ...changedFiles,
      '## Reply format\nReturn the verdict artifact only. Set the A2A Artifact `name` field to the exact path below and put the contents in text parts.',
      `- ${verdictPathFor(reportPath)} (JSON)`,
      'Include verdict, reviewer, task, base, head, findings, checks, and unverified in the JSON. Each finding has id, severity, file, line, and summary.',
      'Use the changed files at head to check a claim before you report code as missing; cite only lines you can see.'
    ].join('\n\n')
  };
}

function reviewArtifacts(artifacts, token, reportPath) {
  const expected = typeof reportPath === 'string' && reportPath
    ? [reportPath, verdictPathFor(reportPath)]
    : [];
  const verdictPath = typeof reportPath === 'string' && reportPath ? verdictPathFor(reportPath) : null;
  const files = [];
  let nonTextParts = 0;
  for (const artifact of artifacts) {
    let text = '';
    for (const part of Array.isArray(artifact?.parts) ? artifact.parts : []) {
      if (typeof part?.text === 'string') text += part.text;
      else nonTextParts++;
    }
    if (typeof artifact?.name === 'string') {
      const path = expected.includes(artifact.name) ? artifact.name : cleanText(artifact.name, token);
      files.push({ path, text: cleanText(text, token) });
    }
  }
  if (verdictPath && !files.some((file) => file.path === verdictPath)) {
    return { files: [], nonTextParts, error: 'a2a_review_verdict_missing' };
  }
  return { files, nonTextParts };
}

export function createA2AAdapter({ endpoints, resolveToken, fetchImpl = fetch, now = Date.now } = {}) {
  const serviceCache = new Map();
  const serviceKey = (name, tenant) => JSON.stringify([name, tenant]);

  function forgetService(service) {
    for (const [key, cached] of serviceCache) {
      if (cached === service) serviceCache.delete(key);
    }
  }

  async function authorize(endpoint) {
    if (!endpoint.tokenRef) return { ok: true, token: null };
    try {
      const token = await resolveToken(endpoint.tokenRef);
      if (token == null || token === '') return failure('a2a_network', 'token resolution failed', null);
      return { ok: true, token: String(token) };
    } catch {
      return failure('a2a_network', 'token resolution failed', null);
    }
  }

  async function request(url, token, init = {}) {
    let response;
    try {
      response = await fetchImpl(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(A2A_WIRE.timeoutMs)
      });
    } catch {
      return failure('a2a_network', 'A2A request failed', token);
    }
    if (!response.ok) return failure(`a2a_http_${response.status}`, `A2A HTTP ${response.status}`, token);
    try {
      return { ok: true, data: await response.json() };
    } catch {
      return failure('a2a_network', 'A2A response was not valid JSON', token);
    }
  }

  async function connection(lane) {
    const endpoint = endpointFor(endpoints, lane && lane.a2a);
    if (!endpoint) return failure('a2a_endpoint_not_allowed', 'A2A endpoint is not allowed', null);
    const auth = await authorize(endpoint);
    if (!auth.ok) return auth;

    const configuredTenant = typeof endpoint.tenant === 'string'
      ? endpoint.tenant
      : typeof lane?.a2a?.tenant === 'string'
        ? lane.a2a.tenant
        : undefined;
    const key = serviceKey(endpoint.name, configuredTenant);
    const cached = serviceCache.get(key);
    if (cached && cached.serviceUrl.origin === endpoint.origin && now() < cached.expiresAt) {
      return { ok: true, endpoint, token: auth.token, service: cached };
    }
    serviceCache.delete(key);

    const cardResult = await request(endpoint.cardUrl, auth.token, {
      method: 'GET',
      headers: headers(auth.token)
    });
    if (!cardResult.ok) return cardResult;

    const card = cardResult.data;
    const interfaces = Array.isArray(card && card.supportedInterfaces)
      ? card.supportedInterfaces
      : [];
    const hasSupportedBinding = interfaces.some((candidate) =>
      candidate && (candidate.protocolBinding === A2A_WIRE.bindings.jsonRpc
        || candidate.protocolBinding === A2A_WIRE.bindings.httpJson));
    const service = interfaces.find((candidate) => {
      const binding = candidate && candidate.protocolBinding;
      const supported = binding === A2A_WIRE.bindings.jsonRpc
        || binding === A2A_WIRE.bindings.httpJson;
      const url = supported ? safeUrl(candidate.url) : null;
      return url && url.origin === endpoint.origin
        && (configuredTenant === undefined || candidate.tenant === configuredTenant);
    });
    if (!service) {
      if (configuredTenant !== undefined) {
        return failure(
          'a2a_endpoint_not_allowed',
          'A2A Agent Card does not list the configured tenant',
          auth.token
        );
      }
      return hasSupportedBinding
        ? failure('a2a_endpoint_not_allowed', 'A2A Agent Card service origin is not allowed', auth.token)
        : failure('a2a_protocol', 'A2A Agent Card declares an unsupported binding', auth.token);
    }
    const resolved = {
      serviceUrl: safeUrl(service.url),
      binding: service.protocolBinding,
      tenant: typeof service.tenant === 'string' ? service.tenant : undefined,
      expiresAt: now() + A2A_WIRE.cardTtlMs
    };
    serviceCache.set(key, resolved);
    // Task references store the selected tenant even when dispatch used the card's default.
    if (configuredTenant === undefined && resolved.tenant !== undefined) {
      serviceCache.set(serviceKey(endpoint.name, resolved.tenant), resolved);
    }
    return { ok: true, endpoint, token: auth.token, service: resolved };
  }

  async function call(conn, operation, value) {
    const result = await callService(conn, operation, value);
    if (result.error === 'a2a_network' || result.error === 'a2a_protocol'
      || result.error === 'a2a_http_404' || result.error === 'a2a_http_410') forgetService(conn.service);
    return result;
  }

  async function callService({ service, token }, operation, value) {
    const { serviceUrl, binding, tenant } = service;
    const requestValue = tenant ? { ...value, tenant } : value;
    if (binding === A2A_WIRE.bindings.jsonRpc) {
      const response = await request(serviceUrl, token, {
        method: 'POST',
        headers: headers(token, true),
        body: JSON.stringify({
          jsonrpc: A2A_WIRE.jsonRpcVersion,
          id: randomUUID(),
          method: A2A_WIRE.methods[operation],
          params: requestValue
        })
      });
      return response.ok ? rpcResult(response.data, token) : response;
    }

    const base = `${serviceUrl.toString().replace(/\/?$/, '/')}${tenant ? `${encodeURIComponent(tenant)}/` : ''}`;
    if (operation === 'send') {
      return request(new URL(`./${A2A_WIRE.paths.send}`, base), token, {
        method: 'POST',
        headers: headers(token, true, binding),
        body: JSON.stringify(requestValue)
      });
    }
    if (operation === 'get') {
      return request(new URL(`./${A2A_WIRE.paths.get}/${encodeURIComponent(value.id)}`, base), token, {
        method: 'GET',
        headers: headers(token, false, binding)
      });
    }
    return request(new URL(`./${A2A_WIRE.paths.cancel}/${encodeURIComponent(value.id)}:cancel`, base), token, {
      method: 'POST',
      headers: headers(token, true, binding),
      body: JSON.stringify(requestValue)
    });
  }

  function taskOf(payload) {
    return payload && payload.task ? payload.task : payload;
  }

  async function dispatch({ task, lane, job, exec = execGit, read = readFile, stat = statFile } = {}) {
    const isReview = task?.taskType === 'review';
    const reviewOf = task?.reviewOf;
    if (isReview && ['base', 'head', 'reportPath'].some((key) => typeof reviewOf?.[key] !== 'string' || !reviewOf[key])) {
      return { ok: false, error: 'a2a_review_incomplete' };
    }
    const brief = await loadBrief(task, read, stat);
    if (!brief.ok) return brief;
    let text = `# Task ${task.id ?? ''}: ${task.objective ?? ''}\n\n${brief.text}`;
    if (isReview) {
      const message = await reviewMessage(task, text, exec);
      if (!message.ok) return message;
      text = message.text;
    }
    const conn = await connection(lane);
    if (!conn.ok) return conn;
    const result = await call(conn, 'send', {
      message: {
        messageId: randomUUID(),
        role: A2A_WIRE.role,
        parts: [{ text }],
        metadata: {
          taskId: String(task && task.id || ''),
          jobId: String(job && job.id || '')
        }
      },
      configuration: { returnImmediately: true }
    });
    if (!result.ok) return result;
    const a2aTask = taskOf(result.data);
    if (!a2aTask || typeof a2aTask.id !== 'string' || !a2aTask.id) {
      forgetService(conn.service);
      return failure('a2a_protocol', 'A2A SendMessage did not return a task', conn.token);
    }
    const { tenant } = conn.service;
    return {
      ok: true,
      // Assessment persists the ref and polls without the original lane.
      ref: {
        id: redactToken(a2aTask.id, conn.token),
        endpoint: redactToken(conn.endpoint.name, conn.token),
        ...(tenant !== undefined && { tenant: redactToken(tenant, conn.token) }),
        ...(isReview && { review: true })
      },
      detail: cleanText(messageText(a2aTask.status?.message) || 'A2A task submitted', conn.token)
    };
  }

  async function taskConnection(lane, ref) {
    const target = ref && typeof ref === 'object' ? ref : { id: ref };
    const conn = await connection(lane ?? { a2a: target });
    return conn.ok ? { ...conn, taskId: String(target.id || '') } : conn;
  }

  async function status({ task, lane, ref } = {}) {
    const conn = await taskConnection(lane, ref);
    if (!conn.ok) return conn;
    const result = await call(conn, 'get', { id: conn.taskId });
    if (!result.ok) return result;
    const a2aTask = taskOf(result.data);
    const rawState = String(a2aTask && a2aTask.status && a2aTask.status.state || '')
      .toLowerCase()
      .replace(/^task_state_/, '')
      .replaceAll('_', '-');
    const states = {
      [A2A_WIRE.states.submitted]: 'running',
      [A2A_WIRE.states.working]: 'running',
      [A2A_WIRE.states.inputRequired]: 'question',
      [A2A_WIRE.states.authRequired]: 'question',
      [A2A_WIRE.states.completed]: 'done',
      [A2A_WIRE.states.failed]: 'failed',
      [A2A_WIRE.states.rejected]: 'failed',
      [A2A_WIRE.states.canceled]: 'cancelled',
      cancelled: 'cancelled'
    };
    const statusInfo = a2aTask && a2aTask.status;
    const state = own(states, rawState) ? states[rawState] : 'unknown';
    const artifacts = Array.isArray(a2aTask?.artifacts) ? a2aTask.artifacts : [];
    const isReview = task?.taskType === 'review' || ref?.review === true;
    const review = state === 'done' && isReview
      ? reviewArtifacts(artifacts, conn.token, task?.reviewOf?.reportPath)
      : null;
    let detail = messageText(statusInfo && statusInfo.message);
    if (review?.nonTextParts) {
      detail = [detail, `nonTextParts: ${review.nonTextParts}`].filter(Boolean).join('\n');
    }
    return {
      ...cleanValue({
        state,
        at: statusInfo && statusInfo.timestamp || null,
        detail,
        worktree: false
      }, conn.token),
      artifacts: review ? review.files : cleanValue(artifacts, conn.token)
    };
  }

  async function cancel({ lane, ref } = {}) {
    const conn = await taskConnection(lane, ref);
    if (!conn.ok) return conn;
    const result = await call(conn, 'cancel', { id: conn.taskId });
    if (!result.ok) return result;
    const a2aTask = taskOf(result.data);
    return cleanValue({
      ok: true,
      detail: messageText(a2aTask && a2aTask.status && a2aTask.status.message) || 'A2A task canceled'
    }, conn.token);
  }

  return { id: 'a2a', dispatch, status, cancel };
}
