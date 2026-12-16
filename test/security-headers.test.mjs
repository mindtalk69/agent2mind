import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FRAME_POLICY, SECURITY_HEADERS, applySecurityHeaders } from '../src/security-headers.mjs';
import { startServer } from './helpers/server.mjs';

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
  assert.match(source, /^import \{ [^}\n]*\bapplySecurityHeaders\b[^}\n]* \} from '\.\/security-headers\.mjs';$/m,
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

test('serves a project icon with separate sandbox and frame policies', { timeout: 90000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'a2m-icon-headers-'));
  let server;
  t.after(async () => {
    await server?.stop();
    rmSync(root, { recursive: true, force: true });
  });

  const project = join(root, 'demo');
  const fleetDir = join(project, 'docs', 'agents');
  mkdirSync(fleetDir, { recursive: true });
  writeFileSync(join(fleetDir, 'fleet.json'), '{"lanes":[]}');
  writeFileSync(join(project, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');

  server = await startServer({
    env: {
      A2M_TOKEN: '', A2M_ASSESSMENTS: 'off', A2M_CAPABILITY_REGISTRY: 'off', OPENROUTER_API_KEY: '',
      AGENT2MIND_DATA: root, AGENT2MIND_STATE: root, AGENT2MIND_AGENT_HOME: root,
      AGENT2MIND_PROJECT_ROOTS: root, AGENT2MIND_DISPATCH: join(root, 'no-agent-dispatch'),
    },
  });
  const response = await new Promise((resolve, reject) => {
    get(`${server.base}/api/projects/icon?name=demo`, { signal: AbortSignal.timeout(60000) }, resolve)
      .on('error', reject);
  });
  response.resume();

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['content-type'], 'image/svg+xml');
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.deepEqual(response.headersDistinct['content-security-policy']?.toSorted(), [
    "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    expectedFramePolicy,
  ]);
});
