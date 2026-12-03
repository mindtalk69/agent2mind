import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addCaller, removeCaller, listCallers, callersFile, createAuthenticator, createAuditLog } from '../src/a2a-auth.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'a2a-auth-'));
const req = (peer, headers = {}) => ({ socket: { remoteAddress: peer }, headers });
const bearer = (token) => ({ authorization: `Bearer ${token}` });

test('a valid bearer token yields the caller and its projects; the plaintext is never stored', async () => {
  const stateDir = tmp();
  const token = addCaller('partner', ['agent2mind'], { stateDir });
  const file = callersFile({ stateDir });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  assert.equal(fs.readFileSync(file, 'utf8').includes(token), false);
  const auth = createAuthenticator({ stateDir });
  assert.deepEqual(await auth(req('203.0.113.5', bearer(token))), { ok: true, caller: 'partner', projects: ['agent2mind'] });
});

test('a wrong, malformed or missing token from a remote peer is 401', async () => {
  const stateDir = tmp();
  addCaller('partner', '*', { stateDir });
  const auth = createAuthenticator({ stateDir });
  assert.deepEqual(await auth(req('203.0.113.5', bearer('x'.repeat(43)))), { ok: false, status: 401 });
  assert.deepEqual(await auth(req('203.0.113.5', { authorization: 'Basic abc' })), { ok: false, status: 401 });
  assert.deepEqual(await auth(req('203.0.113.5')), { ok: false, status: 401 });
});

test('a disabled or removed caller is refused', async () => {
  const stateDir = tmp();
  const token = addCaller('partner', '*', { stateDir });
  const file = callersFile({ stateDir });
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.callers[0].disabled = true;
  fs.writeFileSync(file, JSON.stringify(data));
  const auth = createAuthenticator({ stateDir });
  assert.equal((await auth(req('203.0.113.5', bearer(token)))).status, 401);
  assert.equal(removeCaller('partner', { stateDir }), true);
  assert.equal(removeCaller('partner', { stateDir }), false);
  assert.equal((await auth(req('203.0.113.5', bearer(token)))).status, 401);
});

test('loopback without a token is the local caller; proxy headers make it remote', async () => {
  const auth = createAuthenticator({ stateDir: tmp() });
  assert.deepEqual(await auth(req('127.0.0.1')), { ok: true, caller: 'local', projects: '*' });
  assert.deepEqual(await auth(req('::ffff:127.0.0.1')), { ok: true, caller: 'local', projects: '*' });
  for (const h of ['forwarded', 'x-forwarded-for', 'x-real-ip']) {
    assert.deepEqual(await auth(req('127.0.0.1', { [h]: '198.51.100.7' })), { ok: false, status: 401 }, h);
  }
  // A loopback peer that presents a bad token is not silently downgraded to "local".
  assert.equal((await auth(req('127.0.0.1', bearer('y'.repeat(43))))).status, 401);
});

test('a browser Origin header is refused before anything else', async () => {
  const stateDir = tmp();
  const token = addCaller('partner', '*', { stateDir });
  const auth = createAuthenticator({ stateDir });
  assert.deepEqual(await auth(req('127.0.0.1', { origin: 'http://evil.example' })), { ok: false, status: 403 });
  assert.deepEqual(await auth(req('203.0.113.5', { ...bearer(token), origin: 'null' })), { ok: false, status: 403 });
});

test('requests over the per-minute limit get 429, per peer before the token check and per caller', async () => {
  const stateDir = tmp();
  const token = addCaller('partner', '*', { stateDir });
  let t = 0;
  const auth = createAuthenticator({ stateDir, now: () => t, perMinute: 3 });
  for (let i = 0; i < 3; i++) assert.equal((await auth(req('203.0.113.9', bearer('z'.repeat(43))))).status, 401);
  assert.equal((await auth(req('203.0.113.9', bearer(token)))).status, 429, 'guessing peer is limited even with a valid token');
  for (let i = 0; i < 3; i++) assert.equal((await auth(req(`198.51.100.${i}`, bearer(token)))).ok, true);
  assert.equal((await auth(req('198.51.100.99', bearer(token)))).status, 429, 'caller limit spans peers');
  t = 60_001;
  assert.equal((await auth(req('203.0.113.9', bearer(token)))).ok, true, 'window slides');
});

test('addCaller validates ids and project lists; listCallers never returns hashes', () => {
  const stateDir = tmp();
  assert.throws(() => addCaller('local', '*', { stateDir }), /not be "local"/);
  assert.throws(() => addCaller('Bad Id', '*', { stateDir }), /caller id/);
  assert.throws(() => addCaller('p', 'agent2mind', { stateDir }), /projects must be/);
  assert.throws(() => addCaller('p', [], { stateDir }), /projects must be/);
  assert.throws(() => addCaller('p', ['../etc'], { stateDir }), /projects must be/);
  addCaller('p', ['a', 'a', 'b'], { stateDir });
  assert.throws(() => addCaller('p', '*', { stateDir }), /already exists/);
  const [row] = listCallers({ stateDir });
  assert.deepEqual(Object.keys(row).sort(), ['createdAt', 'disabled', 'id', 'projects']);
  assert.deepEqual(row.projects, ['a', 'b']);
});

test('a stored caller with a malformed project list is refused at authentication', async () => {
  const stateDir = tmp();
  const token = addCaller('partner', ['agent2mind'], { stateDir });
  const file = callersFile({ stateDir });
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.callers[0].projects = 'agent2mind';
  fs.writeFileSync(file, JSON.stringify(data));
  assert.equal((await createAuthenticator({ stateDir })(req('203.0.113.5', bearer(token)))).status, 401);
});

test('an unreadable callers file answers 503, never "local" or a caller', async () => {
  const stateDir = tmp();
  fs.mkdirSync(path.dirname(callersFile({ stateDir })), { recursive: true });
  fs.writeFileSync(callersFile({ stateDir }), '{not json');
  assert.deepEqual(await createAuthenticator({ stateDir })(req('203.0.113.5', bearer('q'.repeat(43)))), { ok: false, status: 503 });
});

test('audit lines carry only whitelisted short fields', () => {
  const file = path.join(tmp(), 'a2a', 'audit.jsonl');
  const audit = createAuditLog({ file, now: () => new Date('2026-12-03T00:00:00Z') });
  audit({ caller: 'partner', method: 'SendMessage', tenant: 'agent2mind', taskId: 'a2a-1', outcome: 'ok', token: 'SECRET', request: 'do things', message: { parts: [] } });
  const text = fs.readFileSync(file, 'utf8');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(text), { at: '2026-12-03T00:00:00.000Z', caller: 'partner', method: 'SendMessage', tenant: 'agent2mind', taskId: 'a2a-1', outcome: 'ok' });
  assert.equal(/SECRET|do things/.test(text), false);
});

test('any proxy or CDN client header makes a loopback request remote (dsh S1)', async () => {
  const auth = createAuthenticator({ stateDir: tmp(), perMinute: 1000 });
  for (const h of ['x-forwarded-proto', 'x-forwarded-host', 'via', 'cf-connecting-ip', 'true-client-ip', 'x-client-ip', 'x-original-forwarded-for', 'fastly-client-ip', 'X-Cluster-Client-IP']) {
    assert.deepEqual(await auth(req('127.0.0.1', { [h.toLowerCase()]: '1' })), { ok: false, status: 401 }, h);
  }
  assert.equal((await auth(req('127.0.0.1', { 'content-type': 'application/json', 'a2a-version': '1.0' }))).caller, 'local');
});

test('non-object caller entries are ignored, never thrown on (dsh N3)', async () => {
  const stateDir = tmp();
  const token = addCaller('partner', '*', { stateDir });
  const file = callersFile({ stateDir });
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.callers.unshift(null, 7, ['x']);
  fs.writeFileSync(file, JSON.stringify(data));
  const auth = createAuthenticator({ stateDir });
  assert.equal((await auth(req('203.0.113.5', bearer(token)))).caller, 'partner');
  assert.equal((await auth(req('203.0.113.5', bearer('w'.repeat(43))))).status, 401);
});

test('an existing loose vault directory and audit file are tightened (dsh N4)', () => {
  const stateDir = tmp();
  const dir = path.dirname(callersFile({ stateDir }));
  fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
  fs.chmodSync(dir, 0o755);
  addCaller('partner', '*', { stateDir });
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  const file = path.join(tmp(), 'a2a', 'audit.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '', { mode: 0o644 });
  fs.chmodSync(file, 0o644);
  createAuditLog({ file })({ caller: 'x' });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('the limiter stays bounded under many distinct peers (dsh N1)', async () => {
  let t = 0;
  const auth = createAuthenticator({ stateDir: tmp(), now: () => t, perMinute: 1 });
  for (let i = 0; i < 10_000; i++) await auth(req(`2001:db8::${i.toString(16)}`));
  assert.equal((await auth(req('2001:db8::ffff:1'))).status, 429, 'new peers refused while the table is full');
  t = 60_001;
  assert.equal((await auth(req('2001:db8::ffff:1'))).status, 401, 'expired keys are evicted, so new peers are served again');
});
