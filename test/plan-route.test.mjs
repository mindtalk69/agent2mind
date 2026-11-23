import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const server = fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8');

function route(startMarker, endMarker) {
  const start = server.indexOf(startMarker);
  assert.notEqual(start, -1, `${startMarker} exists`);
  const end = server.indexOf(endMarker, start);
  assert.notEqual(end, -1, `${endMarker} follows ${startMarker}`);
  return server.slice(start, end);
}

test('/api/plan validates the posted strategy without writing strategy.json', () => {
  const preview = route("url.pathname === '/api/plan'", "url.pathname === '/api/apply'");
  // A stale tab must not be able to roll the strategy file back by previewing.
  assert.doesNotMatch(preview, /saveStrategy/);
  assert.match(preview, /validateStrategy/);
  assert.match(preview, /return json\(res, 400/);
});

test('/api/apply still commits the posted strategy before writing the plan', () => {
  const apply = route("url.pathname === '/api/apply'", "url.pathname === '/api/projects/agents'");
  assert.match(apply, /saveStrategy\(b\.strategy\)/);
  assert.match(apply, /applyPlan/);
});

test('/api/projects/agents writes only the touched projects, and only when asked', () => {
  const assign = route("url.pathname === '/api/projects/agents'", "url.pathname.startsWith('/api/projects/')");
  assert.match(assign, /b\.apply === true/);
  // Global targets (env.sh, agent configs, CLAUDE.md) must never be written from the Projects tab.
  assert.match(assign, /targets\.has\(c\.target\)/);
  assert.match(assign, /`project:\$\{n\}`/);
  assert.match(assign, /applyPlan\(\{ \.\.\.plan, changes, pending: \[\] \}, \{ confirm: true \}\)/);
});
