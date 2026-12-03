import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createGateway } from '../src/a2a-gateway.mjs';
import { approveProposal, parseBrief, rejectProposal, setProposalText } from '../src/a2a-approval.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const ID = 'a2a-00000000-0000-4000-8000-000000000001';
const AT = '2026-12-03T12:00:00.000Z';
const REQUEST = 'Untrusted caller wants a different task. '.repeat(5);
const BRIEF = [
  '# Task: Add coverage', '', 'Files:', '- test/widget.test.mjs', '', '## Acceptance criteria',
  '- [ ] Cover empty inputs', '- [x] Exclude checked items', '', '## How to verify',
  '```bash', 'node --test test/widget.test.mjs', '```', '```sh', 'exit 1', '```'
].join('\n');

function setup(t, { skill = 'alpha/tests' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2a-proposals-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const stateDir = path.join(root, 'state');
  const projectRoot = path.join(root, 'alpha');
  const brief = path.join(projectRoot, 'brief.md');
  const fleets = path.join(projectRoot, 'docs', 'agents');
  const journal = path.join(stateDir, 'a2a', 'proposals.jsonl');
  fs.mkdirSync(fleets, { recursive: true });
  fs.writeFileSync(path.join(fleets, 'fleet.json'), '{}');
  fs.writeFileSync(brief, BRIEF);
  fs.mkdirSync(path.dirname(journal), { recursive: true });
  fs.writeFileSync(journal, JSON.stringify({
    schema: 1, taskId: ID, project: 'alpha', caller: 'alice', skill, request: REQUEST,
    notes: [{ text: 'untrusted clarification' }], state: 'proposed', createdAt: AT, updatedAt: AT
  }) + '\n');
  const { proposals } = createGateway({ stateDir, baseUrl: 'http://127.0.0.1' });
  const submissions = [];
  const events = [];
  const options = {
    taskId: ID, brief, stateDir, projectRoots: [root], now: () => new Date(AT),
    assessor: { submit(pkg, opts) { submissions.push({ pkg, opts }); return { ok: true, job: { id: 'asm-1' } }; } },
    record(event) { events.push(event); return { ok: true }; }
  };
  const env = {
    ...process.env, AGENT2MIND_STATE: stateDir, AGENT2MIND_PROJECT_ROOTS: root,
    AGENT2MIND_DATA: path.join(root, 'data'), AGENT2MIND_COORDINATION: 'on',
    AGENT2MIND_ASSESSMENTS: path.join(stateDir, 'assessments.jsonl'),
    AGENT2MIND_COORDINATION_LOG: path.join(stateDir, 'coordination.jsonl'),
    AGENT2MIND_SHARED_COORDINATION_LOG: path.join(stateDir, 'coordination.jsonl')
  };
  const run = (args, input = '') => {
    const stdin = path.join(root, 'stdin');
    const stdout = path.join(root, 'stdout');
    const stderr = path.join(root, 'stderr');
    fs.writeFileSync(stdin, input);
    const stdio = [fs.openSync(stdin, 'r'), fs.openSync(stdout, 'w'), fs.openSync(stderr, 'w')];
    try {
      const result = spawnSync(process.execPath, args, { cwd: ROOT, env, stdio, timeout: 10000 });
      assert.ifError(result.error);
      return { status: result.status, stdout: fs.readFileSync(stdout, 'utf8'), stderr: fs.readFileSync(stderr, 'utf8') };
    } finally {
      for (const fd of stdio) fs.closeSync(fd);
    }
  };
  const cli = (...args) => run(['src/cli.mjs', 'hermes', ...args]);
  return { root, projectRoot, brief, options, submissions, events, proposals, cli, run };
}

test('approval submits only orchestrator brief fields and proposal routing metadata', (t) => {
  const { options, projectRoot, brief, submissions, events, proposals } = setup(t);
  const result = approveProposal({ ...options, brief: 'brief.md', note: 'Reviewed' });
  assert.equal(result.ok, true);
  assert.equal(result.assessmentId, 'asm-1');
  assert.deepEqual(submissions, [{
    pkg: {
      id: ID, project: 'alpha', projectRoot, objective: 'Add coverage', deliverable: 'Add coverage',
      acceptance: ['Cover empty inputs'], files: ['test/widget.test.mjs'], verify: 'node --test test/widget.test.mjs',
      taskType: 'core', capabilities: ['tests'], impact: 'high', brief, base: 'main', channel: 'a2a',
      source: { a2a: ID, caller: 'alice' },
      authorization: { by: 'claude', dispatch: true, at: AT, note: 'Reviewed' }
    },
    opts: { channel: 'a2a' }
  }]);
  assert.ok(!JSON.stringify(submissions[0].pkg).includes(REQUEST));
  assert.ok(!JSON.stringify(submissions[0].pkg).includes('untrusted clarification'));
  assert.equal(proposals.get(ID).state, 'approved');
  assert.equal(proposals.get(ID).brief, brief);
  assert.equal(proposals.get(ID).assessmentId, 'asm-1');
  assert.equal(events[0].type, 'objective.proposal.decided');
  assert.equal(events[0].status, 'approved');
  assert.ok(!JSON.stringify(events).includes(REQUEST));
});

test('briefs without Files or a verification block leave the proposal pending', (t) => {
  const { brief, options, submissions, events, proposals } = setup(t);
  for (const [text, error] of [
    [BRIEF.replace('Files:\n- test/widget.test.mjs', '## Other\n- test/widget.test.mjs'), /Files/i],
    [BRIEF.replace('## How to verify', '## Other'), /verify/i],
    [BRIEF.replace('node --test test/widget.test.mjs', ''), /verify/i]
  ]) {
    fs.writeFileSync(brief, text);
    assert.match(approveProposal(options).error, error);
    assert.equal(proposals.get(ID).state, 'proposed');
  }
  assert.deepEqual(submissions, []);
  assert.deepEqual(events, []);
});

test('approval refuses briefs without a task title or an unchecked acceptance item', async (t) => {
  const { brief, options, submissions, events } = setup(t);
  const journal = path.join(options.stateDir, 'a2a', 'proposals.jsonl');
  const original = fs.readFileSync(journal, 'utf8');
  for (const [label, text, error] of [
    ['missing task heading', BRIEF.replace('# Task: Add coverage', '# Add coverage'), /# Task:/],
    ['empty task title', BRIEF.replace('# Task: Add coverage', '# Task:  '), /# Task:/],
    ['checked item only', BRIEF.replace('- [ ] Cover empty inputs', '- [x] Cover empty inputs'), /Acceptance criteria/],
    ['checklist in another section', BRIEF.replace('## Acceptance criteria', '## Other'), /Acceptance criteria/]
  ]) {
    await t.test(label, () => {
      fs.writeFileSync(brief, text);
      const result = approveProposal(options);
      assert.equal(result.ok, false);
      assert.match(result.error, error);
      assert.equal(fs.readFileSync(journal, 'utf8'), original);
      assert.deepEqual(submissions, []);
      assert.deepEqual(events, []);
    });
  }
});

test('parseBrief ignores section markers in fenced examples and preserves the first verify block', () => {
  assert.deepEqual(parseBrief([
    '# Task: Add coverage', '## Example', '```md', 'Files:', '- sample.txt', '```', '',
    'Files:', '- `test/real.mjs`', '', '## How to verify', '~~~sh', 'node --check test/real.mjs',
    '  # keep indentation', '~~~', '## Acceptance criteria', '- [ ] Cover empty input', '## Other', '- [ ] Ignore'
  ].join('\r\n')), {
    objective: 'Add coverage', files: ['test/real.mjs'],
    verify: 'node --check test/real.mjs\n  # keep indentation', acceptance: ['Cover empty input']
  });
});

test('approval refuses an outside brief and a symlink that escapes the tenant', (t) => {
  const { root, projectRoot, options, submissions, proposals } = setup(t);
  const outside = path.join(root, 'outside.md');
  fs.writeFileSync(outside, BRIEF);
  const link = path.join(projectRoot, 'escape.md');
  fs.symlinkSync(outside, link);
  for (const brief of [outside, '../outside.md', link]) {
    assert.match(approveProposal({ ...options, brief }).error, /brief.*inside/i);
  }
  assert.deepEqual(submissions, []);
  assert.equal(proposals.get(ID).state, 'proposed');
});

test('approval refuses a brief inside another registered project', (t) => {
  const { root, options, proposals, submissions, events } = setup(t);
  const beta = path.join(root, 'beta');
  const fleet = path.join(beta, 'docs', 'agents');
  fs.mkdirSync(fleet, { recursive: true });
  fs.writeFileSync(path.join(fleet, 'fleet.json'), '{}');
  const brief = path.join(beta, 'brief.md');
  fs.writeFileSync(brief, BRIEF);
  assert.match(approveProposal({ ...options, brief }).error, /brief.*inside/i);
  assert.equal(proposals.get(ID).state, 'proposed');
  assert.deepEqual(submissions, []);
  assert.deepEqual(events, []);
});

test('an approved proposal cannot be approved again or rejected', (t) => {
  const { options, submissions, events } = setup(t);
  assert.equal(approveProposal(options).ok, true);
  assert.equal(approveProposal(options).ok, false);
  assert.equal(rejectProposal({ ...options, note: 'Changed my mind' }).ok, false);
  assert.equal(submissions.length, 1);
  assert.equal(events.length, 1);
});

test('approval refuses a legacy closed proposal without submitting or writing a decision', (t) => {
  const { options, submissions, events, proposals } = setup(t);
  const closed = proposals.update(ID, { closed: 'failed', reason: 'Previously closed' });
  assert.equal(approveProposal(options).ok, false);
  assert.deepEqual(proposals.get(ID), closed);
  assert.deepEqual(submissions, []);
  assert.deepEqual(events, []);
});

test('a decision in progress prevents a second decision on the same proposal', (t) => {
  const { options, proposals, events } = setup(t);
  const assessor = {
    submit() {
      assert.equal(rejectProposal({ ...options, note: 'Reject during approval' }).ok, false);
      assert.equal(proposals.get(ID).state, 'proposed');
      return { ok: true, job: { id: 'asm-1' } };
    }
  };
  assert.equal(approveProposal({ ...options, assessor }).ok, true);
  assert.equal(proposals.get(ID).state, 'approved');
  assert.deepEqual(events.map(({ status }) => status), ['approved']);
});

test('a decision lock can be recovered only after ten minutes', (t) => {
  const { options, submissions, proposals } = setup(t);
  const lock = path.join(options.stateDir, 'a2a', 'proposal-decision.lock');
  const time = Math.floor(Date.now() / 1000) * 1000;
  t.mock.method(Date, 'now', () => time);
  fs.writeFileSync(lock, '', { mode: 0o600 });
  const atLimit = new Date(time - 10 * 60000);
  fs.utimesSync(lock, atLimit, atLimit);
  assert.match(approveProposal(options).error, /decision is already in progress/);
  assert.equal(proposals.get(ID).state, 'proposed');
  assert.deepEqual(submissions, []);
  assert.equal(fs.statSync(lock).mtimeMs, atLimit.getTime());

  const expired = new Date(atLimit.getTime() - 1000);
  fs.utimesSync(lock, expired, expired);
  assert.equal(approveProposal(options).ok, true);
  assert.equal(submissions.length, 1);
  assert.equal(fs.existsSync(lock), false);
});

test('approval refreshes its decision lock immediately before submission', (t) => {
  const { options } = setup(t);
  const lock = path.join(options.stateDir, 'a2a', 'proposal-decision.lock');
  const earlier = new Date(Date.now() - 5 * 60000);
  let previousMtime;
  const now = () => {
    fs.utimesSync(lock, earlier, earlier);
    previousMtime = fs.statSync(lock).mtimeMs;
    return new Date(AT);
  };
  const assessor = {
    submit() {
      assert.equal(fs.statSync(lock).mode & 0o777, 0o600);
      assert.ok(fs.statSync(lock).mtimeMs > previousMtime, 'submission needs a refreshed decision lock');
      return { ok: true, job: { id: 'asm-1' } };
    }
  };
  assert.equal(approveProposal({ ...options, now, assessor }).ok, true);
});

test('approval stops before submission if its decision lock was replaced', (t) => {
  const { options, proposals, submissions } = setup(t);
  const lock = path.join(options.stateDir, 'a2a', 'proposal-decision.lock');
  const now = () => {
    fs.unlinkSync(lock);
    fs.writeFileSync(lock, 'replacement', { flag: 'wx', mode: 0o600 });
    return new Date(AT);
  };
  assert.match(approveProposal({ ...options, now }).error, /decision lock expired/);
  assert.equal(proposals.get(ID).state, 'proposed');
  assert.deepEqual(submissions, []);
  assert.equal(fs.readFileSync(lock, 'utf8'), 'replacement');
});

test('a proposal already marked canceled before submission cannot be approved', (t) => {
  const { options, proposals, submissions } = setup(t);
  const now = () => {
    proposals.update(ID, { state: 'canceled' });
    return new Date(AT);
  };
  assert.equal(approveProposal({ ...options, now }).ok, false);
  assert.equal(proposals.get(ID).state, 'canceled');
  assert.deepEqual(submissions, []);
});

test('an assessment refusal leaves the proposal pending', (t) => {
  const { options, events, proposals } = setup(t);
  const assessor = { submit: () => ({ ok: false, error: 'rejected_at_boundary' }) };
  assert.equal(approveProposal({ ...options, assessor }).ok, false);
  assert.equal(proposals.get(ID).state, 'proposed');
  assert.deepEqual(events, []);
});

test('rejection needs a note and records a decision without caller text', (t) => {
  const { options, events, submissions, proposals } = setup(t);
  assert.equal(rejectProposal({ ...options, note: '  ' }).ok, false);
  assert.equal(proposals.get(ID).state, 'proposed');
  assert.deepEqual(events, []);
  assert.equal(rejectProposal({ ...options, note: 'Out of scope' }).ok, true);
  assert.equal(proposals.get(ID).reason, 'Out of scope');
  assert.equal(proposals.get(ID).state, 'rejected');
  assert.deepEqual(submissions, []);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'objective.proposal.decided');
  assert.equal(events[0].status, 'rejected');
  assert.deepEqual(events[0].data, { taskId: ID, project: 'alpha', caller: 'alice' });
  assert.ok(!JSON.stringify(events).includes(REQUEST));
});

test('CLI summary requires an exact 40-hex merge commit', (t) => {
  const { cli, proposals } = setup(t);
  for (const args of [[], ['--merged', 'f'.repeat(39)], ['--merged', 'z'.repeat(40)]]) {
    const result = cli('proposal', ID, '--summary', 'Merged', ...args);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout + result.stderr, /40.hex/i);
    assert.equal(proposals.get(ID).summary, undefined);
  }
  const mergeCommit = 'a0'.repeat(20);
  const result = cli('proposal', ID, '--summary', 'Merged', '--merged', mergeCommit);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(proposals.get(ID).summary, 'Merged');
  assert.equal(proposals.get(ID).mergeCommit, mergeCommit);
});

test('CLI records a proposal question and rejects with the supplied note', (t) => {
  const { cli, proposals } = setup(t);
  const question = cli('proposal', ID, '--question', 'Which inputs?');
  assert.equal(question.status, 0, question.stderr);
  assert.equal(proposals.get(ID).question, 'Which inputs?');
  const rejection = cli('reject', ID, '--note', 'Out of scope');
  assert.equal(rejection.status, 0, rejection.stderr);
  assert.equal(proposals.get(ID).state, 'rejected');
  assert.equal(proposals.get(ID).reason, 'Out of scope');
});

test('CLI refuses to close a proposed proposal as failed without changing its journal', (t) => {
  const { cli, options } = setup(t);
  const journal = path.join(options.stateDir, 'a2a', 'proposals.jsonl');
  const before = fs.readFileSync(journal, 'utf8');
  const result = cli('proposal', ID, '--close-failed', 'Build failed');
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout.trim(),
    'close-failed applies to approved proposals; use reject for a proposal that was never approved');
  assert.equal(fs.readFileSync(journal, 'utf8'), before);
});

test('proposal texts are redacted and capped', (t) => {
  const { options, proposals } = setup(t);
  const key = 'sk-1234567890123456';
  assert.equal(setProposalText({ ...options, question: key + ' '.repeat(10) + 'x'.repeat(2100) }).ok, true);
  assert.equal(proposals.get(ID).question.length, 2000);
  assert.ok(!proposals.get(ID).question.includes(key));
  assert.equal(approveProposal(options).ok, true);
  assert.equal(setProposalText({ ...options, closeFailed: `Build failed: ${key}` }).ok, true);
  assert.equal(proposals.get(ID).reason, 'Build failed: sk-…3456');
});

test('CLI lists a bounded, labeled preview and approves into Hermes without running the assessment', (t) => {
  const { cli, proposals, options } = setup(t);
  const result = cli('proposals', '--project', 'alpha', '--json');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [{
    taskId: ID, project: 'alpha', caller: 'alice', state: 'proposed', createdAt: AT, untrusted: REQUEST.slice(0, 120)
  }]);
  assert.match(cli('proposals').stdout, /untrusted/i);
  assert.deepEqual(JSON.parse(cli('proposals', '--project', 'other', '--json').stdout), []);
  const approve = cli('approve', ID, '--brief', 'brief.md', '--json');
  assert.equal(approve.status, 0, approve.stderr);
  assert.ok(!approve.stdout.includes(REQUEST));
  const { assessmentId } = proposals.get(ID);
  const job = JSON.parse(cli('state', assessmentId, '--json').stdout);
  assert.equal(job.state, 'queued');
  assert.equal(job.task.channel, 'a2a');
  assert.equal(job.task.brief, options.brief);
  assert.ok(!JSON.stringify(job).includes(REQUEST));
});

test('CLI help identifies the proposal project root as the base for relative brief paths', (t) => {
  const { cli } = setup(t);
  const result = cli('help');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /relative --brief paths.*proposal's project root/i);
});

test('MCP approval by Claude queues a job with core capability when the proposal has no skill', (t) => {
  const { run, cli, options, proposals } = setup(t, { skill: null });
  const result = run(['mcp/capabilities.mjs'], JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name: 'a2a_proposal_decide', arguments: { taskId: ID, decision: 'approve', by: 'claude', brief: 'brief.md' }
    }
  }) + '\n');
  assert.equal(result.status, 0, result.stderr);
  const response = JSON.parse(result.stdout).result;
  assert.equal(response.isError, false, response.content[0].text);
  const { assessmentId, state } = JSON.parse(response.content[0].text);
  assert.equal(state, 'approved');
  assert.equal(proposals.get(ID).assessmentId, assessmentId);
  const job = JSON.parse(cli('state', assessmentId, '--json').stdout);
  assert.equal(job.state, 'queued');
  assert.equal(job.task.brief, options.brief);
  assert.equal(job.task.authorization.by, 'claude');
  assert.deepEqual(job.task.capabilities, ['core']);
});

test('MCP advertises the tool and refuses Hermes approval and rejection', (t) => {
  const { run, proposals } = setup(t);
  const calls = [
    { id: 1, method: 'tools/list' },
    ...['approve', 'reject'].map((decision, index) => ({
      id: index + 2, method: 'tools/call', params: {
        name: 'a2a_proposal_decide', arguments: { taskId: ID, decision, by: 'Hermes worker', brief: 'brief.md', note: 'Test' }
      }
    }))
  ];
  const input = calls.map((call) => JSON.stringify({ jsonrpc: '2.0', ...call })).join('\n') + '\n';
  const result = run(['mcp/capabilities.mjs'], input);
  assert.equal(result.status, 0, result.stderr);
  const responses = new Map(result.stdout.trim().split('\n').map((line) => {
    const { id, result } = JSON.parse(line);
    return [id, result];
  }));
  const tool = responses.get(1).tools.find(({ name }) => name === 'a2a_proposal_decide');
  assert.ok(tool.inputSchema.required.includes('by'));
  for (const id of [2, 3]) {
    assert.equal(responses.get(id).isError, true);
    assert.match(JSON.parse(responses.get(id).content[0].text).error, /only the Orchestrator/i);
  }
  assert.equal(proposals.get(ID).state, 'proposed');
  const rejection = run(['mcp/capabilities.mjs'], JSON.stringify({
    jsonrpc: '2.0', id: 4, method: 'tools/call', params: {
      name: 'a2a_proposal_decide', arguments: { taskId: ID, decision: 'reject', by: 'claude', note: 'Out of scope' }
    }
  }) + '\n');
  assert.equal(rejection.status, 0, rejection.stderr);
  assert.equal(JSON.parse(rejection.stdout).result.isError, false);
  assert.equal(proposals.get(ID).state, 'rejected');
});
