// A2A gateway caller authentication (GW2, docs/a2a-gateway.md §2, §9).
//
// Callers present `Authorization: Bearer <token>`. Tokens are random, shown once by addCaller, and
// stored only as SHA-256 hashes in a 0600 file inside the 0700 provider vault directory. A loopback
// peer without a token is the local caller with every project; a request carrying proxy headers is
// never treated as loopback, because a reverse proxy on this host would otherwise turn every remote
// caller into "local".
//
// Not isolated: every agent on this machine runs as the same Linux user and can read the vault
// (src/mcp-guard.mjs header). This module protects against remote callers, not local processes.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import * as P from './paths.mjs';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
// Any header a proxy or CDN adds to describe the original client (dsh S1): the whole X-Forwarded-*
// family, Forwarded, Via, and the *-client-ip / *-real-ip / *-connecting-ip variants.
const PROXY_HEADER = /^(?:forwarded|via|x-forwarded-.+|x-original-forwarded-for|.*-client-ip|.*real-ip|.*connecting-ip)$/i;
const MAX_LIMITER_KEYS = 10_000;
const CALLER_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export function callersFile({ stateDir = P.STATE_DIR } = {}) {
  return path.join(stateDir, 'providers', 'a2a-callers.json');
}

const sha256 = (text) => createHash('sha256').update(text).digest();

function readCallers(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    // Non-object entries are dropped, so a corrupt entry can never throw during comparison (dsh N3).
    return Array.isArray(data?.callers) ? data.callers.filter((c) => c && typeof c === 'object' && !Array.isArray(c)) : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw new Error(`a2a callers file unreadable: ${error.code || 'invalid JSON'}`);
  }
}

// mkdirSync's mode applies only on creation; tighten an existing directory too (dsh N4).
function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
}

function writeCallers(file, callers) {
  privateDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ schema: 1, callers }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
}

function validProjects(projects) {
  return projects === '*' || (Array.isArray(projects) && projects.length > 0
    && projects.every((p) => typeof p === 'string' && PROJECT.test(p)));
}

// Returns the plaintext token once; only its hash is stored.
export function addCaller(id, projects, { stateDir = P.STATE_DIR, now = () => new Date() } = {}) {
  if (typeof id !== 'string' || !CALLER_ID.test(id) || id === 'local') throw new Error('caller id must match [a-z0-9._-] and not be "local"');
  if (!validProjects(projects)) throw new Error('projects must be "*" or a nonempty array of project names');
  const file = callersFile({ stateDir });
  const callers = readCallers(file);
  if (callers.some((c) => c.id === id)) throw new Error(`caller ${id} already exists`);
  const token = randomBytes(32).toString('base64url');
  callers.push({ id, tokenSha256: sha256(token).toString('hex'), projects: projects === '*' ? '*' : [...new Set(projects)], createdAt: now().toISOString() });
  writeCallers(file, callers);
  return token;
}

export function removeCaller(id, { stateDir = P.STATE_DIR } = {}) {
  const file = callersFile({ stateDir });
  const callers = readCallers(file);
  const next = callers.filter((c) => c.id !== id);
  if (next.length === callers.length) return false;
  writeCallers(file, next);
  return true;
}

// Never returns hashes.
export function listCallers({ stateDir = P.STATE_DIR } = {}) {
  return readCallers(callersFile({ stateDir })).map(({ id, projects, createdAt, disabled }) => ({ id, projects, createdAt, disabled: !!disabled }));
}

function limiter(limit, windowMs, now) {
  const hits = new Map();
  return (key) => {
    const t = now();
    // Bound memory under many distinct peers (dsh N1): drop expired keys, then refuse new keys.
    if (!hits.has(key) && hits.size >= MAX_LIMITER_KEYS) {
      for (const [k, v] of hits) if (!v.some((at) => t - at < windowMs)) hits.delete(k);
      if (hits.size >= MAX_LIMITER_KEYS) return false;
    }
    const recent = (hits.get(key) || []).filter((at) => t - at < windowMs);
    if (recent.length >= limit) { hits.set(key, recent); return false; }
    recent.push(t);
    hits.set(key, recent);
    return true;
  };
}

export function createAuthenticator({
  stateDir = P.STATE_DIR,
  now = () => Date.now(),
  perMinute = 30
} = {}) {
  const file = callersFile({ stateDir });
  const byPeer = limiter(perMinute, 60_000, now);
  const byCaller = limiter(perMinute, 60_000, now);

  return async function authenticate(req) {
    const headers = req?.headers || {};
    if (headers.origin !== undefined) return { ok: false, status: 403 };
    const peer = String(req?.socket?.remoteAddress || '');
    // Applied before any token comparison, so guessing tokens is rate limited too.
    if (!byPeer(peer)) return { ok: false, status: 429 };

    const proxied = Object.keys(headers).some((h) => PROXY_HEADER.test(h));
    const auth = typeof headers.authorization === 'string' ? headers.authorization : '';
    const match = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(auth);
    if (!match) {
      if (!auth && LOOPBACK.has(peer) && !proxied) return { ok: true, caller: 'local', projects: '*' };
      return { ok: false, status: 401 };
    }

    let callers;
    try { callers = readCallers(file); } catch { return { ok: false, status: 503 }; }
    const presented = sha256(match[1]);
    let found = null;
    // Compare against every entry so timing does not reveal which (or whether any) caller matched.
    for (const c of callers) {
      const stored = Buffer.from(String(c.tokenSha256 || ''), 'hex');
      const equal = stored.length === presented.length && timingSafeEqual(stored, presented);
      if (equal && !found) found = c;
    }
    if (!found || found.disabled || !validProjects(found.projects)) return { ok: false, status: 401 };
    if (!byCaller(found.id)) return { ok: false, status: 429 };
    return { ok: true, caller: found.id, projects: found.projects === '*' ? '*' : [...found.projects] };
  };
}

const AUDIT_FIELDS = ['caller', 'method', 'tenant', 'taskId', 'outcome'];

// One JSONL line per call. Only whitelisted short fields are written: never request text or tokens.
export function createAuditLog({ file = path.join(P.STATE_DIR, 'a2a', 'audit.jsonl'), now = () => new Date() } = {}) {
  return function audit(entry = {}) {
    const line = { at: now().toISOString() };
    for (const key of AUDIT_FIELDS) {
      const value = entry[key];
      line[key] = typeof value === 'string' ? value.slice(0, 120).replace(/[^\x20-\x7e]/g, '?') : null;
    }
    privateDir(path.dirname(file));
    fs.appendFileSync(file, JSON.stringify(line) + '\n', { mode: 0o600 });
    fs.chmodSync(file, 0o600);
  };
}
