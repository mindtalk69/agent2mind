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
