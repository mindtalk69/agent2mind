# T17b round 3 — independent security review (S-B3 at the `api.submit` choke point)

- Date: 2026-11-28
- Reviewer: codebuddy/hy3
- Type: independent read-only security review under orchestration exception `T17b-security-mcp-submit`. No implementation file was changed; no server was started (ports 7317/7417 untouched); no external network used.
- Base: `590151c` (main). Head reviewed: `e55800d` (`agent/claude/T17b-r2`, `fix(security): S-B3 round 3 — fail closed for channel-less jobs; authorize compares paths`).
- Diff reviewed: `git diff 590151c e55800d` in full (`mcp/capabilities.mjs`, `src/assessment.mjs`, `src/hermes-cli.mjs`, `src/mcp-guard.mjs`, `tasks/T17b-security-mcp-submit.task.json`, `test/assessment.test.mjs`, `test/security-mcp-submit.test.mjs`), plus the isolated round-3 commit `git diff 83ab232 e55800d`. Surrounding code read for reachability: `src/coordination.mjs`, `src/paths.mjs`, `src/plan.mjs`, `bin/agent-project`, `docs/hermes-supervisor-instructions.txt:68`, and all `submit`/`decide` call sites in `src/`, `mcp/`, `bin/`.
- Prior rounds: `agent/codebuddy/review-T17b` REJECTed round 1 (F1 coordination bypass, S1 authorize bypass, S2 compact-brief regression, S3/N1–N4); `agent/muse/review-T17b-r2` REJECTed round 2 at `83ab232` (B1 channel-less legacy rows, S1 authorize canonical comparison); `agent/codebuddy/review-T17b-r2` ACCEPTed round 2 and missed B1. This review replays both round-2 blockers against round 3 and probes every remaining route.

## Verdict

**ACCEPT.** Round 3 closes both round-2 blockers and I found no route by which an untrusted package can reach dispatch without the path check, or downgrade its channel to `local`. `isUntrusted` now fails closed on a missing channel (`src/mcp-guard.mjs:22`), the one legitimate local origin stamps `channel:'local'` explicitly (`src/hermes-cli.mjs:45`), recovery resubmits pin the stored channel (with `legacy` as the fail-closed fallback, `src/assessment.mjs:958,976`), and `authorize` now compares current realpaths to the stored canonical paths (`src/assessment.mjs:948-953`). The dispatch re-check still precedes `markDispatched` (`src/assessment.mjs:752-757` vs `:759`) and the canonical stored paths are what `defaultDispatch` passes to `agent-project` (`src/assessment.mjs:469`). The documented compact-brief Hermes flow still submits and dispatches with no `planId`. All required tests pass. Residual items are the documented same-user limit plus hardening notes, recorded below; none grants an untrusted caller a new capability.

## Round-2 blocker disposition (replayed, not just read)

**B1 — channel-less legacy rows — fixed.** Muse's scenario was a pre-fix row (`channel` key absent) with an escaping brief: direct `run` dispatched it, `decide('authorize')` overruled JEV on it, and `retry`/`reassign` re-defaulted it to `local` forever. On head:
- direct `run` of a channel-less row with outside paths → state `awaiting-orchestrator`, zero dispatch;
- `decide('authorize')` → `{ok:false, error:'rejected_at_boundary'}`, zero dispatch;
- `decide('retry')` and `decide('reassess')` → `rejected_at_boundary`;
- a fabricated legacy row with a scheduled recovery, driven through `tick` step 0 (`src/assessment.mjs:988-1000`) → `triggered:[]`, zero dispatch.
`isUntrusted(undefined)` is now `true`, so the submit-time, authorize-time and dispatch-time checks all apply to those rows. The three new B1 tests (`test/security-mcp-submit.test.mjs:144-169`) pin exactly these cases.

**S1 — authorize ignored canonical equality — fixed.** `decide('authorize')` now computes `changed` from the re-resolved paths against `job.task.projectRoot`/`job.task.brief` (`src/assessment.mjs:951-953`). Probes: swapping the brief symlink to a *different still-valid in-project file* → `rejected_at_boundary`; replacing the stored projectRoot with another valid project under the roots → `rejected_at_boundary`; authorize followed by a swap to an outside symlink before `run` → authorize succeeds but dispatch is refused and nothing dispatches. The new test at `test/security-mcp-submit.test.mjs:171-182` pins the first case.

## Route matrix (each route into the assessor)

| Route | Entry | Channel assigned | Check at submit | Re-check before dispatch |
|---|---|---|---|---|
| MCP `assessment_submit` | `mcp/capabilities.mjs:329` | forced `mcp` by explicit option | yes (`:825-830`) | yes (`:752-757`) |
| `coordination_record` → supervisor tick | `src/assessment.mjs:1006` | forced `coordination` by `fromCoordination:true` | yes | yes |
| `assessment_decide: authorize` | `src/assessment.mjs:943-955` | stored channel unchanged | n/a (re-check here) | yes, on the following `run` |
| `assessment_decide: reassess` | `src/assessment.mjs:958` | `job.task.channel \|\| 'legacy'` | yes (resubmit) | yes |
| `assessment_decide: retry`/`reassign` | `src/assessment.mjs:976` | `job.task.channel \|\| 'legacy'` | yes (resubmit) | yes |
| `assessment_failure` auto-recovery | `src/assessment.mjs:910` → `decide` → `submit` | preserved | yes | yes |
| Scheduled recovery (`tick` step 0) | `src/assessment.mjs:992` → `decide` → `submit` | preserved | yes | yes |
| Qualified-job reassessment (`tick` step 2) | `src/assessment.mjs:1022` `store.submit` | preserved on the task | no (see N2) | yes |
| `hermes-cli submit` | `src/hermes-cli.mjs:45` | explicit `local` (operator shell) | no — documented trust boundary | no |

Probes P1–P11, R1–R5 and S1–S3 (throwaway harnesses under `/tmp`, repo untouched, JEV/dispatch/caps stubbed, no server or network) confirmed: an MCP package carrying `channel:'local'` is still forced to the `mcp` channel and rejected when outside the roots — verified both in-process and through the real stdio MCP server; a coordination `objective.submitted` package carrying `channel:'local'` triggers nothing on `tick`; a scheduled recovery of an `mcp` job produces a replacement with `channel:'mcp'` that dispatches only canonical paths; a legacy scheduled recovery produces no replacement; and the explicit `local` channel still dispatches outside paths as before.

## Choke-point invariants

- **Re-check before `markDispatched`:** `src/assessment.mjs:750-757` runs before the `if (planGate)` block at `:758`, whose first action is `markDispatched` at `:759`. A refusal returns at `:755`, so no plan dispatch is recorded. Verified by reading and by the symlink-swap probes.
- **Canonical paths are dispatched:** `api.submit` overwrites `task.projectRoot`/`task.brief` with the realpaths returned by the guard (`src/assessment.mjs:828-829`); `runJob` binds `t = job.task` once at claim (`:584`) and passes that same `t` to `deps.dispatch` (`:781`); `defaultDispatch` uses `task.projectRoot`/`task.brief` verbatim (`src/assessment.mjs:469`).
- **Channel cannot be named by an untrusted package:** `src/assessment.mjs:824` gives an explicit option and `fromCoordination` priority over `input.channel`. `normalizeTaskPackage` (`src/assessment.mjs:74-119`) does not copy a caller-supplied `channel` into the stored task at all, so a pre-fix row cannot carry an attacker-chosen channel value.
- **No `planId` requirement:** the guard (`src/mcp-guard.mjs:29-45`) checks only projectRoot/fleet.json/brief; `planId` is absent from the MCP path and is irrelevant to the compact brief. The documented line-68 package submits over the `mcp` channel, runs, and dispatches with `planId:null` and canonical paths (probe P1). The MCP tool schema documents `brief (path, required to dispatch)` (`mcp/capabilities.mjs:180`), so Hermes can supply it.

## Findings

### Blocking

None.

### Should-fix

**S1 — `isUntrusted` is a denylist, so an unrecognized channel string is trusted.** `src/mcp-guard.mjs:19-22`: `UNTRUSTED_CHANNELS = ['mcp','coordination','legacy']` and `isUntrusted(c) = !c || UNTRUSTED_CHANNELS.includes(c)`. A stored task with `channel:'foo'` skips the submit-time, authorize-time and dispatch-time checks entirely. Reproduced by writing a channel-`foo` row at store level: a package outside the roots dispatched with the escaping brief (probe P11). No untrusted route can produce such a value on this head — MCP and coordination force their channels, and recovery resubmits pin `job.task.channel || 'legacy'` — and reaching the store to write it requires the same Linux user, who can also run the dispatcher directly. So this is not a new capability and does not block, but it leaves the round-3 "fail closed" guarantee incomplete: an allowlist (`channel === 'local'`) would make any future or unexpected channel value fail closed too. One-line hardening.

### Notes

**N1 — TOCTOU between the dispatch re-check and worker spawn.** `checkTaskPaths` at `src/assessment.mjs:753` re-resolves realpaths, but `deps.dispatch` is only called at `:781`; a symlink inside the roots swapped in that window changes the content `agent-project` reads (`src/assessment.mjs:469`). It needs write access to the roots/project — the documented same-user limit — so it adds no capability. The acceptance criterion "no symlink swap between check and dispatch" (`tasks/T17b-security-mcp-submit.task.json:12,49`) is slightly stronger than what is enforced; the guard's own limit statement (`src/mcp-guard.mjs:10-14`) is honest about this.

**N2 — `tick` step 2 still calls `store.submit` directly.** `src/assessment.mjs:1022` reassesses a qualified job without going through `api.submit`, so there are two submit call sites where the design claims one choke point. Safe here: the channel and canonical paths are preserved on `job.task`, and the dispatch re-check at `:752` still gates the eventual dispatch. Routing it through `api.submit` (or commenting why it cannot be) would keep the invariant obvious. Carried over from muse's round-2 N2.

**N3 — `base` and `timeout` from untrusted packages are still unvalidated.** `src/assessment.mjs:470-471` forwards them verbatim to `agent-project`; the guard checks projectRoot and brief only. Reproduced: an `mcp`-channel package with `base:'--attack-ref'` dispatched with that value intact (probe P10). The task's acceptance criteria claim containment for projectRoot/brief only, so this is not an overclaim, and `bin/agent-project` interprets the value under the operator's own dispatcher. Carried over from codebuddy's round-2 N2.

**N4 — projectRoot must be a direct child of a configured root.** `src/mcp-guard.mjs:37` compares `path.dirname(realpath(projectRoot))` to each root, so the standard `.worktrees/<repo>/<branch>` layout is rejected over MCP/coordination unless `AGENT2MIND_PROJECT_ROOTS` is narrowed to the worktrees' parent. Containment-correct; a deployment note, not a security weakness.

**N5 — legacy local jobs with relative brief paths are now held.** Fail-closed treats a channel-less row as untrusted, and `authorize`/dispatch compare the stored brief to its realpath. A pre-fix local job whose stored `brief` was relative (e.g. `brief.md`) is refused until it is resubmitted, because the re-resolved absolute path differs from the stored string (probe R3). This is the safe direction spelled out in muse's B1 finding; operators should expect one held job per such row after upgrade.

**N6 — canonical comparison is against the stored task, not an independent record.** `src/assessment.mjs:952` and `:754` compare current realpaths to `job.task`'s fields. If a process with store-write access replaces those fields with a different *valid* in-project brief, both checks pass and that file is dispatched (probe P7). Reaching the store already requires the shared Linux user, who can invoke the dispatcher directly; no MCP/coordination route can modify a stored task's paths. Recorded for completeness.

## Documented same-user limit — judgement

Honest. `src/mcp-guard.mjs:10-14` states plainly that `authorization.by` cannot be authenticated because every agent shares one Linux user, that a process able to submit can also run the dispatcher, and that the check narrows rather than isolates. Nothing in the task's acceptance criteria now claims authentication or isolation. The round-1 overclaims ("dispatch:true over MCP requires a planId, so the plan gate decides") are gone. The only wording that still reads slightly stronger than the code is the "no symlink swap between check and dispatch" acceptance line (N1), and the `src/mcp-guard.mjs:4` "every route into the assessor is covered" comment is now fair for untrusted channels: every untrusted submit and every dispatch is gated, with channel-less legacy rows treated as untrusted.

## Checks performed

- `git diff 590151c e55800d` and `git diff 83ab232 e55800d` read in full; every non-test `submit`/`decide`/`store.submit` caller enumerated (`src/assessment.mjs:831,958,976,1006,1022`, `src/hermes-cli.mjs:45`, `mcp/capabilities.mjs:329`) and the `coordination_record → readEvents → tick → submit → run → dispatch` chain traced. All four MCP tools that touch the assessor were identified (`assessment_submit`, `assessment_failure`, `assessment_decide`, `coordination_record`).
- `node --test test/security-mcp-submit.test.mjs` on head `e55800d` → **12 tests, 12 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo** (332 ms).
- `npm test` on head `e55800d` → **1095 tests, 1095 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo** (42.95 s).
- Probes P1–P11, R1–R5, S1–S3 in throwaway `/tmp` harnesses with stubbed JEV (accept/escalate), dispatch, caps, evidence and coordination log: B1 replay (direct dispatch, authorize, retry, reassess, scheduled recovery), S1 replay (swapped project/brief), channel-downgrade attempts through both in-process and real stdio MCP calls, compact-brief end-to-end dispatch, channel survival across failure and scheduled recovery, arbitrary-channel and store-tampering cases, `base`/`timeout` pass-through.
- Confirmed re-check precedes `markDispatched` (`:752-757` vs `:759`) and that `defaultDispatch` uses the canonical stored paths (`:469`).
- `git status --short` clean apart from the two new review files.

## Unverified

- No live JEV/TypeSafe, `agent-dispatch`, provider CLI or external service was called; JEV and dispatch were stubbed, so whether a real assessor would escalate a poisoned row was not re-tested.
- No HTTP server, daemon supervisor or real `agent-project` spawn was started. MCP was exercised only as a stdio subprocess, as in the suite's own boundary test.
- Whether any production `assessments.jsonl` actually holds a channel-less poisoned row (the B1 precondition) was not and should not be checked from here; the analysis assumes the pre-fix window was live, which it was.
- No real plan record from `createPlanStore()` was used against a substituted-content package; the residual plan-task binding question from round 1 is unchanged by round 3 and remains within the same-user limit.
- Windows `path.delimiter`, trailing-separator or relative `AGENT2MIND_PROJECT_ROOTS` entries, symlinked `docs/agents/fleet.json` targets, and multi-account `AGENT2MIND_AGENT_HOME` configurations were not exercised.
- The verifier module for the `docs/review-verdict.md` schema is not present on this branch; the paired JSON was checked against the schema text from `3b728cc:docs/review-verdict.md`.
