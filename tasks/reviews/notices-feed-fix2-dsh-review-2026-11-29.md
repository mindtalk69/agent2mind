# Notices-feed-fix2 independent review (dsh) — T10d part a, round 3

- Date: 2026-11-29
- Type: independent read-only review of `agent/codex/notices-feed-fix2`. No implementation file was changed, no server was started on 7317/7417, and no external network was used.
- Base: `262a0d0` (`agent/codex/notices-feed-fix`). Head: `b283122` (`agent(codex): agent/codex/notices-feed-fix2`).
- Fix-only diff: `git diff 262a0d0 b283122` — `src/notices.mjs` +6/−4, `test/notices.test.mjs` +42/−16. Exactly the brief's two `Files:`.
- Brief: `tasks/agent-codex-notices-feed-fix2.md` (on main). Also checked against `AGENTS.md` § "Current direction" rule 10 (karpathy-guidelines).
- This is the round-3 fix for dsh's round-2 findings B1 (blocking) and S1 (should-fix) in `notices-feed-fix-dsh-review-2026-11-29.md`.

## Verdict

**ACCEPT.** No blocking or should-fix finding. B1 and S1 are resolved, the `readTail` safety property is kept for `.agent.log`, and the brief's tests and full suite pass. The one caveat is that the implementer's own host printout is not committed in the branch; I reproduced the host result independently (below).

## Round-2 blocking finding is resolved — provider output is read from `<dir>/.agent.log`

`src/notices.mjs:65-70` now reads both files through the same `readLogTail` injectable:

- `:67` reads `path.join(dir, '.agent.log')` with `TAIL_BYTES` (65536).
- `:68` reads `<dir>.dispatch.log` as the fallback.
- `:69` joins them as `agentLog + '\n' + dispatchLog`, and `:70` classifies the joined text, so a refusal in either file is found.
- `:73` parses the absolute reset time from the same joined text.

The safety property asked for by the brief is unchanged. `readTail` (`src/notices.mjs:40-50`) still opens with `O_RDONLY | O_NOFOLLOW | O_NONBLOCK` (`:42`) and returns `null` unless `fstat` reports a regular file (`:44-45`). The new symlink test (`test/notices.test.mjs:90-98`) proves the `.agent.log` symlink is not followed: the target contains `HTTP 401 Unauthorized` (auth) and only the dispatch log contains `HTTP 402 insufficient balance` (credits); the run is classified `credits`, so the auth text was never read.

**Real output on this host** (read-only `runFailures()`, no log text printed):

| Run | Class |
|---|---|
| `bais-malware` / `agent-kimi-t9-review-t12` | `rate_limit` |
| `sapa-bnn` / `agent-codex-review-pr15-akses` | `rate_limit` |
| `sapa-bnn` / `agent-codex-review-pr15-push` | `credits` |
| `sapa-bnn` / `agent-hermes-sweep-3` | `rate_limit` |
| `sim-koreksi` / `agent-codebuddy-konverter-bakeoff` | `killed` |
| `sim-koreksi` / `spec-lint-embed-onnx` | `auth` |

Counts: **6 runs — rate_limit ×3, credits ×1, killed ×1, auth ×1, unknown ×0**. This matches the lead note. For comparison, the old dispatch-only logic on the same six runs gives `unknown` for five of six (only the killed run was already correct), so the fix changes the real feed, not just the fixture.

The live feed (`readCoordinationInbox({limit:200})` + `runFailures()` + `readDismissed()`) returns **200 events, 6 runs, 20 notices, unread 8** — 12 audits, 3 failures, 3 plan-limit, 1 top-up, 1 sign-in. No run notice says "cause unknown". The prior review saw 19 notices / 7 unread; the host has since gained the `spec-lint-embed-onnx` auth run, so the difference is host state, not a feed regression.

## Round-2 should-fix is resolved — the fixture now puts the 429 in `.agent.log`

`test/notices.test.mjs:20-27` splits the fixture into `agentLog` (written to `<dir>/.agent.log`) and `dispatchLog` (written to `<dir>.dispatch.log`). The briefed cases are present and pass:

- `:100-120` (`done runs without commits surface only provider refusals`): the `policy-audit` fixture writes the 429 line to `agentLog` and the wrapper summary `[done] codebuddy on policy-audit (exit 0), 0 commit(s) ahead of main` to `dispatchLog`, and asserts `Codebuddy hit its plan limit - resets 2026-11-29 14:02 UTC+8`. Without reading `.agent.log` this run is dropped, so the test now exercises production.
- `:82-88` (`insufficient balance in the agent log yields a top-up notice`): a failed run with `insufficient balance` only in `.agent.log` produces the top-up notice.
- `:90-98`: the symlinked `.agent.log` case above.
- `:74-79`: the injected reader is asserted to be called for both files with 65536 bytes.

The `credits` fixture at `:57` still keeps provider text in `.dispatch.log`, which preserves the fallback-path coverage; that is complementary to the new `.agent.log` cases, not a duplicate of the old bug.

## Findings

None. No blocking, should-fix, or note-level defect was found in this fix diff.

## Karpathy-guidelines / scope check

- **Think before coding:** the fix reads the layout confirmed by the dispatcher (`/usr/local/bin/agent-dispatch` appends agent output to `.agent.log` and writes only the wrapper summary to `.dispatch.log`), not another assumption.
- **Simplicity first:** the production change is six added lines and four removed; no new abstraction, option, or dependency.
- **Surgical changes:** only the brief's two files change; the fixture refactor is the minimum needed to write two distinct log files.
- **Goal-driven execution:** the three regression cases the brief asks for are tested (`done/0` plan limit with absolute reset, `.agent.log`-only top-up, symlinked `.agent.log`), and the full suite was run.
- `git diff --check` is clean; no raw log text is added to a notice (`classifyFailure` still returns only the bounded signal, and `failure.signal` is not exposed by `noticeFor`).

## Checks performed

- `git diff 262a0d0 b283122` read in full and the surrounding `src/notices.mjs` / `test/notices.test.mjs` read; `classifyFailure` in `src/delegation.mjs` and `src/runs.mjs` / `src/completion.mjs` log paths checked for the `.agent.log` layout.
- `node --check src/notices.mjs && node --check test/notices.test.mjs` → pass.
- `node --test test/notices.test.mjs` → **9 tests, 9 pass, 0 fail**.
- `npm test` → **1310 tests, 1310 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo** (19.3 s).
- Real `runFailures()` and live feed, read-only on this host → counts and classes above.
- `git diff --name-status 262a0d0 b283122` → only `M src/notices.mjs`, `M test/notices.test.mjs`.
- Inspected `/usr/local/bin/agent-dispatch` lines 130-210 region (`>> .agent.log 2>&1` for the agent, `.dispatch.log` for the wrapper) to confirm the path the fix reads.

## Areas not verified

- No new agent dispatch or real provider failure was produced. The live classification used the host's existing run logs, and the `done/0` 429 case was verified through the test fixture; the original codebuddy worktree was not present.
- No dashboard server was started on 7317/7417. The notices route behavior comes from the existing suite's ephemeral-loopback test, which passed.
- The `O_NOFOLLOW` / symlink behavior was exercised on Linux tmp trees only; no other platform was tested.
- The implementer's own host printout is not committed in the branch, so the brief's "real output" item was checked by running `runFailures()` here and by the lead note, not by an artifact produced by codex.
- No external network, JEV/provider call, or live dismissal was used.
