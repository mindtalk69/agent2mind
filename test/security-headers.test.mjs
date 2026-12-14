import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FRAME_POLICY, SECURITY_HEADERS, applySecurityHeaders } from '../src/security-headers.mjs';

const expectedFramePolicy = "frame-src 'self'; frame-ancestors 'self'";
const expectedHeaders = {
  'x-frame-options': 'SAMEORIGIN',
  'referrer-policy': 'no-referrer',
  'content-security-policy': expectedFramePolicy,
};

test('defines a frozen set of security headers with a frame-only CSP', () => {
  assert.equal(FRAME_POLICY, expectedFramePolicy);
  const directives = FRAME_POLICY.split(';').map(directive => directive.trim().split(/\s+/)[0]);
  assert.deepEqual(directives, ['frame-src', 'frame-ancestors']);
  assert.deepEqual(SECURITY_HEADERS, expectedHeaders);
  assert.ok(Object.isFrozen(SECURITY_HEADERS));
});

test('applies all security headers through setHeader', () => {
  const calls = [];
  applySecurityHeaders({
    setHeader(name, value) { calls.push([name, value]); },
  });
  assert.equal(calls.length, Object.keys(expectedHeaders).length);
  assert.deepEqual(Object.fromEntries(calls), expectedHeaders);
});

test('sets security headers at the start of the request handler', () => {
  const source = readFileSync(new URL('../src/server.mjs', import.meta.url), 'utf8');
  const handler = source.match(/http\.createServer\(async \(req, res\) => \{([\s\S]*?)^\}\);/m)?.[1];
  assert.ok(handler, 'request handler body must be present');
  assert.ok(/^import \{ applySecurityHeaders \} from '\.\/security-headers\.mjs';$/m.test(source),
    'server must import applySecurityHeaders');
  assert.ok(!/x-frame-options|referrer-policy/i.test(source), 'server must use the shared security headers');

  const call = 'applySecurityHeaders(res)';
  assert.equal(source.split(call).length - 1, 1);
  assert.match(handler, /res\.setHeader\('cache-control', 'no-store'\);\s*applySecurityHeaders\(res\);/);

  const callIndex = handler.indexOf(call);
  assert.ok(callIndex < handler.search(/^  try \{/m), 'headers must be set before the handler try block');
  const firstWriteHead = handler.indexOf('res.writeHead');
  assert.ok(callIndex < firstWriteHead, 'headers must be set before every handler writeHead');
});
