// T17d: follow-ups from the T17a round-2 and T17b round-3 reviews.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { privateDispatcherCopy } from '../src/lane.mjs';
import { createAssessor, createAssessmentStore, readProjectFleet } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { createPlanStore } from '../src/plan.mjs';

test('T17a r2 S3: the private dispatcher copy is unaffected by later changes to the checked file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-disp-'));
  const file = path.join(dir, 'agent-dispatch');
  fs.writeFileSync(file, '#!/bin/sh\necho checked\n'); fs.chmodSync(file, 0o755);
  const copy = privateDispatcherCopy(file);
  assert.equal(copy.ok, true, copy.error);
  assert.equal(fs.statSync(copy.path).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.dirname(copy.path)).mode & 0o777, 0o700);
  fs.writeFileSync(file, '#!/bin/sh\necho swapped\n');
  assert.match(fs.readFileSync(copy.path, 'utf8'), /checked/);
  copy.cleanup();
  assert.equal(fs.existsSync(path.dirname(copy.path)), false);
});

test('privateDispatcherCopy reports a missing file instead of throwing', () => {
  const r = privateDispatcherCopy('/nonexistent/agent-dispatch');
  assert.equal(r.ok, false);
  assert.match(r.error, /cannot copy dispatcher/);
});

test('T17b r3 N2: the supervisor reassessment re-checks an untrusted job and holds it when its paths changed', async () => {
  const roots = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-roots-'));
  const project = path.join(roots, 'demo');
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-outside-'));
  fs.mkdirSync(path.join(project, 'docs', 'agents'), { recursive: true });
  const fleetFile = path.join(project, 'docs', 'agents', 'fleet.json');
  fs.writeFileSync(fleetFile, JSON.stringify({ project: 'demo', lanes: [{ agent: 'codex', lane: 'core', model: 'codex-test' }] }));
  fs.writeFileSync(path.join(project, 'brief.md'), '# Task: x\n');
  fs.writeFileSync(path.join(outside, 'evil.md'), '# Task: evil\n');
  const workers = [{ id: 'codex', model: 'codex-test', currentModel: 'codex-test', enabled: true, ready: true, dispatchable: true,
    capabilities: ['core'], tasks: ['core'], permissions: [], capacity: { status: 'idle' }, models: [{ id: 'codex-test', available: true }] }];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-asm-'));
  const a = createAssessor({
    projectRoots: [roots], readRoles: () => ({ roles: { reviewer: { reviewerPolicy: 'disabled' } } }),
    store: createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') }), planStore: createPlanStore({ file: path.join(dir, 'plans.jsonl') }),
    cache: createEvidenceCache({ file: path.join(dir, 'cache.json') }),
    readCaps: () => ({ generatedAt: new Date().toISOString(), agents: workers }), readFleet: readProjectFleet,
    readRegistrySnapshot: () => null, readRegistryVersion: () => null, readEvents: () => [], record: () => ({}), inbox: () => {}, routingLog: () => {},
    aa: async () => ({ ok: false, error: 'offline' }), modelgrep: async () => ({ ok: false, error: 'offline' }), ranking: async () => ({ ok: false, error: 'offline' }),
    assess: async () => ({ ok: true, outcome: 'accept' }), dispatch: async () => ({ ok: true })
  });
  const sub = a.submit({ id: 'pkg', project: 'demo', projectRoot: project, objective: 'x', deliverable: 'x', taskType: 'core', capabilities: ['core'],
    files: ['x'], acceptance: ['x'], verify: 'true', brief: 'brief.md', authorization: { by: 'claude', dispatch: false } }, { channel: 'mcp' });
  assert.equal(sub.ok, true, JSON.stringify(sub));
  const ran = await a.run(sub.job.id);
  assert.equal(ran.job.state, 'qualified');
  // The brief now points outside the project, and the fleet changed (a reassessment trigger).
  fs.rmSync(path.join(project, 'brief.md'));
  fs.symlinkSync(path.join(outside, 'evil.md'), path.join(project, 'brief.md'));
  fs.writeFileSync(fleetFile, JSON.stringify({ project: 'demo', note: 'changed', lanes: [{ agent: 'codex', lane: 'core', model: 'codex-test' }] }));
  const tick = await a.tick();
  assert.equal(tick.triggered.length, 0, JSON.stringify(tick));
  const held = a.deps.store.get(sub.job.id);
  assert.equal(held.state, 'awaiting-orchestrator');
  assert.match(JSON.stringify(held), /reassessment refused/);
});
