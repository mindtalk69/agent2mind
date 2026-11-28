# T17b round 2 — independent security review (S-B3 at the `api.submit` choke point)

- Date: 2026-11-28
- Type: independent read-only security review under orchestration exception `T17b-security-mcp-submit`. No implementation file was changed; no server was started (ports 7317/7417 untouched); no external network used.
- Reviewer: codebuddy/hy3.
- Base: `590151c` (main). Head reviewed: `83ab232` (`agent/claude/T17b-r2`).
- Diff reviewed: `git diff 590151c 83ab232` in full — `src/mcp-guard.mjs` (new), `src/assessment.mjs` (`submit`/`runJob`/`decide`/`tick`), `mcp/capabilities.mjs`, `test/security-mcp-submit.test.mjs`, `test/assessment.test.mjs`, `tasks/T17b-security-mcp-submit.task.json`. Surrounding callers read for reachability: `src/coordination.mjs`, `src/hermes-cli.mjs`, `src/paths.mjs`, `src/plan.mjs`, `src/delegation.mjs`, `bin/agent-project`, `src/cli.mjs`, `docs/hermes-supervisor-instructions.txt`, `docs/orchestration-policy.md`, and the original B3 finding in `tasks/reviews/security-review-2026-11-27.md`.
- Round-1 baseline: `tasks/reviews/T17b-review-2026-11-28.md` (REJECT: F1 coordination bypass, S1 authorize bypass, S2 compact-brief regression, S3/N1–N4).

## Verdict

**ACCEPT.** Round 2 closes the three round-1 blockers that mattered on the MCP/coordination surface. The path check now lives inside `api.submit` (`src/assessment.mjs:825-830`) and is applied to both untrusted channels; `coordination_record` → supervisor tick is covered through `fromCoordination: true` (`src/assessment.mjs:1003`), and a package cannot name itself `local` (`src/assessment.mjs:824`). The same check is re-run immediately before dispatch (`src/assessment.mjs:750-757`, before `markDispatched` at 758) and on `authorize` (`src/assessment.mjs:948-951`); the canonical `realpath` values returned by the guard are the ones stored on the job and passed to `agent-project` (`src/assessment.mjs:469`). The planId requirement that broke the compact-brief Hermes flow is gone, and that flow now dispatches. All tests pass. I found no route by which an untrusted package can reach dispatch without the path check or downgrade its channel to `local`; the residual limitations are the documented same-user limit plus non-path fields, recorded as notes below.

## Round-1 finding disposition

- **F1 (coordination_record bypass) — fixed.** `src/mcp-guard.mjs:19` marks `coordination` untrusted; `src/assessment.mjs:1003` flags the event package `fromCoordination: true`; `submit` at 824 therefore forces `task.channel = 'coordination'` even when the package carries `channel:'local'`, and 825-830 runs `checkTaskPaths` and stores canonical paths. Reproduced: an `objective.submitted` event with a package outside `AGENT2MIND_PROJECT_ROOTS` yields `triggered: []` and zero dispatches; the same package with a project inside the roots is stored with `channel:'coordination'` and dispatches the canonical paths.
- **S1 (authorize bypass) — fixed for untrusted channels.** `src/assessment.mjs:948-951` re-checks the stored task paths before overruling JEV, and `runJob` re-checks again at dispatch. Reproduced: an MCP job held at `awaiting-orchestrator` (JEV escalate) with its brief swapped to an outside symlink returns `decide({decision:'authorize', by:'claude'}) → {ok:false, error:'rejected_at_boundary'}`; no dispatch.
- **S2 (compact-brief regression) — fixed.** `submit` no longer requires `planId`. Reproduced with the `docs/hermes-supervisor-instructions.txt:68` package (absolute projectRoot, objective, deliverable, acceptance, files, verify, taskType, authorization, a brief inside the project, no planId/planRevision) over the MCP channel: `submit ok`, channel `mcp`, `run → state 'dispatched'`, dispatch args `{projectRoot: <realpath>, brief: <realpath>}`. `test/security-mcp-submit.test.mjs:65-70` also pins that a `..`-prefixed brief name is still accepted.
- **S3 (planId not bound to package) — moot for the guard, still true for plan-backed work.** The guard no longer justifies itself with a planId, so its stated reason no longer overclaims. For a package that *does* supply a valid planId/revision, `runJob` still dispatches the submitted task rather than the plan task (`src/assessment.mjs:781`); this was pre-existing and is within the same-user limit (see N2), not a new capability introduced here.

## Route matrix (each route into the assessor)

| Route | Entry | Channel assigned | Path check at submit | Re-check before dispatch |
|---|---|---|---|---|
| MCP `assessment_submit` | `mcp/capabilities.mjs:329` | forced `mcp` by explicit option | yes (`825-830`) | yes (`750-757`) |
| `coordination_record` → tick | `src/assessment.mjs:1003` | forced `coordination` by `fromCoordination:true` | yes | yes |
| `assessment_decide: authorize` | `src/assessment.mjs:943-952` | stored job channel unchanged | n/a (re-check here) | yes, on the following `run` |
| `assessment_decide: reassess` | `src/assessment.mjs:955` | preserved via `{...job.task}` → `input.channel` | yes (resubmit) | yes |
| `assessment_decide: retry/reassign` | `src/assessment.mjs:973` | preserved via `{...job.task}` | yes (resubmit) | yes |
| `assessment_failure` auto-recovery | `src/assessment.mjs:910` → `decide` → `submit` | preserved | yes | yes |
| Scheduled recovery (`tick` step 0) | `src/assessment.mjs:989` → `decide` → `submit` | preserved | yes | yes |
| `hermes-cli submit` / direct local submit | `src/hermes-cli.mjs:44` | `local` (trusted operator channel) | no | no — documented, see N1 |

Channel preservation and re-checks were exercised, not just read: `reassess` returned a job with `channel:'mcp'`; a scheduled network recovery advanced past its `2`-minute backoff, produced a replacement job with `channel:'mcp'`, and dispatched only canonical paths; a `local`-channel submit still accepted paths outside the roots (N1).

The dispatch-time re-check is positioned at `src/assessment.mjs:750-757`, after the JEV-accept branch and before `markDispatched` (758) and before `deps.dispatch` (781), so a symlink swap cannot make a changed path the one that is recorded as dispatched. `checkTaskPaths` (`src/mcp-guard.mjs:29-45`) resolves both projectRoot and brief with `realpathSync`, requires the project to be a direct child of a configured root with a regular `docs/agents/fleet.json`, and keeps the brief inside by path segments (so `..notes.md` passes but a symlink escaping the root fails). `submit` assigns `task.projectRoot = paths.projectRoot` and `task.brief = paths.brief` (`src/assessment.mjs:828-829`), and `defaultDispatch` uses exactly those fields (`src/assessment.mjs:469`).

## Findings

### Blocking

None.

### Should-fix

None.

### Notes

**N1 — the `local` (operator) channel is intentionally unchecked; B3 is narrowed, not closed.** `src/hermes-cli.mjs:44` and any direct `assessor.submit(pkg)` with no explicit `channel` assign `local` (`src/assessment.mjs:824`), which is absent from `UNTRUSTED_CHANNELS` (`src/mcp-guard.mjs:19`), so neither the submit check nor the dispatch re-check applies. Reproduced: `submit(pkg(outsideRoot, outsideBrief))` returned `ok:true`, `channel:'local'`, and `run → 'dispatched'` with the outside paths. This matches the guard's own statement that every agent runs as the same Linux user and a process that can submit can also run the dispatcher itself (`src/mcp-guard.mjs:11-14`); it is not a regression and no MCP/coordination call can select this channel, but the fix should not be read as authentication of `authorization.by` or as isolation from a process with shell access.

**N2 — `base` and `timeout` from untrusted packages still reach `agent-project` argv.** `src/assessment.mjs:470-471` forwards `task.base` and `task.timeout` verbatim; the guard checks only projectRoot and brief. Reproduced: an MCP-channelled package with `base:'--attack-ref'` dispatched with that value intact. The fix's acceptance criteria claim path containment for projectRoot/brief only, so this is not an overclaim, but these fields still steer the worker (`bin/agent-project:36,165`) and remain caller-controlled under the same-user limit.

**N3 — `authorize` re-check validates `paths.ok` but does not compare canonical paths to the stored ones.** `src/assessment.mjs:948-951` omits the `paths.projectRoot !== job.task.projectRoot` / brief comparison that `runJob` performs at 754. Consequence: if a brief is swapped to a *different still-valid* project under the roots, `decide('authorize')` succeeds and records an override, but the next `run` fails closed at 754. No dispatch occurs, so this is a consistency/audit-noise issue rather than a bypass; aligning the two checks would make the override response truthful.

**N4 — projectRoot must be a direct child of a configured root.** `src/mcp-guard.mjs:37` uses `path.dirname(projectRoot) === r`, so nested worktrees (for example `~/projects/.worktrees/...`) need `AGENT2MIND_PROJECT_ROOTS` set to the worktrees' parent for the compact-brief MCP flow. This is the documented design (`tasks/T17b-security-mcp-submit.task.json` acceptance: "directly under AGENT2MIND_PROJECT_ROOTS"), noted as a deployment detail for Hermes, not a security weakness.

## Checks

- `git diff 590151c 83ab232` read in full; only the six listed files changed, no implementation file touched by this review.
- `node --test test/security-mcp-submit.test.mjs`: **7/7 pass** (0 fail, 0 cancelled, 0 skipped).
- `npm test`: **1090/1090 pass** (0 fail, 0 cancelled, 0 skipped).
- Reproduced with a temporary offline harness (stubbed JEV, dispatch, caps, evidence; no server, no network): compact-brief MCP submit dispatches; coordination event with `channel:'local'` is forced to `coordination`; MCP package carrying `channel:'local'` outside the roots is rejected; JEV-escalate job with a swapped brief is rejected by `authorize`; `reassess` preserves `mcp`; scheduled network recovery preserves `mcp` and dispatches only canonical paths; a `local` submit accepts outside paths; `base` reaches dispatch unchecked.
- Verified the dispatch re-check precedes `markDispatched` (`src/assessment.mjs:750-757` vs 758) and that `defaultDispatch` uses the canonical `task.projectRoot`/`task.brief` (`src/assessment.mjs:469`).
- Verified all `api.submit`/`store.submit` call sites (`grep`): MCP 329, coordination 1003, decide 955/973, tick 1019, CLI 44; no other route into the assessor exists in `src/`, `mcp/`, or `bin/`.
- Verdict JSON conforms to the schema in the `docs/review-verdict.md` revision on branch `agent/copilot/review-verdict` (the file is not present on this branch): accept with zero blocking findings, unique IDs, repository-relative file paths, integer lines, non-empty checks/unverified arrays, 7/40-hex base/head.

## Unverified

- No live MCP server, HTTP API, daemon supervisor, or real `agent-project` / `agent-dispatch` spawn was started (read-only review; constraints respected). The MCP boundary was exercised only through the stdio `tools/call` test in `test/security-mcp-submit.test.mjs`.
- JEV/TypeSafe was stubbed with `accept` / `escalate`; whether an attacker-influenced package can obtain `outcome:'accept'` from the real assessor was not tested (out of scope; B3 was about missing caller binding, as the original security review noted).
- Real plan files from a production `createPlanStore()` were not used to test the residual S3 case (planId bound to substituted content); that analysis is from code plus the test harness plan store.
- Windows `path.delimiter`, relative or trailing-separator entries in `AGENT2MIND_PROJECT_ROOTS`, symlinked `docs/agents/fleet.json` pointing outside the project, and multi-account `AGENT2MIND_AGENT_HOME` configurations were not exercised.
- `--base` interpretation by the operator-defined dispatcher in `agent-dispatch` was not verified (N2 records only that the value reaches `agent-project`).
