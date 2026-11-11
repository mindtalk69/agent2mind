import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { readCoordination } from '../src/coordination.mjs';

test('an unreadable JEV key names the path, uid and read error', async () => {
  const prevKey = process.env.TYPESAFE_API_KEY;
  const prevFile = process.env.JEV_KEY_FILE;
  const prevLog = process.env.AGENT2MIND_COORDINATION_LOG;
  const prevShared = process.env.AGENT2MIND_SHARED_COORDINATION_LOG;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-jev-coord-'));
  process.env.AGENT2MIND_COORDINATION_LOG = path.join(dir, 'coordination.jsonl');
  process.env.AGENT2MIND_SHARED_COORDINATION_LOG = path.join(dir, 'shared.jsonl');
  delete process.env.TYPESAFE_API_KEY;
  process.env.JEV_KEY_FILE = path.join(os.tmpdir(), `a2m-missing-key-${process.pid}-${Date.now()}`);
  try {
    const { checkDecision } = await import('../src/jev.mjs');
    const res = await checkDecision({ task: 'smoke test', decision: 'no dispatch' });
    assert.equal(res.ok, false);
    assert.equal(res.error, 'no_api_key');
    assert.equal(res.keyPath, process.env.JEV_KEY_FILE);
    assert.equal(res.readError, 'ENOENT');
    assert.equal(typeof res.uid, 'number');
    assert.match(res.hint, /TYPESAFE_API_KEY/);
    assert.ok(res.coordination && res.coordination.correlationId, 'the check has a stable correlation id');
    const events = readCoordination({ file: process.env.AGENT2MIND_COORDINATION_LOG, shared: process.env.AGENT2MIND_SHARED_COORDINATION_LOG }).events;
    assert.equal(events.length, 2);
    assert.equal(events[0].type, 'jev.check.requested');
    assert.equal(events[1].type, 'jev.check.failed');
    assert.equal(events[0].correlationId, events[1].correlationId);
    assert.equal(events[0].handoffId, events[1].handoffId);
  } finally {
    if (prevKey === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = prevKey;
    if (prevFile === undefined) delete process.env.JEV_KEY_FILE;
    else process.env.JEV_KEY_FILE = prevFile;
    if (prevLog === undefined) delete process.env.AGENT2MIND_COORDINATION_LOG;
    else process.env.AGENT2MIND_COORDINATION_LOG = prevLog;
    if (prevShared === undefined) delete process.env.AGENT2MIND_SHARED_COORDINATION_LOG;
    else process.env.AGENT2MIND_SHARED_COORDINATION_LOG = prevShared;
  }
});
