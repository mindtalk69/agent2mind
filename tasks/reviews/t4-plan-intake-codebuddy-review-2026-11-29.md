# Independent review — T4 plan intake (codex)

- task: t4-plan-intake
- reviewer: codebuddy/hy3
- base: `c481399` · head: `5d3224b`
- brief: `tasks/agent-codex-t4-plan-intake.md`
- verdict: **accept** (0 blocking, 1 should-fix, 2 notes)

## Scope

`git diff --name-status c481399 5d3224b` contains exactly two additions, both on the brief's `Files:` allowlist:

- `src/plan-intake.mjs` (125 lines, new)
- `test/plan-intake.test.mjs` (195 lines, new)

No implementation file outside the allowlist was touched. The `(new file)` entries that gate-push would flag here are the expected false positive — scope was confirmed by direct diff inspection. Per the review constraints I wrote only the two report files.

## Checks performed (actual output)

| Command | Result |
|---|---|
| `node --check src/plan-intake.mjs` | exit 0 (`CHECK_OK`) |
| `node --test test/plan-intake.test.mjs` | 10 tests, 10 pass, 0 fail (229 ms) |
| `npm test` (`node --test`) | 1406 tests, 1406 pass, 0 fail, 0 skipped (57.9 s) |

Additional read-only probes against the real modules (temp dirs, cleaned up):

- **Dedupe state matrix.** Ran `readyPlanTasks` with one synthetic job per every `JOB_STATES` value (`src/assessment.mjs:56`). All ten non-final states — including `blocked`, `needs-clarification`, `awaiting-orchestrator`, `dispatch-unknown`, `queued`, `running`, `qualified`, `dispatched`, `verifying`, `awaiting-retry` — block resubmission; only `accepted`, `cancelled`, `superseded` allow it. `FINAL_JOB_STATES` (`src/plan-intake.mjs:7`) is correct. The lead's concern that a held failure might be retried by intake is **not** realized.
- **dependsOn source.** `dispatchGate(plan, { taskId: 'B' })` returns `dispatch:false, blockers[0].code === 'dependency-pending'` when `A` is `queued`/`ready`, and `dispatch:true` once `A` is `accepted`. `checkPlanTasks` (`src/plan-intake.mjs:19`) filters on that gate result rather than re-implementing the dependency rule. Confirmed at `src/plan.mjs:889-894`.
- **Revision/supersede.** Simulated revision 1 submit → mark job `running` → authorize revision 2 → run intake again. Result: new job `queued` with the same `taskId` (`A-a820335c8bfed1ef`), old job `superseded` with `supersededBy` pointing at the new id. `pkg.id` (`src/plan-intake.mjs:77-78`) is stable across revisions because the hash covers only `[plan.id, task.id]`; `taskRevision` in the store (`src/assessment.mjs:147-155`) includes `planRevision`, producing a distinct job id and triggering the supersede loop at `src/assessment.mjs:282-286`. A new revision **can** resubmit a task whose previous-revision job is still running, and it supersedes correctly.
- **Brief publish.** Confirmed Node's `fs.linkSync` EEXIST error carries `path === temporary` and `dest === file`, which is the precondition for the benign-collision branch at `src/plan-intake.mjs:41-46`. The existing collision test (test:184) exercises the differing-content rejection.
- **Path safety.** `safeBriefId` (`src/plan-intake.mjs:52`) rejects `/`, `\` and NUL before `writeBrief`; the safe check happens before any file write, so a `../outside` task id cannot escape `briefDir`. Verified by test 9 and by reading the call order at `src/plan-intake.mjs:66-87`.
- **Import cycle.** `plan-intake.mjs` imports `normalizeTaskPackage` from `assessment.mjs` and `dispatchGate` from `plan.mjs`; the lead will add the reverse edge `assessment.mjs → plan-intake.mjs`. `plan-intake.mjs` has no top-level use of either import — only constant/function declarations — and `assessment.mjs` top level is imports, constants and function declarations. ESM live bindings make the cycle safe as it stands.

## Findings

### S1 — should-fix — dedupe test omits the failure-held states it must protect (`test/plan-intake.test.mjs:90`)

The dedupe test exercises only `queued`, `running`, `dispatched`, `awaiting-retry` as blocking states and `cancelled`/`superseded` as non-blocking. It never asserts `blocked`, `needs-clarification`, `awaiting-orchestrator` or `dispatch-unknown` — the states that mean "a failure was returned to the Orchestrator, intake must not retry it" (`AGENTS.md` rule 5 / orchestrator contract §3).

Concrete scenario: a worker fails, assessment moves the job to `awaiting-orchestrator`, and the Orchestrator has not yet decided. Today `readyPlanTasks` correctly refuses to resubmit (verified in the matrix above), but nothing in the test suite would catch a future edit that adds `awaiting-orchestrator` to `FINAL_JOB_STATES`. With this module wired into the supervisor tick, that regression would auto-retry an orchestrator-held failure on the next tick — a policy violation with no test to stop it. Add those states to the loop at line 90.

### N1 — note — ESM import cycle is safe now but fragile (`src/plan-intake.mjs:4`)

When `submitReadyPlanTasks` is imported by the assessment tick, `assessment.mjs ↔ plan-intake.mjs` becomes a cycle. It is safe today: `plan-intake.mjs` only references `normalizeTaskPackage` and `dispatchGate` inside function bodies, so no binding is read during module evaluation. Recommend the lead keep it that way — import the intake function lazily inside the tick, or extract `normalizeTaskPackage` into a small shared module — rather than adding top-level use of the cross-imported bindings. Not a defect in this diff; the brief explicitly defers wiring.

### N2 — note — new-revision resubmission supersedes an in-flight job (`src/plan-intake.mjs:77`)

Verified above: because `pkg.id` is stable across revisions, a new revision's submit supersedes the previous revision's job even when that job is `running` or `dispatched` (`src/assessment.mjs:282-286`). Intake itself does not cancel a worker, so the supervisor must ensure the in-flight attempt is actually stopped before the supersede takes effect. This is pre-existing assessment-store behavior, not introduced by this diff, and matches the brief's stated intent ("Hermes supersedes older jobs with the same task id and project"); recorded as an operational caveat for the wiring step.

## Karpathy-guidelines check (AGENTS.md rule 10)

- **Think before coding:** the package deliberately delegates gate/dependency rules to `dispatchGate` and validation to `normalizeTaskPackage` instead of restating them; the brief-id handling states its concurrency assumption in a comment. Good.
- **Simplicity first:** 125 lines for three exports, no speculative configuration. Hard-link publish is one small function. Good.
- **Surgical changes:** only the two allowlisted new files; no edits to `plan.mjs`, `assessment.mjs` or `cli.mjs`. Good.
- **Goal-driven execution:** the brief's verify commands were run and pass; the acceptance matrix is covered by 10 tests. The one gap is S1.

## Areas not verified

- **Future integration.** No wiring into `assessment.mjs`'s tick exists in this diff (out of scope by the brief), so end-to-end intake-from-tick behavior and the ESM cycle under the real import graph were reasoned about but not executed.
- **Multi-process brief concurrency.** The EEXIST error shape and the differing-content rejection were checked; a genuine two-process simultaneous `submitReadyPlanTasks` race on one brief filename was not stress-tested.
- **Live dispatch / services.** Per constraints no servers on 7317/7417 and no external network; every submission used a fake `submit` plus temp stores. Real Hermes dispatch, lane eligibility and JEV were not exercised.
- **gate-push.** Not run (no network/tool in this review); scope was confirmed by direct `git diff --name-status` inspection against the allowlist.
- **`safeBriefId` exotic ids.** Rejection of `/`, `\` and NUL is tested; other unusual-but-legal task ids (unicode, leading dots, very long names) were not enumerated.

## Verdict rationale

All brief acceptance criteria are satisfied, all three verification commands are green, scope is clean, and the four lead-flagged correctness concerns (dedupe states, dependsOn source, revision/supersede, brief path safety) check out against the code and targeted probes. The single should-fix is a missing regression test, not a present defect; there is no blocking finding, so the verdict is **accept**.
