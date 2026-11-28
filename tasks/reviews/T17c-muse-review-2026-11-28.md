# T17c independent security review (muse) — hardening from the T17a/T17b reviews

- Date: 2026-11-28
- Type: independent read-only review of the orchestrator's T17c fixes. No implementation file was changed; no server was started (7317/7417 untouched); no external network.
- Base: `91df8b8` (main). Head reviewed: `54a621d` (`agent/claude/T17c-security`, `fix(security): T17c hardening from the T17a/T17b reviews`).
- Diff reviewed: `git diff 91df8b8 54a621d` in full (`src/mcp-guard.mjs`, `src/assessment.mjs`, `src/provider-apply.mjs`, `bin/agent-project`, `test/security-hardening.test.mjs`, `tasks/T17c-security-hardening.task.json`); surrounding callers traced (`src/lane.mjs:40-58`, `src/strategy.mjs:638-645`, `src/hermes-cli.mjs:44-45`, `mcp/capabilities.mjs:328-329`, dispatch gate `src/assessment.mjs:751-812`).
- Round context: T17a r2 ACCEPT (`tasks/reviews/T17a-review-r2-2026-11-28.md`, residuals S1 symlinked-home race, S2 homeBound tag, S3 fd-exec, N1 relative operator dispatcher); T17b r2 codebuddy S1 denylist + N3 `base`/`timeout` unvalidated; T17b r3 muse ACCEPT.

## Verdict

**ACCEPT.** All four hardening items close their findings with no regression I could reproduce, and the two documented non-fixes are judged honestly below (one carried should-fix, one note). `node --test test/security-hardening.test.mjs` → 6 pass; `npm test` → 1132 pass, 0 fail.

## Item disposition (each closed, each probed)

1. **`isUntrusted` allowlist (`src/mcp-guard.mjs:22-23`).** `!TRUSTED_CHANNELS.includes(channel)` — only `'local'` skips the path check. Closes T17b-r3 codebuddy S1: probed `foo`, `Local`, `operator`, `''`, `undefined`, `null`, `0`, objects — all untrusted; only `'local'` trusted. No regression: the only producers of channel values are `hermes-cli` (`'local'`, `src/hermes-cli.mjs:45`), MCP (`'mcp'`, `mcp/capabilities.mjs:329`), coordination (`fromCoordination`, `src/assessment.mjs:1010`), and recovery fallbacks (`|| 'legacy'`, `src/assessment.mjs:962,980`). In-process callers that omit a channel still default to `'local'` (`src/assessment.mjs:828`) and stay trusted, so legitimate operator submissions are unaffected (suite's operator-path test plus probe R-style replay still dispatch).
2. **`base`/`timeout` validation (`src/mcp-guard.mjs:27-34`, enforced `src/assessment.mjs:130` and `:471-472`).** Closes T17b-r2 codebuddy N3. Probed: `--attack-ref`, `-x`, `a b`, `main..evil`, `x;rm`, `../evil`, `@{-1}`, unicode, 201-char input all rejected; `main`, full SHAs, `agent/codex/async-scan`, `origin/main`, `agent/x/y`, `refs/heads/main`, `HEAD` all pass; timeouts `45m`/`90s`/`2h` pass while `--help`, `45`, `0m`, `1d` are rejected. Enforcement is two-layered: `normalizeTaskPackage` turns bad values into `missing` (→ `needs-clarification`, never dispatched — replayed end to end), and `defaultDispatch` refuses with `invalid_dispatch_args` without spawning (replayed). A refusal surfaces as `dispatch.failed` → `awaiting-orchestrator` with the detail (`src/assessment.mjs:792-812`), never a silent drop. `agent-dispatch run --base` takes a branch/commit and `--timeout` a single-unit duration, and every `timeout`/`base` value in this repo (`20m`/`25m`/`30m`, short/full SHAs) passes.
3. **Canonical home in provider plan (`src/provider-apply.mjs:53-57`).** Closes T17a-r2 S2: `home = realPathOf(target.home)` is computed once and used both for `adapter.render` and for `homeBound`, so a symlink flipped after validation cannot redirect the already-canonical `change.file` paths. Probed: normal home renders 1 change with `homeBound === realpath(home)` and files under it (writes correct); symlinked-home fixture from the suite pins `homeBound` canonical and files under the canonical dir (suite test passes).
4. **Relative dispatcher refusal (`bin/agent-project:88-90`).** Closes T17a-r2 N1: `--dispatcher ./x` and `AGENT2MIND_DISPATCH=./x` both exit 2 with `must be an absolute path` (suite test pins both). No regression: empty env still falls through to fleet/default; fleet-relative values were already rejected by `checkProjectDispatcher` (`src/lane.mjs:47`); the documented private-dispatcher route uses absolute paths.

## Findings

### Should-fix

**S1 — `apply()` still gates only on the caller-supplied `homeBound` tag (T17a-r2 S1, not implemented).** `src/provider-apply.mjs:77` skips the check when `homeBound` is absent, and no unconditional `inside(P.HOME)` assertion for owned targets was added at the write point (`:81-91`). No current route produces an untagged provider change — `plan()` tags every provider change (`:57`), and `applyPlan` (`src/strategy.mjs:638-644`) only forwards `buildPlan` output — so this grants an untrusted caller nothing today and does not block. One-line defense in depth for the next caller that hand-builds a preview.

### Notes

**N1 — dispatcher fd-exec still not implemented (T17a-r2 S3, documented non-fix, judged honest).** `bin/agent-project:225` still execs by path via `spawnSync`; the double check (`:223`) narrows but does not eliminate the TOCTOU. Exploiting it needs write access to the allowed dispatcher's parent directory — the shared-Linux-user limit already stated in `src/mcp-guard.mjs:11-14` — so it adds no capability beyond the documented boundary. The task file does not claim fd semantics.

**N2 — strictness side effects are fail-safe but narrower than git.** `REF_RE` rejects rev-parse operators (`HEAD~1`, `HEAD@{1}`, `main@{u}`, bare `@`) and `DURATION_RE` rejects multi-unit durations (`1h30m`). `agent-dispatch` would likely have accepted some of these, so an operator package using them now lands in `needs-clarification` instead of dispatching. Safe direction; operators spell the SHA or single-unit duration. Not a bypass in either direction.

**N3 — an in-package `channel:'local'` is still honored by direct `api.submit` callers.** `src/assessment.mjs:828` prefers the explicit option and `fromCoordination` over the in-package value, but a bare `api.submit(pkg)` with `channel:'local'` inside trusts it with no check. Unreachable from MCP (forces `'mcp'`) and coordination (forces `'coordination'`); only code already running locally can call it that way. Recorded for completeness; no change asked.

## Checks performed

- Read the full diff plus every non-test `submit`/`decide`/`store.submit` caller and the dispatch gate ordering (re-check `:756-761` precedes `markDispatched` via plan flow; `defaultDispatch` uses stored canonical paths).
- Throwaway probes under `/tmp` (repo untouched): channel matrix (16 values), base matrix (10 legit incl. SHA/`origin/main`/`agent/x/y`/`refs/heads/main`, 17 attack incl. unicode/`@{-1}`/201-char), timeout matrix (13 values), normalize→clarification replay, `defaultDispatch` refuse/spawn replay, normal-home plan replay.
- `node --test test/security-hardening.test.mjs` → **6 tests, 6 pass, 0 fail**.
- `npm test` → **1132 tests, 1132 pass, 0 fail, 0 skipped, 0 cancelled**.
- `git status --short` clean apart from the two new review files.

## Areas not verified

- No live JEV/TypeSafe, `agent-dispatch` spawn (beyond `--help`), provider CLI, or external service was called; dispatch behavior past argv construction was not exercised.
- No HTTP server or daemon supervisor was started; `/api/providers/apply` coverage is via the underlying `plan`/`apply` calls, as in prior rounds.
- Symlink-flip timing between `plan()` and `apply()`, multi-account `AGENT2MIND_AGENT_HOME` layouts, and Windows path behavior were not exercised.
