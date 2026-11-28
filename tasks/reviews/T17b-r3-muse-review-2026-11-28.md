# T17b round-3 independent security review — S-B3 at the api.submit choke point (muse)

- Date: 2026-11-28
- Type: independent read-only review of the round-2 + round-3 fix on branch `agent/claude/T17b-r2`. No implementation file was changed; no server was started (7317/7417 untouched); no external network.
- Base: `590151c` (main). Head reviewed: `e55800d` (`fix(security): S-B3 round 3 — fail closed for channel-less jobs; authorize compares paths`).
- Diff reviewed: `git diff 590151c e55800d` in full (`src/mcp-guard.mjs` new, `src/assessment.mjs` submit/decide/runJob, `src/hermes-cli.mjs`, `mcp/capabilities.mjs`, `test/security-mcp-submit.test.mjs`, `test/assessment.test.mjs`, `tasks/T17b-security-mcp-submit.task.json`); every non-test `submit`/`decide`/`store.submit` caller traced (`src/assessment.mjs:831,958,976,1006,1022`, `src/hermes-cli.mjs:45`, `mcp/capabilities.mjs:329,347,351`); the `coordination_record → readEvents → tick` chain and the `normalizeTaskPackage → submit → run → decide/failure` flow read.
- Round context: round 1 (`agent/codebuddy/review-T17b`) REJECTED the boundary-only fix (F1 coordination_record bypass, S1 authorize bypass, S2 planId broke compact-brief, S3/N1-N4). Round 2 (`83ab232`) moved the checks into `api.submit`; muse's round-2 review (`agent/muse/review-T17b-r2`, REJECT) found one residual: B1 channel-less pre-fix rows treated as `local`, plus S1 authorize not comparing canonical paths. Round 3 (`e55800d`) claims to fix exactly those two. This review replays every route against the round-3 head.

## Verdict

**ACCEPT.** Both round-2 residuals are closed and every live route into the assessor is now covered: fresh MCP and coordination packages are checked at the `api.submit` choke point, the channel cannot be downgraded (explicit option / coordination origin beats any in-package claim; resubmits keep the stored channel; a missing channel fails closed as `legacy`/untrusted), `decide('authorize')` enforces the same canonical-equality rule as the dispatch step, the dispatch re-check runs before `markDispatched` and the canonical stored paths are what is dispatched, and the documented compact-brief Hermes flow dispatches end to end with no `planId`. No blocking and no should-fix findings remain; three notes carry over (same-user TOCTOU, nested-layout ergonomics, one direct `store.submit` path). All tests pass.

## Findings

No blocking findings. No should-fix findings.

### Notes

**N1 — nested project layouts are still rejected on untrusted channels, still undocumented.**
`src/mcp-guard.mjs:37` requires `path.dirname(projectRoot)` to equal a roots entry, so the standard `.worktrees/<repo>/<branch>` layout is rejected over MCP/coordination with default `AGENT2MIND_PROJECT_ROOTS` (round-1 N1, round-2 N1, unchanged). Containment-correct; operators must narrow the roots env to the branch parent. Should be documented where the roots variable is described.

**N2 — `tick` reassessment (`src/assessment.mjs:1022`) still calls `store.submit` directly, bypassing `api.submit`.**
Safe as far as I can tell: it resubmits the identical already-checked stored task object (no path field is mutated anywhere except `api.submit`, verified by search — only `src/assessment.mjs:824,828-829` assign `task.channel`/`projectRoot`/`brief`), and the dispatch re-check (`src/assessment.mjs:752-757`) still gates dispatch. But it leaves two submit paths where the module comment claims one choke point; routing the reassessment through `api.submit` (or a comment stating why it stays on the store) would keep the invariant obvious. Carried over from round-2 N2, unchanged.

**N3 — TOCTOU between the dispatch re-check and worker spawn.**
A symlink inside the roots can be swapped after `checkTaskPaths` at `src/assessment.mjs:753` and before `deps.dispatch` at `src/assessment.mjs:781`. Exploiting it needs write access to the roots parent — i.e. the same Linux user — so it adds no capability beyond the documented limit. Noted for completeness; no change asked. Carried over from round-2 N3, unchanged.

## What round 2 got fixed, and round 3 closed (verified, not just read)

- **Round-2 B1 closed (fail closed).** `isUntrusted` (`src/mcp-guard.mjs:24`) now returns true for a missing channel; `UNTRUSTED_CHANNELS` includes `'legacy'`; `decide('retry'/'reassign'/'reassess')` resubmits with `channel: job.task.channel || 'legacy'` (`src/assessment.mjs:958,976`); `hermes-cli` stamps the one legitimate local origin explicitly (`src/hermes-cli.mjs:45`). Replayed end to end (R1): a realistic pre-fix row (channel key stripped from a stored task, brief outside the roots) held on JEV escalate → `decide authorize` returns `rejected_at_boundary`, a rerun leaves it `awaiting-orchestrator`, zero dispatches. The suite's three B1 tests (authorize, retry/reassign, direct-run refusal) all pass.
- **Round-2 S1 closed (authorize compares paths).** `decide('authorize')` (`src/assessment.mjs:948-952`) now applies the same rule as the dispatch gate: reject unless the check passes AND the canonical paths equal the stored ones. Replayed (R5): valid `mcp` job held on escalate, brief file replaced by a symlink to a different in-project file → `authorize` returns `rejected_at_boundary`.
- **Round-1 F1 still closed.** Coordination `objective.submitted` with an in-package `channel:'local'` triggers nothing on `tick`; direct `submit({…, fromCoordination:true})` returns `rejected_at_boundary` (R2; also the suite's F1 test).
- **No channel downgrade on any route (R2, R4, R7).** An in-package `channel:'local'` loses to the explicit `{channel:'mcp'}` option and to `fromCoordination` (`src/assessment.mjs:824`); `normalizeTaskPackage` never copies `channel` into the stored task (read `src/assessment.mjs:74-119` — no `channel` field), so the stored channel can only come from the submit-time stamping; recovery resubmits carry `job.task.channel || 'legacy'`. Immediate auto-recovery (`assessment_failure` → timeout class → `decide retry`, R4) preserves `channel:'mcp'`; due scheduled recovery through `tick` (R7) goes through the same `api.decide` → `api.submit` path and a job whose brief vanished during the wait is refused with no new job and nothing dispatched.
- **Compact-brief Hermes flow dispatches (R3).** The line-68 package shape (absolute projectRoot under roots, brief inside, `dispatch:true`, no `planId`) submitted over the `mcp` channel runs to `dispatched` with `planId:null` and dispatched paths equal to `realpath` of project and brief. `test/assessment.test.mjs` tick test updated so coordination events resolve against a real project root.
- **Check-then-mark order confirmed by reading.** Dispatch re-check (`src/assessment.mjs:752-757`) precedes `markDispatched` (758+) and `deps.dispatch({task: t, …})` (781), and `t` is the stored canonical task (submit stored `paths.projectRoot`/`paths.brief`, 828-829). No `save`/`block`/`stage` path mutates `task.projectRoot`/`task.brief`/`task.channel` (searched; only 824/828-829 assign them).
- **No unchecked accept path.** `decide` supports only `authorize` (now checked), `cancel`, `reassess`/`retry`/`reassign` (all via checked `api.submit`); anything else is `unsupported decision`. A held untrusted job can therefore only leave via a path check.
- **Documented limit judged honest.** `src/mcp-guard.mjs:11-14` states the shared-Linux-user limit plainly. With legacy rows failing closed, the header comment "every route into the assessor is covered" is now accurate within that threat model: the only unchecked entries are the explicit operator-shell origin (`hermes-cli … {channel:'local'}`) and the same-object `store.submit` reassessment (N2), neither reachable from MCP/coordination content. Nothing in the acceptance criteria claims beyond what is enforced.

## Checks performed

- `git diff 590151c e55800d` read in full; every non-test `submit`/`decide`/`store.submit` caller traced (list above); `normalizeTaskPackage` (74-131), dispatch gate ordering (747-786), `decide` (924-978), `failure` auto/scheduled paths (840-921), scheduled tick recovery (986-1001), reassessment (1022) read.
- Independent throwaway probes under `/tmp` (repo untouched), 7/7 PASS: R1 legacy-row authorize+rerun refused; R2 in-package `channel:'local'` loses on both untrusted routes; R3 compact-brief end-to-end dispatch, canonical, `planId:null`; R4 `assessment_failure` auto-retry preserves `mcp` channel; R5 authorize enforces canonical equality on swapped brief; R6 explicit `local` operator submit of outside-roots paths still dispatches; R7 due scheduled retry of a tampered job refused, job count unchanged, nothing dispatched. (Two first-run probe failures were harness bugs — missing `fleet.json` in my scratch outside-project, and a missing `await` on async `failure()` — both fixed in the probe, never in the repo.)
- `node --test test/security-mcp-submit.test.mjs` → **12 tests, 12 pass, 0 fail** (covers round-1 F1/S1 shapes, B1 ×3, S1, MCP-subprocess boundary, operator path).
- `npm test` → **1095 tests, 1095 pass, 0 fail, 0 skipped, 0 cancelled** (~45 s). Both counts match the round-3 commit message.
- `git status --short` clean except the two new review files.

## Areas not verified

- No live JEV/TypeSafe, `agent-dispatch`, provider CLI, or external service was called; JEV and dispatch were stubbed in the replays, so whether production JEV would escalate (hence hold) a planted row was not re-tested.
- No HTTP server, daemon supervisor, or real `agent-project` spawn was started; the MCP server was exercised as a subprocess by the suite's own boundary test only.
- Whether any production `assessments.jsonl` currently holds a channel-less poisoned row (the round-2 B1 precondition) was not and should not be checked from here; round 3 fails closed on such rows regardless (they are held, not dispatched).
- Windows/`path.delimiter` behaviour, trailing-separator roots entries, and multi-account `AGENT2MIND_AGENT_HOME` configurations were not exercised.
