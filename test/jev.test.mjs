import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

test('an unreadable JEV key names the path, uid and read error', async () => {
  const prevKey = process.env.TYPESAFE_API_KEY;
  const prevFile = process.env.JEV_KEY_FILE;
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
  } finally {
    if (prevKey === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = prevKey;
    if (prevFile === undefined) delete process.env.JEV_KEY_FILE;
    else process.env.JEV_KEY_FILE = prevFile;
  }
});
