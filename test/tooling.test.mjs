import test from 'node:test';
import assert from 'node:assert/strict';
import { missingTooling } from '../src/tooling.mjs';

test('missing tooling prints the official install commands', () => {
  const out = missingTooling({
    platform: 'linux',
    tools: { rtk: null, jcm: null, uv: null, uvx: null, jcmCmd: null },
    te: null
  });
  assert.deepEqual(out.map((x) => x.id), ['rtk', 'jcodemunch-mcp', 'TokenEconomizer']);
  assert.match(out[0].install, /rtk-ai\/rtk/);
  assert.match(out[1].install, /astral\.sh\/uv/);
  assert.match(out[2].install, /microsoft\/TokenEconomizer/);
  for (const item of out) assert.ok(item.verify && item.url);
});

test('installed tooling leaves nothing to install', () => {
  const out = missingTooling({
    tools: { rtk: '/bin/rtk', jcm: '/bin/jcodemunch-mcp', uv: '/bin/uv', uvx: null, jcmCmd: '/bin/jcodemunch-mcp' },
    te: '/home/u/TokenEconomizer'
  });
  assert.deepEqual(out, []);
});

test('macOS uses brew for RTK and uv is used when present', () => {
  const out = missingTooling({
    platform: 'darwin',
    tools: { rtk: null, jcm: null, uv: '/bin/uv', uvx: null, jcmCmd: null },
    te: '/home/u/TokenEconomizer'
  });
  assert.equal(out[0].install, 'brew install rtk');
  assert.equal(out[1].install, 'uv tool install jcodemunch-mcp');
});
