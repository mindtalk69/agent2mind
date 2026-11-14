import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scaffold } from '../src/scaffold.mjs';

function strategy() {
  return {
    agents: [
      { id: 'codex', enabled: true, lane: 'core', model: 'gpt-x', modelFlag: '--model', baseFlags: '' },
      { id: 'agy', enabled: true, lane: 'ui', model: 'gem-x', modelFlag: '--model', baseFlags: '' },
      { id: 'pi', enabled: true, lane: 'tests', model: 'pi-x', modelFlag: '--model', baseFlags: '' }
    ],
    projects: {},
    policy: { maxConcurrent: 3 }
  };
}

test('scaffold writes the selected lanes into fleet.json and both schema docs', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-scaffold-'));
  try {
    const out = scaffold({ name: 'demo', stack: 'node', root, git: false, lanes: ['codex'], strategy: strategy() });
    const dir = out.dir;

    const fleet = JSON.parse(fs.readFileSync(path.join(dir, 'docs', 'agents', 'fleet.json'), 'utf8'));
    assert.deepEqual(fleet.lanes.map((l) => l.agent), ['codex']);

    const agents = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
    const laneSection = agents.split('## Lanes')[1] || '';
    const laneRows = [...laneSection.matchAll(/^\| `([a-z]+)` \|/gm)].map((m) => m[1]);
    assert.deepEqual(laneRows, ['codex'], 'AGENTS.md must not advertise lanes outside fleet.json');

    const claude = fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8');
    assert.match(claude, /Knowledge base keys \(LLM Wiki\)/);
    assert.match(claude, /gist\.github\.com\/karpathy\/442a6bf555914893e9891c11519de94f/);
    assert.match(claude, /No commands detected/);

    const context = fs.readFileSync(path.join(dir, 'CONTEXT.md'), 'utf8');
    assert.match(context, /Fleet-managed project/);

    const policy = fs.readFileSync(path.join(dir, 'docs', 'orchestration-policy.md'), 'utf8');
    assert.match(policy, /# Orchestration policy — demo/);
    assert.match(policy, /Where the lasting rules live/);
    assert.match(policy, /Objective complete — awaiting next task/);
    assert.match(policy, /Capability-based implementation and independent review/);
    const brief = fs.readFileSync(path.join(dir, 'tasks', 'TEMPLATE.md'), 'utf8');
    assert.match(brief, /Incorrect-result impact/);
    assert.match(brief, /Independent reviewer/);
    assert.match(brief, /exact base revision/);
    assert.match(brief, /Review evidence/);
    assert.match(agents, /docs\/orchestration-policy\.md/);
    assert.doesNotMatch(context, /sim-koreksi/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
