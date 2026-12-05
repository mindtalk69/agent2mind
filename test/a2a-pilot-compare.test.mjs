import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { buildAdapterOptions, compare } from '../scripts/a2a-pilot-compare.mjs';

const execFileAsync = promisify(execFile);

function verdict(task, overrides = {}) {
  return {
    verdict: 'accept',
    reviewer: 'pilot/test-model',
    task,
    base: 'aaaaaaa',
    head: 'bbbbbbb',
    findings: [],
    checks: ['reviewed diff'],
    unverified: [],
    ...overrides
  };
}

async function setup(t, count = 2) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'a2m-a2a-compare-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const projectRoot = path.join(dir, 'project');
  const outDir = path.join(dir, 'out');
  await fs.mkdir(projectRoot, { recursive: true });
  const jobs = [];
  for (let index = 1; index <= count; index++) {
    const taskId = `task-${index}`;
    const brief = path.join(projectRoot, `${taskId}.md`);
    await fs.writeFile(brief, `Review ${taskId}.\n`);
    jobs.push({
      id: `assessment-${index}`,
      state: 'accepted',
      task: { id: taskId, projectRoot, brief },
      steps: {
        reviewGate: {
          base: 'aaaaaaa',
          head: 'bbbbbbb',
          verdicts: [{
            verdict: verdict(taskId, {
              reviewer: `cli-${index}/model-${index}`,
              findings: index === 2 ? [{
                id: 'N1', severity: 'note', file: 'src/two.mjs', line: 8, summary: 'CLI note.'
              }] : []
            })
          }]
        }
      }
    });
  }
  return { dir, projectRoot, outDir, jobs };
}

function reportNames(job, label = 'round-2') {
  const base = `a2a-pilot-${job.task.id}-${label}`;
  return { base, report: `${base}.md`, verdict: `${base}.verdict.json` };
}

function completedAdapter(t, outcomes) {
  const dispatches = [];
  return {
    dispatches,
    adapter: {
      async dispatch({ task, lane, job }) {
        dispatches.push({ task, lane, job });
        const outcome = outcomes[job.id];
        return outcome?.dispatch || { ok: true, ref: job.id };
      },
      async status({ ref }) {
        return outcomes[ref]?.status || { state: 'done', artifacts: [] };
      }
    }
  };
}

function clock(step = 1000) {
  let value = 10_000;
  return () => {
    const current = value;
    value += step;
    return current;
  };
}

test('passes the token reference to the adapter and resolves it on demand', () => {
  const url = 'http://127.0.0.1:7318';
  const refs = [];
  const fakeKey = 'test-only-key';
  const options = buildAdapterOptions({ url, endpoint: 'pilot', tokenRef: 'adk-pilot' }, (ref) => {
    refs.push(ref);
    return fakeKey;
  });

  assert.deepEqual(options.endpoints, { pilot: { url, tokenRef: 'adk-pilot' } });
  assert.deepEqual(refs, []);
  assert.equal(options.resolveToken('adk-pilot'), fakeKey);
  assert.deepEqual(refs, ['adk-pilot']);
});

test('omitting token-ref keeps the URL-only adapter options', () => {
  const url = 'http://127.0.0.1:7318';
  assert.deepEqual(buildAdapterOptions({ url, endpoint: 'pilot' }), { endpoints: { pilot: { url } } });
});

test('CLI rejects an invalid vault ID and lists the token-ref flag in usage', async (t) => {
  const { dir, outDir } = await setup(t, 1);
  const script = fileURLToPath(new URL('../scripts/a2a-pilot-compare.mjs', import.meta.url));
  await assert.rejects(execFileAsync(process.execPath, [
    script, '--url', 'http://127.0.0.1:7318', '--endpoint', 'pilot', '--label', 'test',
    '--out', outDir, '--token-ref', 'BAD ID!', 'assessment-1'
  ], { env: { ...process.env, AGENT2MIND_ASSESSMENTS: path.join(dir, 'assessments.jsonl') }, timeout: 5000 }), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /--token-ref: provider id must be/);
    assert.match(error.stderr, /^Usage: .*\[--token-ref <vault id>\]/m);
    return true;
  });
});

test('saves both A2A artifacts and compares two valid reviews with the CLI gate', async (t) => {
  const w = await setup(t);
  const outcomes = {};
  for (const job of w.jobs) {
    const names = reportNames(job);
    outcomes[job.id] = {
      status: {
        state: 'done',
        artifacts: [
          { path: `tasks/reviews/${names.report}`, text: `# Review of ${job.task.id}\n` },
          { path: `tasks/reviews/${names.verdict}`, text: JSON.stringify(verdict(job.task.id)) }
        ]
      }
    };
  }
  const fake = completedAdapter(t, outcomes);
  const lane = { runtime: 'a2a', a2a: 'pilot' };
  const result = await compare({
    jobs: w.jobs, adapter: fake.adapter, lane, outDir: w.outDir, label: 'round-2',
    now: clock(), sleep: async () => assert.fail('completed jobs must not sleep'), pollMs: 1
  });

  assert.equal(result.rows.length, 2);
  assert.equal(result.rows.every((row) => row.state === 'done' && row.valid), true);
  assert.deepEqual(result.rows.map((row) => row.savedArtifacts), [
    [reportNames(w.jobs[0]).report, reportNames(w.jobs[0]).verdict],
    [reportNames(w.jobs[1]).report, reportNames(w.jobs[1]).verdict]
  ]);
  for (const job of w.jobs) {
    assert.match(await fs.readFile(path.join(w.outDir, reportNames(job).report), 'utf8'), new RegExp(job.task.id));
    assert.doesNotReject(fs.access(path.join(w.outDir, reportNames(job).verdict)));
  }
  const [first] = fake.dispatches;
  assert.deepEqual(first.lane, lane);
  assert.equal(first.task.id, 'a2a-pilot-task-1');
  assert.equal(first.task.objective, 'Pilot review of task-1 over A2A');
  assert.equal(first.task.taskType, 'review');
  assert.equal(first.task.briefText, 'Review task-1.\n');
  assert.deepEqual(first.task.reviewOf, {
    base: 'aaaaaaa',
    head: 'bbbbbbb',
    reportPath: 'tasks/reviews/a2a-pilot-task-1-round-2.md'
  });

  const report = await fs.readFile(result.reportFile, 'utf8');
  assert.match(report, /\| Task \| A2A duration \(s\) \| Attempts \| A2A verdict \|/);
  assert.match(report, /task-1 \| 1\.000 \| 1 \| accept/);
  assert.match(report, /cli-1\/model-1: accept \(blocking 0; should-fix 0; note 0\)/);
  assert.match(report, /cli-2\/model-2: accept \(blocking 0; should-fix 0; note 1\)/);
});

test('records a failed A2A job and still runs the next review', async (t) => {
  const w = await setup(t);
  const second = reportNames(w.jobs[1]);
  const fake = completedAdapter(t, {
    'assessment-1': { status: { state: 'failed', error: 'a2a_http_500' } },
    'assessment-2': { status: { state: 'done', artifacts: [
      { path: second.report, text: '# Review\n' },
      { path: second.verdict, text: JSON.stringify(verdict('task-2')) }
    ] } }
  });
  const result = await compare({
    jobs: w.jobs, adapter: fake.adapter, lane: { a2a: 'pilot' }, outDir: w.outDir,
    label: 'round-2', now: clock(), sleep: async () => {}, pollMs: 1
  });

  assert.equal(result.rows[0].state, 'failed');
  assert.equal(result.rows[0].error, 'a2a_http_500');
  assert.equal(result.rows[1].valid, true);
  assert.equal(fake.dispatches.length, 2);
  assert.match(await fs.readFile(result.reportFile, 'utf8'), /failed: a2a_http_500/);
});

test('retries provider overload twice with exponential backoff', async (t) => {
  const w = await setup(t, 1);
  const fake = completedAdapter(t, {
    'assessment-1': { status: { state: 'failed', detail: '503 UNAVAILABLE high demand' } }
  });
  const delays = [];
  const result = await compare({
    jobs: w.jobs, adapter: fake.adapter, lane: { a2a: 'pilot' }, outDir: w.outDir, label: 'round-2',
    retries: 2, retryDelayMs: 25, sleep: async (ms) => { delays.push(ms); }
  });

  assert.equal(fake.dispatches.length, 3);
  assert.deepEqual(fake.dispatches[1], fake.dispatches[0]);
  assert.deepEqual(fake.dispatches[2], fake.dispatches[0]);
  assert.deepEqual(delays, [25, 50]);
  assert.equal(result.rows[0].state, 'failed');
  assert.equal(result.rows[0].attempts, 3);
  assert.equal(result.rows[0].error, '503 UNAVAILABLE high demand');
  assert.match(await fs.readFile(result.reportFile, 'utf8'), /\| 3 \| failed: 503 UNAVAILABLE high demand \|/);
});

test('uses the successful verdict after a provider overload', async (t) => {
  const w = await setup(t, 1);
  const names = reportNames(w.jobs[0]);
  const delays = [];
  let dispatches = 0;
  const adapter = {
    async dispatch() { return { ok: true, ref: ++dispatches }; },
    async status({ ref }) {
      if (ref === 1) return { state: 'failed', detail: '503 UNAVAILABLE' };
      return {
        state: 'done',
        detail: 'Review complete',
        artifacts: [{ path: names.verdict, text: JSON.stringify(verdict('task-1')) }]
      };
    }
  };
  const result = await compare({
    jobs: w.jobs, adapter, lane: { a2a: 'pilot' }, outDir: w.outDir, label: 'round-2',
    sleep: async (ms) => { delays.push(ms); }
  });

  assert.equal(dispatches, 2);
  assert.deepEqual(delays, [60000]);
  assert.equal(result.rows[0].state, 'done');
  assert.equal(result.rows[0].attempts, 2);
  assert.equal(result.rows[0].error, null);
  assert.equal(result.rows[0].valid, true);
  assert.equal(result.rows[0].verdict, 'accept');
});

test('uses the successful verdict after two HTTP 503 dispatch failures', async (t) => {
  const w = await setup(t, 1);
  const names = reportNames(w.jobs[0]);
  let dispatches = 0;
  const adapter = {
    async dispatch() {
      if (++dispatches <= 2) return { ok: false, error: 'a2a_http_503', detail: 'Service Unavailable' };
      return { ok: true, ref: 'remote-1' };
    },
    async status() {
      return {
        state: 'done',
        artifacts: [{ path: names.verdict, text: JSON.stringify(verdict('task-1')) }]
      };
    }
  };
  const { rows: [row] } = await compare({
    jobs: w.jobs, adapter, lane: { a2a: 'pilot' }, outDir: w.outDir, label: 'round-2', sleep: async () => {}
  });

  assert.equal(dispatches, 3);
  assert.equal(row.attempts, 3);
  assert.equal(row.state, 'done');
  assert.equal(row.error, null);
  assert.equal(row.valid, true);
  assert.equal(row.verdict, 'accept');
});

for (const { name, outcome, attempts, error } of [
  {
    name: 'retries an HTTP 503 status call failure',
    outcome: { status: { ok: false, error: 'a2a_http_503' } },
    attempts: 2, error: 'a2a_http_503'
  },
  {
    name: 'retries overload reported in dispatch failure detail',
    outcome: { dispatch: { ok: false, error: 'rpc_error', detail: 'Service Unavailable' } },
    attempts: 2, error: 'rpc_error: Service Unavailable'
  },
  {
    name: 'retries overload reported in status call failure detail',
    outcome: { status: { ok: false, error: 'rpc_error', detail: 'provider503Error' } },
    attempts: 2, error: 'rpc_error: provider503Error'
  },
  {
    name: 'retries overload reported in failed state detail',
    outcome: { status: { state: 'failed', error: 'rpc_error', detail: 'provider overloaded' } },
    attempts: 2, error: 'rpc_error: provider overloaded'
  },
  {
    name: 'reports the code and detail without retrying an HTTP 400 dispatch failure',
    outcome: { dispatch: { ok: false, error: 'a2a_http_400', detail: 'bad request' } },
    attempts: 1, error: 'a2a_http_400: bad request'
  },
  {
    name: 'does not retry when 503 is embedded in a request ID',
    outcome: { status: { state: 'failed', detail: 'request id 15030' } },
    attempts: 1, error: 'request id 15030'
  }
]) {
  test(name, async (t) => {
    const w = await setup(t, 1);
    const fake = completedAdapter(t, { 'assessment-1': outcome });
    const { rows: [row] } = await compare({
      jobs: w.jobs, adapter: fake.adapter, lane: { a2a: 'pilot' }, outDir: w.outDir, label: 'round-2',
      retries: 1, sleep: async () => {}
    });

    assert.equal(fake.dispatches.length, attempts);
    assert.equal(row.attempts, attempts);
    assert.equal(row.error, error);
  });
}

for (const { name, detail, retries = 2, error = detail } of [
  { name: 'does not retry a bad request', detail: 'bad request' },
  { name: 'does not retry overload with zero retries', detail: '503 UNAVAILABLE', retries: 0 },
  { name: 'truncates remote error text to 300 characters', detail: 'x'.repeat(400), error: 'x'.repeat(300) }
]) {
  test(name, async (t) => {
    const w = await setup(t, 1);
    const fake = completedAdapter(t, { 'assessment-1': { status: { state: 'failed', detail } } });
    const result = await compare({
      jobs: w.jobs, adapter: fake.adapter, lane: { a2a: 'pilot' }, outDir: w.outDir, label: 'round-2',
      retries, sleep: async () => assert.fail('this failure must not sleep')
    });

    assert.equal(fake.dispatches.length, 1);
    assert.equal(result.rows[0].attempts, 1);
    assert.equal(result.rows[0].error, error);
  });
}

test('a review that remains running becomes timeout after maxPolls', async (t) => {
  const w = await setup(t, 1);
  let polls = 0;
  let sleeps = 0;
  const adapter = {
    async dispatch() { return { ok: true, ref: { id: 'remote-1' } }; },
    async status() { polls++; return { state: 'running' }; }
  };
  const result = await compare({
    jobs: w.jobs, adapter, lane: { a2a: 'pilot' }, outDir: w.outDir, label: 'timeout',
    now: clock(), sleep: async () => { sleeps++; }, pollMs: 1, maxPolls: 3
  });

  assert.equal(result.rows[0].state, 'timeout');
  assert.equal(result.rows[0].valid, false);
  assert.equal(polls, 3);
  assert.equal(sleeps, 2);
});

test('invalid verdict JSON marks the row invalid', async (t) => {
  const w = await setup(t, 1);
  const names = reportNames(w.jobs[0], 'invalid');
  const fake = completedAdapter(t, {
    'assessment-1': { status: { state: 'done', artifacts: [
      { path: names.report, text: '# Review\n' },
      { path: names.verdict, text: '{not json' }
    ] } }
  });
  const result = await compare({
    jobs: w.jobs, adapter: fake.adapter, lane: { a2a: 'pilot' }, outDir: w.outDir,
    label: 'invalid', now: clock(), sleep: async () => {}, pollMs: 1
  });

  assert.equal(result.rows[0].valid, false);
  assert.equal(result.rows[0].verdict, null);
  assert.match(await fs.readFile(result.reportFile, 'utf8'), /\| no \|/);
});

test('unexpected artifact paths are ignored', async (t) => {
  const w = await setup(t, 1);
  const names = reportNames(w.jobs[0], 'paths');
  const fake = completedAdapter(t, {
    'assessment-1': { status: { state: 'done', artifacts: [
      { path: '../x.md', text: 'escape' },
      { path: 'other.md', text: 'other' },
      { path: names.verdict, text: JSON.stringify(verdict('task-1')) }
    ] } }
  });
  const result = await compare({
    jobs: w.jobs, adapter: fake.adapter, lane: { a2a: 'pilot' }, outDir: w.outDir,
    label: 'paths', now: clock(), sleep: async () => {}, pollMs: 1
  });

  assert.deepEqual(result.rows[0].savedArtifacts, [names.verdict]);
  await assert.rejects(fs.access(path.join(w.dir, 'x.md')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(w.outDir, 'other.md')), { code: 'ENOENT' });
});

test('blocking and should-fix A2A findings are listed below the table', async (t) => {
  const w = await setup(t, 1);
  const names = reportNames(w.jobs[0], 'findings');
  const remoteVerdict = verdict('task-1', {
    verdict: 'reject',
    findings: [
      { id: 'B1', severity: 'blocking', file: 'src/broken.mjs', line: 17, summary: 'Fix the parser.' },
      { id: 'S1', severity: 'should-fix', file: 'src/edge.mjs', line: null, summary: 'Cover the edge case.' }
    ]
  });
  const fake = completedAdapter(t, {
    'assessment-1': { status: { state: 'done', artifacts: [
      { path: names.verdict, text: JSON.stringify(remoteVerdict) }
    ] } }
  });
  const result = await compare({
    jobs: w.jobs, adapter: fake.adapter, lane: { a2a: 'pilot' }, outDir: w.outDir,
    label: 'findings', now: clock(), sleep: async () => {}, pollMs: 1
  });
  const report = await fs.readFile(result.reportFile, 'utf8');

  assert.equal(result.rows[0].valid, true);
  assert.match(report, /B1.*blocking.*src\/broken\.mjs:17.*Fix the parser\./);
  assert.match(report, /S1.*should-fix.*src\/edge\.mjs:-.*Cover the edge case\./);
});
