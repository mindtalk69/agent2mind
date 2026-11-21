import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assignmentForTask, draftPlan, validatePlan } from '../src/plan.mjs';
import * as lanes from '../src/lane.mjs';

const task = { id: 'T1', taskType: 'api', capabilities: ['api'], objective: 'Implement API', files: ['src/api.mjs'], acceptance: ['works'], verify: 'npm test' };
const worker = { id: 'codex', ready: true, dispatchable: true };

test('typed tasks require declared coverage or explicit generalist opt-in', () => {
  for (const declaration of [{}, { capabilities: [] }, { capabilities: ['core'] }, { generalist: 'true' }]) {
    assert.equal(assignmentForTask(task, [{ ...worker, ...declaration }]).status, 'unassigned');
  }
  for (const declaration of [{ capabilities: ['api'] }, { capability: 'api' }, { generalist: true }]) {
    assert.equal(assignmentForTask(task, [{ ...worker, ...declaration }]).status, 'assigned');
  }
  assert.equal(assignmentForTask({ ...task, capabilities: ['api', 'tests'] }, [{ ...worker, capabilities: ['api'] }]).status, 'unassigned');
  assert.equal(assignmentForTask({ taskType: 'api' }, [worker]).status, 'unassigned');
  assert.equal(assignmentForTask({ taskType: 'api', capabilities: [] }, [worker]).status, 'unassigned');
  assert.equal(assignmentForTask({ capabilities: 'api' }, [{ ...worker, capabilities: ['api'] }]).status, 'assigned');
  assert.equal(assignmentForTask({}, [worker]).status, 'assigned');
  assert.equal(assignmentForTask(task, [{ ...worker, generalist: true, ready: false }]).status, 'unassigned');
});

test('fleet declarations override worker claims and missing coverage blocks with capability details', () => {
  const plan = draftPlan({ id: 'coverage', objective: 'API', tasks: [task] });
  const workers = [{ ...worker, capabilities: ['api'], generalist: true }];
  for (const declaration of [{}, { capabilities: [] }, { capabilities: ['core'] }]) {
    const result = validatePlan(plan, { workers, fleet: { lanes: [{ agent: worker.id, ...declaration }] } });
    const finding = result.blocking.find((row) => row.code === 'no-eligible-lane');
    assert.match(finding.detail, /api/);
    if (!declaration.capabilities?.length) assert.match(finding.detail, /undeclared non-generalist lanes are ineligible/);
  }
  for (const declaration of [{ capabilities: ['api'] }, { generalist: true }]) {
    const result = validatePlan(plan, { workers: [worker], fleet: { lanes: [{ agent: worker.id, ...declaration }] } });
    assert.equal(result.assignments.T1.status, 'assigned');
  }
});

test('coverage reports only enabled, ready, dispatchable lanes', () => {
  assert.deepEqual(lanes.KNOWN_CAPABILITIES, ['core', 'ui', 'api', 'tests', 'perf', 'tail', 'docs', 'migration', 'research', 'review']);
  assert.equal(Object.isFrozen(lanes.KNOWN_CAPABILITIES), true);
  const fleet = { lanes: [
    { agent: 'codex', capabilities: ['core'] },
    { agent: 'undeclared' },
    { agent: 'empty', capabilities: [] },
    { agent: 'disabled', capabilities: ['api'], enabled: false },
    { agent: 'unready', generalist: true, ready: false },
    { agent: 'unsupported', generalist: true, dispatchable: false }
  ] };
  assert.deepEqual(lanes.laneCoverage(fleet, ['core', 'api']), {
    coverage: { core: true, api: false }, byCapability: { core: ['codex'], api: [] }, undeclared: ['undeclared', 'empty'], generalists: []
  });
  fleet.lanes.push({ agent: 'generalist', generalist: true });
  const result = lanes.laneCoverage(fleet.lanes, ['core', 'api']);
  assert.deepEqual(result.coverage, { core: true, api: true });
  assert.deepEqual(result.byCapability.api, ['generalist']);
  assert.deepEqual(result.generalists, ['generalist']);
  assert.deepEqual(lanes.laneCoverage(null, ['api']).coverage, { api: false });
  assert.deepEqual(lanes.laneCoverage({ lanes: 'invalid' }, ['api']).coverage, { api: false });
});

test('lane validation exposes declarations, project coverage and undeclared warning', () => {
  for (const declaration of [{}, { capabilities: ['api'] }, { generalist: true }]) {
    const result = lanes.validateLane({ fleet: { lanes: [{ agent: 'codex', model: 'fixture', ...declaration }] }, scan: [{ id: 'codex', ready: true }] });
    assert.deepEqual(result.lane.capabilities, declaration.capabilities || []);
    assert.equal(result.lane.generalist, declaration.generalist === true);
    assert.equal(result.coverage.coverage.api, !!(declaration.capabilities || declaration.generalist));
    assert.equal(result.warnings.some((warning) => /ineligible for typed tasks/.test(warning)), !declaration.capabilities && !declaration.generalist);
  }
});

test('lane CLI prints capabilities, explicit generalist status and project coverage in text and JSON', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-capabilities-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  const env = { ...process.env, AGENT2MIND_AGENT_HOME: root, AGENT2MIND_STATE: path.join(root, 'state'), AGENT2MIND_PROJECT_ROOTS: path.join(root, 'projects'), AGENT2MIND_DISPATCH: path.join(root, 'missing') };
  for (const declaration of [{}, { capabilities: ['core'] }, { generalist: true }]) {
    fs.writeFileSync(path.join(root, 'docs', 'agents', 'fleet.json'), JSON.stringify({ lanes: [{ agent: 'codex', model: 'fixture', ...declaration }] }));
    const run = (...flags) => {
      const result = spawnSync(process.execPath, ['src/cli.mjs', 'lane', root, ...flags], { env, encoding: 'utf8' });
      assert.ifError(result.error);
      assert.ok([0, 2].includes(result.status), result.stderr);
      return result.stdout;
    };
    const output = run();
    assert.ok(output.includes(declaration.generalist ? 'capabilities: generalist (explicit opt-in)' : declaration.capabilities ? 'capabilities: core' : 'capabilities: (none declared — ineligible for typed tasks)'));
    assert.match(output, /coverage: core=(yes|no) ui=(yes|no) api=(yes|no)/);
    const json = JSON.parse(run('--json'));
    assert.deepEqual(json.capabilities, declaration.capabilities || []);
    assert.equal(json.generalist, declaration.generalist === true);
    assert.equal(json.coverage.coverage.api, declaration.generalist === true);
  }
});
