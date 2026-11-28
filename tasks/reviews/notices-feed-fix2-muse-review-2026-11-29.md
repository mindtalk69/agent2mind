# Review: notices-feed-fix2 (`agent/codex/notices-feed-fix2`)

- reviewer: muse/muse-spark-1.3
- task: notices-feed-fix2
- base: 262a0d0, head: b283122
- brief: round-3 brief "notices feed reads the agent's own log (T10d part a, round 3)" (on main, `git show main:tasks/...` — the round-3 fix brief; the fix2 branch's own task file is `tasks/agent-codex-notices-feed.md` lineage)
- verdict: **accept**

## What was reviewed

`git diff 262a0d0 b283122` touches exactly the two files the brief allows:

- `src/notices.mjs` (+7/−4): `runFailures` now reads the last 64 KB of `<dir>/.agent.log`
  via `path.join(dir, '.agent.log')` and the last 64 KB of `<dir>.dispatch.log`, joining them
  as `` `${agentLog ?? ''}\n${dispatchLog ?? ''}` `` (`src/notices.mjs:65-69`) so the provider
  refusal is found wherever it lives. Agent log is classified first (it comes first in the
  joined text). The absolute reset-time parse runs on the same joined text
  (`src/notices.mjs:73`). `readLogTail` stays injectable with the same `TAIL_BYTES` for both calls.
- `test/notices.test.mjs` (+~40/−12): `writeRun` fixture now takes separate `agentLog` /
  `dispatchLog`; the rate-limit fixture writes the wrapper summary
  (`[done] codebuddy on ... (exit 0), 0 commit(s) ahead of ...`) to `.dispatch.log` and the
  429 line to `.agent.log`; new tests cover insufficient-balance-only-in-`.agent.log` →
  top-up, and symlinked `.agent.log` → classified from the dispatch log only.

Nothing else changed: `classifyFailure`, `noticeFor`, `collectNotices`, routes and server
wiring are untouched, per the brief's out-of-scope list. Against karpathy-guidelines
rule 10: the change is surgical (only the two listed files), minimal (two reads plus one
join, no new abstraction), and goal-driven (each brief acceptance bullet has a test).

## Lead notes, checked one by one

1. **B1 resolved — provider output is read from `<dir>/.agent.log` as well as
   `<dir>.dispatch.log`: yes.** Both files are read with the same `readTail` safety and
   each call is independently guarded (`try {} catch {}`), so either log may be missing or
   unreadable without breaking the other (`src/notices.mjs:66-68`). Classification runs on
   the joined text with the agent log first, exactly as the brief prescribes.
2. **S1 resolved — the fixture puts the 429 in `.agent.log`: yes.** The `policy-audit`
   fixture writes the 429 line to `agentLog` and only the wrapper summary to `dispatchLog`,
   and asserts the plan-limit notice with the absolute reset — so the test now exercises
   production instead of the old always-`.dispatch.log` path.
3. **readTail safety kept for `.agent.log` (O_NOFOLLOW, regular file): yes.**
   `readTail` itself is unchanged (`src/notices.mjs:39-51`): `O_RDONLY | O_NOFOLLOW |
   O_NONBLOCK`, `fstatSync` + `isFile()` guard, `null` on any error. The symlinked-`.agent.log`
   test uses the real default `readTail` (no injection), so it genuinely proves the
   ELOOP → `null` → dispatch-log-only path rather than a mocked one.
4. **Real output on this host: confirmed.** I ran `runFailures()` (read-only) on this host:
   6 runs classified as rate_limit x3, credits, killed, auth — **zero `unknown`**. The
   lead reported the same distribution (dsh saw 4 of 5 `unknown` before the fix).

## Findings

### B1 (note, `src/notices.mjs:66-69`) — round-2 blocking issue, now fixed
`runFailures` previously read only `<dir>.dispatch.log`, which holds only the wrapper
summary; the provider's 429/402/auth output lives in `<dir>/.agent.log`. The fix reads both
and classifies on the joined text. Concrete scenario: a run whose dispatch log says only
`[done] codex on foo (exit 0), 0 commit(s) ahead of main` while `.agent.log` holds
`429 usage exceeds frequency limit` now yields a plan-limit notice with reset time instead
of being filtered out or `unknown`. Verified by the `policy-audit` fixture and the live
host probe (no `unknown` classes).
Severity: note (resolved; was blocking in round 2).

### S1 (note, `test/notices.test.mjs:75-100`) — round-2 test gap, now fixed
The old regression test wrote the 429 into `.dispatch.log`, a path production never takes.
The fixture now splits `agentLog` / `dispatchLog` and the rate-limit case puts the 429 in
`.agent.log` with only the wrapper summary in `.dispatch.log`. Verified by reading the
fixture and by the passing suite.
Severity: note (resolved).

## Checks performed

- `git diff 262a0d0 b283122` read in full; scope is exactly the two brief-listed files.
- `node --check src/notices.mjs` (pass).
- `node --test test/notices.test.mjs` — 9/9 pass.
- `npm test` — 1310/1310 pass, 0 fail.
- Read-only `runFailures()` probe on this host: 6 runs → rate_limit x3, credits, killed,
  auth; zero `unknown`.
- Verified `classifyFailure`'s 160-char signal cap is untouched (brief constraint: never
  return or print log text beyond it) and no notice title embeds log text.

## Areas not verified

- Real `.agent.log` content beyond this host's current worktrees (the probe covers what is
  here; other providers' refusal phrasings rely on `classifyFailure`'s existing rules,
  unchanged by this diff).
- No servers on 7317/7417 touched, per constraints; the dashboard feed rendering of the
  new notices was not exercised beyond `collectNotices` unit coverage.
