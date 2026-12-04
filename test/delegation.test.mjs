import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DELEGATION_DEFAULTS, delegationPolicy, evaluateAssignment, validateException,
  planRecovery, planOwnershipTransfer, evaluateIntegration, assignmentRecord,
  completeException, integrationRecord, appendAssignmentRecord, readAssignmentRecords,
  classifyFailure, recoveryForFailure
} from '../src/delegation.mjs';

const worker = (over = {}) => ({
  id: 'codex', lane: 'core implementation', model: 'gpt-5.6-sol',
  ready: true, dispatchable: true, enabled: true,
  capabilities: ['implementation'], permissions: ['workspace-write'],
  capacity: { status: 'idle', activeRuns: 0 },
  ...over
});
const task = (over = {}) => ({
  id: 'T-1', capabilities: ['implementation'], permissions: ['workspace-write'], attempts: 0,
  ...over
});
const exception = (over = {}) => ({
  taskId: 'T-1',
  reason: 'no eligible worker has the deployment permission',
  alternatives: ['codex: no deploy permission', 'pi: no deploy permission'],
  advantage: 'the lead has the documented sudo deployment path',
  files: ['deploy/release.sh'],
  acceptance: ['release completes', 'published checksum matches'],
  limits: { minutes: 10, costUsd: 1 },
  verification: 'bin/release --dry-run',
  review: 'independent reviewer',
  ...over
});

test('a difficult task goes to a capable idle worker, not the Orchestrator', () => {
  const result = evaluateAssignment({ task: task({ difficulty: 'difficult' }), workers: [worker()] });
  assert.equal(result.decision, 'delegate');
  assert.deepEqual(result.selected, { agent: 'codex', model: 'gpt-5.6-sol', lane: 'core implementation' });
  assert.equal(result.orchestrator.permitted, false);
});

test('busy workers cause queuing rather than automatic takeover', () => {
  const result = evaluateAssignment({
    task: task(),
    workers: [worker({ capacity: { status: 'busy', activeRuns: 2 } }), worker({ id: 'pi', capacity: { status: 'busy', activeRuns: 1 } })]
  });
  assert.equal(result.decision, 'queue');
  assert.equal(result.selected, null);
  assert.deepEqual(result.requires, ['wait-for-capacity']);
  assert.match(result.reasons.join(' '), /busy is not incapable/);
  assert.equal(result.orchestrator.permitted, false);
});

test('a failed attempt reassigns to an untried capable lane', () => {
  const result = planRecovery({
    task: task({ attempts: 1, failedAgents: ['codex'] }),
    workers: [worker(), worker({ id: 'pi', model: 'nemotron' })]
  });
  assert.equal(result.action, 'reassign');
  assert.equal(result.agent, 'pi');
  assert.equal(result.queued, false);
});

test('recovery decomposes when no untried lane remains, then escalates', () => {
  const workers = [worker()];
  const decomposed = planRecovery({ task: task({ attempts: 1, failedAgents: ['codex'], decomposable: true }), workers });
  assert.equal(decomposed.action, 'decompose');
  const escalated = planRecovery({ task: task({ attempts: 1, failedAgents: ['codex'] }), workers });
  assert.equal(escalated.action, 'escalate');
  assert.equal(escalated.advisor, 'jev');
});

test('recovery stops when the budget is exhausted instead of cycling', () => {
  const exhausted = planRecovery({ task: task({ attempts: 2 }), workers: [worker()] });
  assert.equal(exhausted.action, 'blocked');
  assert.match(exhausted.reason, /budget exhausted \(2\/2\)/);
  const zero = planRecovery({ task: task({ attempts: 0 }), workers: [worker()], policy: { delegation: { maxDelegatedRecoveryAttempts: 0 } } });
  assert.equal(zero.action, 'blocked');
});

test('a justified exception allows scoped Orchestrator implementation', () => {
  const result = evaluateAssignment({ task: task(), workers: [], evidence: { exception: exception() } });
  assert.equal(result.decision, 'orchestrator-exception');
  assert.equal(result.exception.valid, true);
  assert.deepEqual(result.requires, ['review', 'verification', 'return-to-coordination']);
  const record = assignmentRecord(result, { task: task() });
  assert.equal(record.type, 'exception');
  assert.equal(record.display, 'Orchestrator implementing — exception');
  assert.equal(record.evidence.exception.files[0], 'deploy/release.sh');
});

test('exhausted retries alone do not authorize direct implementation', () => {
  const blocked = evaluateAssignment({ task: task({ attempts: 2 }), workers: [worker()] });
  assert.equal(blocked.decision, 'blocked');
  assert.match(blocked.reasons.join(' '), /no exception record/);
  const justified = evaluateAssignment({ task: task({ attempts: 2 }), workers: [worker()], evidence: { exception: exception() } });
  assert.equal(justified.decision, 'orchestrator-exception');
});

test('the exception records which gate condition it used', () => {
  const noWorker = evaluateAssignment({ task: task(), workers: [], evidence: { exception: exception() } });
  assert.equal(noWorker.decision, 'orchestrator-exception');
  assert.equal(noWorker.condition, 'no-capable-worker');

  const failed = evaluateAssignment({
    task: task({ attempts: 1, failedAgents: ['codex'] }), workers: [worker()], evidence: { exception: exception() }
  });
  assert.equal(failed.condition, 'delegated-approaches-failed');

  const budget = evaluateAssignment({
    task: task({ attempts: 2 }), workers: [worker()], evidence: { exception: exception() }
  });
  assert.equal(budget.condition, 'recovery-budget-exhausted');

  const reserved = evaluateAssignment({
    task: task({ reservedForOrchestrator: true }), workers: [worker()], evidence: { exception: exception() }
  });
  assert.equal(reserved.decision, 'orchestrator-exception');
  assert.equal(reserved.condition, 'reserved-integration');
  assert.match(reserved.reasons.join(' '), /reserves this integration action/);
});

test('an incomplete exception is blocked, never approved with notes', () => {
  const result = evaluateAssignment({
    task: task(), workers: [],
    evidence: { exception: exception({ reason: '', alternatives: [], review: '', files: [] }) }
  });
  assert.equal(result.decision, 'blocked');
  assert.equal(result.exception.valid, false);
  const joined = result.exception.errors.join(' ');
  assert.match(joined, /reason/);
  assert.match(joined, /alternatives/);
  assert.match(joined, /files/);
  assert.match(joined, /review/);
});

test('an exception cannot claim access the Orchestrator does not have', () => {
  const result = evaluateAssignment({
    task: task(), workers: [], orchestrator: { capabilities: ['review'], permissions: ['read-only'] },
    evidence: { exception: exception() }
  });
  assert.equal(result.decision, 'blocked');
  assert.match(result.reasons.join(' '), /does not have the required capability/);
});

test('an exception cannot exceed the configured time or cost limits', () => {
  const result = validateException(exception({ limits: { minutes: 999, costUsd: 99 } }));
  assert.equal(result.valid, false);
  assert.match(result.errors.join(' '), /exceeds the policy maximum/);
});

test('a shared permission or environment blocker prevents takeover', () => {
  for (const sharedBlocker of ['missing permission: deploy', { kind: 'environment', detail: 'no systemd access' }]) {
    const result = evaluateAssignment({
      task: task({ sharedBlocker }), workers: [worker()], evidence: { exception: exception() }
    });
    assert.equal(result.decision, 'blocked');
    assert.equal(result.orchestrator.permitted, false);
    assert.match(result.reasons.join(' '), /shared blocker/);
  }
});

test('cancellation stops further recovery and reassignment', () => {
  const recovery = planRecovery({ task: task({ cancelled: true, attempts: 1 }), workers: [worker({ id: 'pi' })] });
  assert.equal(recovery.action, 'stopped');
  assert.equal(recovery.agent, undefined);
  const assignment = evaluateAssignment({ task: task({ cancelled: true }), workers: [worker()] });
  assert.equal(assignment.decision, 'blocked');
  assert.deepEqual(assignment.requires, ['operator-restart']);
});

test('ownership transfer refuses a live worker and preserves the stopped one changes', () => {
  const live = planOwnershipTransfer({
    task: task(),
    previous: { id: 'codex', status: 'running', changes: ['src/a.mjs'] },
    next: { id: 'pi' }
  });
  assert.equal(live.ok, false);
  assert.match(live.errors.join(' '), /not confirmed stopped/);
  assert.deepEqual(live.preserved.changes, ['src/a.mjs']);

  const stopped = planOwnershipTransfer({
    task: task(),
    previous: { id: 'codex', status: 'failed', changes: ['src/a.mjs'], artifacts: ['branch codex/T-1'], evidence: ['verify failed: 2 tests'] },
    next: { id: 'pi' }
  });
  assert.equal(stopped.ok, true);
  assert.equal(stopped.claim.state, 'transferred');
  assert.deepEqual(stopped.preserved.changes, ['src/a.mjs']);
  assert.deepEqual(stopped.preserved.artifacts, ['branch codex/T-1']);
  assert.deepEqual(stopped.preserved.evidence, ['verify failed: 2 tests']);
});

test('ownership transfer will not bounce a task back to the same worker without evidence', () => {
  const result = planOwnershipTransfer({
    task: task(),
    previous: { id: 'codex', status: 'failed' },
    next: { id: 'codex' }
  });
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /same worker/);
});

test('required review and merge authorization cannot be skipped', () => {
  const base = {
    target: 'main',
    changes: [{ taskId: 'T-1' }],
    checks: [{ name: 'npm test', status: 'pass' }],
    reviews: [{ reviewer: 'lead', status: 'approved' }],
    authorization: { authorized: true }
  };
  assert.equal(evaluateIntegration(base).ok, true);

  const noReview = evaluateIntegration({ ...base, reviews: [] });
  assert.equal(noReview.ok, false);
  assert.match(noReview.errors.join(' '), /at least one required review/);

  const pendingReview = evaluateIntegration({ ...base, reviews: [{ reviewer: 'lead', status: 'pending' }] });
  assert.equal(pendingReview.ok, false);
  assert.match(pendingReview.errors.join(' '), /not approved/);

  const noAuthorization = evaluateIntegration({ ...base, authorization: {} });
  assert.equal(noAuthorization.ok, false);
  assert.match(noAuthorization.errors.join(' '), /not authorized/);

  const protectedBranch = evaluateIntegration({ ...base, target: { branch: 'main', protected: true } });
  assert.equal(protectedBranch.ok, false);
  assert.match(protectedBranch.errors.join(' '), /protection/);

  const conflict = evaluateIntegration({ ...base, conflicts: [{ file: 'src/a.mjs', resolved: false }] });
  assert.equal(conflict.ok, false);
  assert.match(conflict.errors.join(' '), /unresolved/);
});

test('integration requires verification of the combined result, not only branches', () => {
  const result = evaluateIntegration({
    target: 'main',
    changes: [{ taskId: 'T-1' }, { taskId: 'T-2' }],
    checks: [{ name: 'npm test', status: 'pass' }],
    reviews: [{ reviewer: 'lead', status: 'approved' }],
    authorization: { authorized: true }
  });
  assert.equal(result.ok, true);
  assert.match(result.warnings.join(' '), /combined behavior/);
});

test('integration records preserve the gate evidence and are inspectable', () => {
  const gate = evaluateIntegration({ target: 'main', changes: [{ taskId: 'T-1' }], checks: [], reviews: [], authorization: {} });
  const record = integrationRecord(gate, { taskIds: ['T-1'], at: new Date('2026-11-08T00:00:00.000Z') });
  assert.equal(record.type, 'integration');
  assert.equal(record.decision, 'merge-blocked');
  assert.equal(record.target, 'main');
  assert.ok(record.errors.length > 0);
  assert.equal(JSON.stringify(record).includes('private'), false);
});

test('the Orchestrator returns to coordination after exception work', () => {
  const closed = completeException({ taskId: 'T-1' }, { outcome: 'completed' });
  assert.equal(closed.type, 'exception-closed');
  assert.equal(closed.status, 'closed');
  assert.equal(closed.orchestratorMode, 'coordinating');
  assert.equal(closed.outcome, 'completed');
});

test('decision records keep decisions and evidence, never private reasoning', () => {
  const result = evaluateAssignment({ task: task(), workers: [worker()] });
  result.thinking = 'private chain of thought';
  const record = assignmentRecord(result, { task: task(), actor: 'hermes' });
  assert.equal(record.thinking, undefined);
  assert.equal(JSON.stringify(record).includes('private chain of thought'), false);
  assert.equal(record.decision, 'delegate');
  assert.equal(record.taskId, 'T-1');
});

test('decision records append and read back as JSONL', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-assign-'));
  const file = path.join(dir, 'assignments.jsonl');
  const record = assignmentRecord({ decision: 'queue', taskId: 'T-9', reasons: ['busy'], requires: ['wait-for-capacity'] });
  appendAssignmentRecord(file, record);
  appendAssignmentRecord(file, record);
  const rows = readAssignmentRecords(file);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].decision, 'queue');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('policy resolution fills defaults, respects overrides and fails safe', () => {
  assert.deepEqual(delegationPolicy({}), { ...DELEGATION_DEFAULTS });
  const overridden = delegationPolicy({ delegation: { maxDelegatedRecoveryAttempts: 0, directOrchestratorExecution: 'disabled' } });
  assert.equal(overridden.maxDelegatedRecoveryAttempts, 0);
  assert.equal(overridden.directOrchestratorExecution, 'disabled');
  const typo = delegationPolicy({ delegation: { directOrchestratorExecution: 'always', maxDelegatedRecoveryAttempts: -4 } });
  assert.equal(typo.directOrchestratorExecution, 'exception-only');
  assert.equal(typo.maxDelegatedRecoveryAttempts, DELEGATION_DEFAULTS.maxDelegatedRecoveryAttempts);
  const disabled = evaluateAssignment({
    task: task(), workers: [], policy: { delegation: { directOrchestratorExecution: 'disabled' } },
    evidence: { exception: exception() }
  });
  assert.equal(disabled.decision, 'blocked');
});

test('an explicit delegation-first opt-out permits direct work without an exception', () => {
  const result = evaluateAssignment({
    task: task(), workers: [], policy: { delegation: { delegationFirst: false } }
  });
  assert.equal(result.decision, 'orchestrator-exception');
  assert.equal(result.exception.required, false);
  assert.equal(result.orchestrator.permitted, true);
});

test('assign CLI allows an exception or a preparation task when fleet.json has empty lanes', () => {
  const cli = fs.readFileSync(new URL('../src/cli.mjs', import.meta.url), 'utf8');
  assert.match(cli, /if \(fleet\.error \|\| \(!lanes\.length && !exception && !isPreparationTask\(task\)\)\)/);
});

test('classifier: orphaned runs are killed even without exit or log evidence', () => {
  const signal = 'dispatcher not running (orphaned run)';
  assert.deepEqual(classifyFailure({ orphaned: true, log: '', exitCode: null, commits: null }), {
    class: 'killed', signal, exitCode: null, commits: null
  });
  assert.deepEqual(classifyFailure({ orphaned: true, log: 'HTTP 429 Too Many Requests', exitCode: 124, commits: 2 }), {
    class: 'killed', signal, exitCode: 124, commits: 2
  });
});

const cp2LogTail = `src/runs.mjs:96:      const tail = tailOf(logFile, tailBytes);
## agent/codex/completion-orphaned-runs


hook: PostToolUse
hook: PostToolUse
hook: PostToolUse
hook: PostToolUse Completed
hook: PostToolUse Completed
hook: PostToolUse Failed
codex
CP2 is blocked by the file allowlist. \`readRunStatus()\` returns an empty log tail for \`running\` jobs and keeps the resolved worktree path private. Reusing its bounded log reader for confirmed orphans requires a change to [src/completion.mjs](/home/orca/projects/.worktrees/agent2mind/agent-codex-completion-orphaned-runs/src/completion.mjs:19).

I stopped as instructed. The worktree is unchanged, and I did not run tests. May I add \`src/completion.mjs\` to the allowlist so the orphan path can reuse the existing log reader?
hook: Stop
hook: Stop
hook: Stop
hook: Stop Completed
hook: Stop Completed
hook: Stop Failed
tokens used
99,257
CP2 is blocked by the file allowlist. \`readRunStatus()\` returns an empty log tail for \`running\` jobs and keeps the resolved worktree path private. Reusing its bounded log reader for confirmed orphans requires a change to [src/completion.mjs](/home/orca/projects/.worktrees/agent2mind/agent-codex-completion-orphaned-runs/src/completion.mjs:19).

I stopped as instructed. The worktree is unchanged, and I did not run tests. May I add \`src/completion.mjs\` to the allowlist so the orphan path can reuse the existing log reader?
`;

test('classifier: CP2 cleanly stopped to ask for a scope change', () => {
  const failure = classifyFailure({ log: cp2LogTail, exitCode: 0, commits: 0 });
  assert.equal(failure.class, 'question');
  assert.match(failure.question, /May I add/);
  assert.equal(failure.signal, failure.question);
  assert.equal(failure.exitCode, 0);
  assert.equal(failure.commits, 0);

  const recovery = recoveryForFailure(failure, { unknown: 'reassign' });
  assert.equal(recovery.route, 'orchestrator');
  assert.ok(`returned to the orchestrator (${recovery.why})`.includes(failure.question));
});

test('classifier: CP2 needs an exact zero exit and zero commits to count as a question', () => {
  for (const [exitCode, commits] of [[1, 0], [0, 2], [null, 0], [0, null], ['0', 0], [0, '0']]) {
    assert.equal(classifyFailure({ log: cp2LogTail, exitCode, commits }).class, 'unknown');
  }
});

test('classifier: a clean stop without a question or stop phrase stays unknown', () => {
  const log = 'There are files outside the allowed filesystem. No changes made.';
  assert.equal(classifyFailure({ log, exitCode: 0, commits: 0 }).class, 'unknown');
});

test('classifier: punctuation in fenced code or quoted text does not count as a question', () => {
  const code = Array(40).fill('value = count ?? fallback');
  for (const log of [
    '```sh\nread -p Continue?\n```',
    ['~~~~sh', ...code, '~~~', 'read -p Continue?', '~~~~'].join('\n'),
    '  > Is this the right file?  '
  ]) {
    assert.equal(classifyFailure({ log, exitCode: 0, commits: 0 }).class, 'unknown');
  }
});

test('classifier: the question must be in the last 40 meaningful lines', () => {
  const question = 'Can we proceed?';
  const filler = Array(39).fill('Working on the task.');
  for (const line of ['', 'hook: Stop Completed?', 'tokens used', '99,257']) {
    const log = [question, ...filler, ...Array(40).fill(line)].join('\n');
    assert.equal(classifyFailure({ log, exitCode: 0, commits: 0 }).question, question);
  }
  const log = [question, ...filler, 'Finished the review.'].join('\n');
  assert.equal(classifyFailure({ log, exitCode: 0, commits: 0 }).class, 'unknown');
});

test('classifier: the last eligible question takes precedence over stop phrases and existing rules', () => {
  const question = 'Can we use the existing reader?';
  const log = [
    'HTTP 429 Too Many Requests', 'I stopped as instructed.', 'Can we proceed?',
    '```sh', 'read -p Retry?', '```', `  ${question}  `, '> Did the quoted command run?'
  ].join('\n');
  assert.equal(classifyFailure({ log, exitCode: 0, commits: 0 }).question, question);
  assert.equal(classifyFailure({ log, exitCode: 1, commits: 0 }).class, 'rate_limit');
});

test('classifier: the first stop phrase is used when no question ends in punctuation', () => {
  for (const phrase of [
    'MAY I', 'Should I', 'Do you want me to', 'Please confirm', 'I stopped',
    'Stopped as instructed', 'Blocked by the file allowlist', 'Outside files',
    'Outside the files', 'Outside allowed files', 'Outside the allowed files',
    'Awaiting answer', 'Awaiting your decision', 'Awaiting confirmation'
  ]) {
    const line = `${phrase} — see the brief.`;
    const log = `  ${line}  \nI stopped at the boundary.`;
    assert.deepEqual(classifyFailure({ log, exitCode: 0, commits: 0 }), {
      class: 'question', signal: line, question: line, exitCode: 0, commits: 0
    });
  }
});

test('classifier: the reported question is limited to 400 characters', () => {
  const question = 'x'.repeat(400);
  const log = `  ${question} extra text?  `;
  assert.deepEqual(classifyFailure({ log, exitCode: 0, commits: 0 }), {
    class: 'question', signal: question, question, exitCode: 0, commits: 0
  });
});

test('recovery: a question always waits for the orchestrator', () => {
  const failure = { class: 'question', question: 'x?' };
  for (const unknown of ['reassign', 'orchestrator']) {
    assert.deepEqual(recoveryForFailure(failure, { unknown }), {
      route: 'orchestrator',
      why: 'the worker stopped to ask: "x?"; answer it in a revised brief for the same worker'
    });
  }
});

/* ---------- codebuddy (Tencent) quota wording ---------------------------------------------- */

test('classifier: codebuddy quota logs map to credits or rate_limit', () => {
  const c = (log) => classifyFailure({ log }).class;
  // A real ~/.codebuddy/logs line (2026-11-28/29): quota gone, the 429 must not win.
  const quotaLine = '{"error_category":"quota","error_subcategory":"quota_balance_exhausted","http_status_code":429}';
  assert.equal(c(quotaLine), 'credits');
  assert.equal(c('quota_balance_exhausted'), 'credits');
  assert.equal(c('error 20097: month allocated quota exceeded'), 'credits');
  assert.equal(c('month allocated quota exceeded'), 'credits');
  // P3 B1: the bare number only counts next to an error marker, never in a path or id.
  assert.equal(c('{"code":20097,"msg":"quota"}'), 'credits');
  assert.equal(c('errcode=20097'), 'credits');
  assert.notEqual(c('Wrote /home/orca/builds/20097/report.json; next task starting'), 'credits');
  // The frequency wording has no 429 and is a rate limit, not a task failure.
  assert.equal(c('usage exceeds frequency limit'), 'rate_limit');
  assert.equal(c('quota_token_limit'), 'rate_limit');
  assert.equal(c('tpm rate limit'), 'rate_limit');
});

test('classifier: pre-existing samples keep their class', () => {
  const c = (log) => classifyFailure({ log }).class;
  assert.equal(c('Provider said: HTTP 429: rate limit exceeded.\nLimit resets at 01:50 (in 49m).'), 'rate_limit');
  assert.equal(c('OpenRouter 402: requested max_tokens exceeds what this key affords'), 'credits');
  assert.equal(c('error (Connect): dns error: failed to lookup address information'), 'network');
});

test('classifier: incidental billing and 402 mentions are not credit failures', () => {
  const c = (log) => classifyFailure({ log }).class;
  assert.equal(c('not ok 12 - billing totals\nAssertionError: expected 402\n# fail 1'), 'task');
  assert.equal(c('Rebuilt billing totals for invoice 402'), 'unknown');
  assert.equal(c('402'), 'unknown');
});

test('classifier: credits signals in test output need a separate provider line', () => {
  const output = [
    'not ok 12 - handles HTTP 402',
    'AssertionError: expected Payment Required',
    '    actual: insufficient credits',
    '    actual: HTTP 429 quota_balance_exhausted',
    '    at test/billing.test.mjs:12:5 (billing hard limit)',
    '# fail 1'
  ].join('\n');
  assert.equal(classifyFailure({ log: output }).class, 'task');
  const failure = classifyFailure({ log: `${output}\nAPI error: usage balance exhausted` });
  assert.equal(failure.class, 'credits');
  assert.equal(failure.signal, 'usage balance exhausted');
});

test('classifier: provider status codes and credits phrases map to credits', () => {
  for (const log of [
    'status 402', 'HTTP 402', 'HTTP/1.1 402', '(status 402', '{"http_status": 402}', '{"http_status_code":402}',
    'error code 402', '402 Payment Required', 'billing hard limit', 'billing details',
    'check your billing', 'billing_not_active', 'insufficient_quota', 'usage balance exhausted',
    'API error (status 402 Payment Required): Grok Build usage balance exhausted'
  ]) {
    assert.equal(classifyFailure({ log }).class, 'credits', log);
  }
});

test('classifier: joined status markers and HTTPError identify a provider 402', () => {
  for (const log of [
    '{"statusCode":402}', '{"httpStatusCode": 402}', '{"status_code":402}',
    '{"httpStatus":402}', '{"HTTPSTATUSCODE":402}', 'HTTPError(402)'
  ]) {
    assert.equal(classifyFailure({ log }).class, 'credits', log);
  }
  assert.equal(classifyFailure({ log: '(402)' }).class, 'unknown');
});

test('classifier: quoted credits rule does not override a runtime rate limit', () => {
  const rule = "  ['credits', /(?<=status )402|(?:payment required|credit balance)/i],";
  const failure = classifyFailure({ log: `${rule}\nHTTP 429 Too Many Requests` });
  assert.equal(failure.class, 'rate_limit');
  assert.equal(failure.signal, '429');
});

test('classifier: provider rules skip fences, diff lines, and regex source', () => {
  for (const log of [
    "+  'payment required'",
    '-Insufficient credits',
    '```js\nInsufficient credits\n```',
    '  ~~~~text\r\nHTTP 401 Unauthorized\r\n~~~\r\nInsufficient credits\r\n  ~~~~',
    '@@ -10,2 +10,3 @@ 402 Payment Required',
    'diff --git a/insufficient credits b/insufficient credits',
    '+++ b/payment required',
    '--- a/payment required',
    '/(?<=status )402|payment required/',
    '/(?:payment required)/',
    '[/payment required/i]',
    'Error:\n+ quote\n20097',
    'Error:\n```\nquote\n```\nUnauthorized'
  ]) {
    assert.equal(classifyFailure({ log }).class, 'unknown', log);
  }
  const log = '```\nInsufficient credits\n```\nError: 402 Payment Required';
  assert.equal(classifyFailure({ log }).class, 'credits');
  assert.equal(classifyFailure({ log: '~~~\nInvalid API key\n~~~\nHTTP 401 Unauthorized' }).signal, '401');
  assert.equal(classifyFailure({ log: 'Error:\nUnauthorized' }).class, 'auth');
  assert.equal(classifyFailure({ log: 'Error:\n20097' }).class, 'credits');
});

test('classifier: non-provider rules still read quoted lines', () => {
  for (const [log, expected] of [
    ['+HTTP 429 Too Many Requests', 'rate_limit'],
    ['~~~\nDNS error\n~~~', 'network'],
    ['-context window exceeded', 'context'],
    ['```\n# fail 1\n```', 'task']
  ]) {
    assert.equal(classifyFailure({ log }).class, expected, log);
  }
});

test('classifier: provider model failures recommend repinning on another lane', () => {
  for (const log of [
    '400 model [hy3] service info not found',
    'HTTP 400: Function tools with reasoning_effort are not supported',
    'Error: model gpt-example not found',
    'The model "gpt-example" does not exist',
    'API error: model gpt-example is not supported',
    'Unknown model: gpt-example',
    'invalid model: gpt-example'
  ]) {
    const failure = classifyFailure({ log });
    assert.equal(failure.class, 'model', log);
    assert.deepEqual(recoveryForFailure(failure), {
      route: 'other', markUnavailable: true, notifyUser: true,
      why: 'the configured model is not served for this agent; repin it'
    });
    assert.equal(classifyFailure({ log: `+    '${log}'` }).class, 'unknown');
    assert.equal(classifyFailure({ log: `AssertionError: expected ${log}\n# fail 1` }).class, 'task');
    assert.equal(classifyFailure({ log: `test/provider.test.mjs | ${log}` }).class, 'unknown');
    assert.equal(classifyFailure({ log: `# Subtest: ${log}\nok 1 - ${log}` }).class, 'unknown');
    assert.equal(classifyFailure({ log: `  const example = '${log}';` }).class, 'unknown');
    assert.equal(classifyFailure({ log: `  assert.match(stderr, '${log}');` }).class, 'unknown');
  }
});
