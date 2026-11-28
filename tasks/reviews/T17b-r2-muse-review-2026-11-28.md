# T17b round-2 independent security review — S-B3 at the api.submit choke point

- Date: 2026-11-28
- Type: independent read-only review of the round-2 fix on branch `agent/claude/T17b-r2`. No implementation file was changed; no server was started (7317/7417 untouched); no external network.
- Base: `590151c` (main). Head reviewed: `83ab232` (`fix(security): S-B3 round 2 — path checks at the api.submit choke point`).
- Diff reviewed: `git diff 590151c 83ab232` in full (`src/mcp-guard.mjs` new, `src/assessment.mjs` submit/decide/runJob, `mcp/capabilities.mjs`, `test/security-mcp-submit.test.mjs`, `test/assessment.test.mjs`, `tasks/T17b-security-mcp-submit.task.json`); surrounding callers traced in `src/assessment.mjs` (normalize, store, tick, failure, decide), `src/hermes-cli.mjs`, `docs/hermes-supervisor-instructions.txt:68`.
- Round-1 context: `agent/codebuddy/review-T17b` REJECTED the round-1 fix (F1 coordination_record bypass, S1 authorize bypass, S2 planId broke the compact-brief flow, S3/N1-N4). This review replays each of those scenarios against the round-2 head.

## Verdict

**REJECT.** Round 2 closes every *live* untrusted route I could find: fresh MCP and coordination packages are checked at the `api.submit` choke point, the channel cannot be downgraded, the dispatch step re-checks before `markDispatched`, canonical paths are what gets dispatched, and the compact-brief Hermes flow dispatches end to end with no `planId`. But one blocking residual remains: **pre-fix store rows carry no `channel` marker, and `undefined` is treated as `local`**, so a poisoned row planted while the vulnerability was live (no checks at all on main until this fix merges) still dispatches with an escaping brief and zero path checks — triggered by the exact round-1 S1 shape, MCP `assessment_decide authorize`, reproduced end to end below (B1). The fix's own comment ("every route into the assessor is covered", `src/mcp-guard.mjs:4`) is therefore false for those rows. The repair is small (stamp `channel:'local'` explicitly at the one legitimate local origin, `src/hermes-cli.mjs`, and fail closed on channel-less rows), so this is a send-back, not a redesign.

## Findings

### Blocking

**B1 — channel-less (pre-fix) rows bypass all three checks; MCP authorize resurrects the round-1 S1 chain.**
`api.submit` (`src/assessment.mjs:824`) defaults a package with no channel information to `'local'`:
`task.channel = channel || (input.fromCoordination ? 'coordination' : (input.channel string ? ... : 'local'))`.
Every row written before this fix has no `channel` field (`normalizeTaskPackage` never set one), so for those rows:
(1) `decide('authorize')` (`src/assessment.mjs:948`) skips the path check (`UNTRUSTED_CHANNELS.includes(undefined)` is false);
(2) the dispatch-time re-check (`src/assessment.mjs:752`) is skipped for the same reason;
(3) `decide('retry'/'reassign'/'reassess')` resubmits `{...job.task}` with no channel option (`src/assessment.mjs:955,973`), which re-defaults to `'local'` — a permanent channel downgrade with no check.

Concrete scenario, replayed on head with stubbed caps/fleet/JEV/dispatch (same harness shape as the suite's own tests): planted a realistic pre-fix row — `normalizeTaskPackage` output with the `channel` key absent, project valid under roots, `brief` an absolute path to a file outside the project. `run()` with JEV `escalate` held it `awaiting-orchestrator`; `decide({decision:'authorize', by:'claude', note:'…'})` (self-declared authority, as any MCP caller can) returned `ok:true, state:queued`; the next `run()` returned `state:dispatched` with `brief:/tmp/a2m-outside-…/evil.md` dispatched and no `rejected_at_boundary` anywhere. A directly-run queued legacy row dispatches the escaping brief with no trigger at all. Fix: fail closed — stamp `channel:'local'` explicitly in `src/hermes-cli.mjs` (the only legitimate local origin) and treat a missing channel as untrusted in `api.submit` (and therefore in the authorize/dispatch re-checks); old queued local jobs outside the roots would then be held once with a clear message instead of dispatched, which is the safe direction. Alternatively backfill `channel` on existing store rows at deploy.

### Should-fix

**S1 — `decide('authorize')` checks `paths.ok` but not canonical equality; the dispatch re-check is the only thing that catches a swapped path.**
`src/assessment.mjs:948-951` rejects when the check fails, but unlike the dispatch gate (`src/assessment.mjs:754`, `paths.projectRoot !== t.projectRoot || (t.brief && paths.brief !== t.brief)`) it does not compare against the stored canonical paths. A swapped-behind-the-scenes brief that still resolves to *some* valid in-project file passes authorize and is only stopped at dispatch (verified: authorize on a still-valid job proceeds, P4; dispatch re-check blocks the swapped case per the suite's symlink test). Safe today, but authorize should enforce the same equality so a held job cannot be re-queued on paths that no longer match what was checked. One-line change.

### Notes

**N1 — nested project layouts are still rejected on untrusted channels, still undocumented.**
`src/mcp-guard.mjs:37` requires `path.dirname(projectRoot)` to equal a roots entry, so the standard `.worktrees/<repo>/<branch>` layout is rejected over MCP/coordination with default `AGENT2MIND_PROJECT_ROOTS` (round-1 N1, unchanged). Containment-correct; operators must narrow the roots env to the branch parent. Should be documented where the roots variable is described.

**N2 — `tick` reassessment (`src/assessment.mjs:1019`) calls `store.submit` directly, bypassing `api.submit`.**
Safe as far as I can tell: the task was path-checked at its original submit and the dispatch re-check (`src/assessment.mjs:752`) still gates dispatch. But it leaves two submit paths where the design claims one choke point; routing the reassessment through `api.submit` (or a comment stating why it must stay on the store) would keep the invariant obvious.

**N3 — TOCTOU between the dispatch re-check and worker spawn.**
A symlink inside the roots can be swapped after `checkTaskPaths` at `src/assessment.mjs:753` and before `deps.dispatch` at `src/assessment.mjs:781`. Exploiting it needs write access to the roots parent — i.e. the same Linux user — so it adds no capability beyond the documented limit. Noted for completeness; no change asked.

**N4 — `hermes-cli submit` is an unchecked local origin by design.**
`src/hermes-cli.mjs:44` calls `assessor.submit(pkg)` with no channel, so `input.channel` (or the `'local'` default) applies and no path check runs. Correct under the trust model (operator shell), and no MCP route can reach this call shape — but it is also the reason the fail-closed default for B1 needs the explicit `channel:'local'` stamp suggested there, so legitimate CLI submissions stay distinguishable from legacy rows.

## What round 1 got fixed (verified, not just read)

- **F1 closed.** A coordination `objective.submitted` event carrying an outside-roots package with `channel:'local'` inside it triggers nothing on `tick` and `submit({…, fromCoordination:true})` returns `rejected_at_boundary` (P1). `fromCoordination` and the explicit MCP option both beat in-package channel claims (`src/assessment.mjs:824`), and resubmits preserve the stored channel (suite test + P2).
- **S1 closed for post-fix rows.** `decide('authorize')` re-checks untrusted-channel jobs (P5: brief deleted after submit → `rejected_at_boundary`); `runJob` re-checks canonical equality before `markDispatched` (`src/assessment.mjs:750-769`, check-then-mark order confirmed by reading) and dispatches the stored canonical `task` (P3: dispatched `projectRoot`/`brief` equal `realpath`).
- **S2/S3 closed.** No `planId` requirement anywhere in the new path; the documented line-68 compact package (no `planId`) submits and **dispatches end to end** over the `mcp` channel with `planId:null` (P3). The guard binds the dispatched content to the checked canonical paths rather than to a plan id.
- **N3 fixed.** `inside()` compares per path segment, directory briefs rejected, `..notes.md`-style names accepted (suite tests).
- **Documented limit judged honest.** `src/mcp-guard.mjs:11-14` states plainly that `authorization.by` is unauthenticated on one shared Linux user and that the check narrows rather than isolates. Nothing in the task acceptance criteria now claims beyond what is enforced — except the `mcp-guard.mjs:4` "every route" comment, which B1 falsifies for legacy rows.

## Checks performed

- `git diff 590151c 83ab232` read in full; traced every non-test `submit`/`decide`/`store.submit` caller (`src/assessment.mjs:831,955,973,1003,1019`, `src/hermes-cli.mjs:44`, `mcp/capabilities.mjs:331`) and the `coordination_record → readEvents → tick → submit … → run → dispatch` chain.
- Probes P1–P8 + B1 (throwaway scripts under `/tmp`, repo untouched): F1 replay closed; explicit-channel-wins verified both directions; compact-brief end-to-end dispatch with canonical paths and `planId:null`; authorize re-check enforced on tampered post-fix job; legacy channel-less escaping-brief row dispatches via direct run AND via the authorize chain (B1, blocking).
- `node --test test/security-mcp-submit.test.mjs` → **7 tests, 7 pass, 0 fail**.
- `npm test` → **1090 tests, 1090 pass, 0 fail, 0 skipped, 0 cancelled**.
- `git status --short` clean except the two new review files.

## Areas not verified

- No live JEV/TypeSafe, `agent-dispatch`, provider CLI, or external service was called; JEV and dispatch were stubbed in the replays, so whether production JEV would escalate (hence hold) a planted row was not re-tested.
- No HTTP server, daemon supervisor, or real `agent-project` spawn was started; the MCP server was not exercised as a subprocess in this review (the suite's own MCP boundary test covers it and passes).
- Whether any production `assessments.jsonl` currently holds a channel-less poisoned row (the B1 precondition) was not and should not be checked from here; the finding assumes the pre-fix vulnerability window was live, which it was (no checks existed on main before this branch).
- Windows/`path.delimiter` behaviour, trailing-separator roots entries, and multi-account `AGENT2MIND_AGENT_HOME` configurations were not exercised.
