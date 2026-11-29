# Independent review — codex t4-plan-intake (2026-11-29)

- task: t4-plan-intake
- plan-rev: n/a (brief `tasks/agent-codex-t4-plan-intake.md`, committed on main)
- base: c481399, head: 5d3224b
- scope: read-only review of `git diff c481399 5d3224b`; only these two files written
- verdict: **accept** (no blocking findings)

## Diff under review

`git diff c481399 5d3224b --stat` shows exactly two new files, 320 insertions, no
modifications to existing code — in scope per the brief (which forbids touching
`src/plan.mjs`, `src/assessment.mjs`, `src/cli.mjs` and every other file):

- `src/plan-intake.mjs` (125 lines: `readyPlanTasks`, `planTaskPackage`, `submitReadyPlanTasks`)
- `test/plan-intake.test.mjs` (195 lines, `node:test` + `node:assert/strict`, 10 tests)

Karpathy check (AGENTS.md rule 10): minimal and surgical — three small exports, no
speculative features, no adjacent-code churn, brief-shaped tests written first as the
success criteria.

## Brief acceptance mapping (all verified by running the code)

| Brief requirement | Result |
|---|---|
| A, B(dependsOn A) → only A; after A `accepted` → B | pass — first test, ran green |
| draft / needs-revision / stale-authorization plan → nothing | pass — second test covers `draft`, `needs-revision`, blocking finding, `revalidationRequired`, `running` task, unknown dep, `revision: 2` |
| active job for A → not resubmitted; cancelled/superseded → resubmitted | pass — third test covers `queued`/`running`/`dispatched`/`awaiting-retry` blocked, `cancelled`/`superseded` resubmitted |
| reviewer-gate task skipped | pass — fifth test |
| task without `verify` → skipped with `missing`, no brief, no submit | pass — sixth test, asserts `fs.existsSync(briefDir)` is false |
| brief file mode 600 (dir 700) with Files list and verify command | pass — seventh test asserts modes and all four sections |
| package passes `normalizeTask` with no `missing` | pass — seventh test |
| `npm test` green; `node --check src/plan-intake.mjs` | pass — see Checks |

## Lead notes (checked against the code, not only the tests)

1. **Dedupe vs failure states — correct.** `FINAL_JOB_STATES` in
   `src/plan-intake.mjs:6` is `accepted/cancelled/superseded`, so every other job
   state blocks resubmission of the same planId+planTaskId+planRevision. That is
   what the lead requires: `src/assessment.mjs:56-58` defines `JOB_STATES` with no
   `failed` state — failures surface as `blocked`, `awaiting-orchestrator`,
   `awaiting-retry` or `dispatch-unknown`, all non-final here, so a failed job
   blocks intake resubmission and stays with the orchestrator. Belt and braces:
   `dispatchGate` independently returns `task-awaiting-decision` for plan tasks in
   `awaiting-orchestrator`/`awaiting-human` (`src/plan.mjs:883`).
2. **dependsOn enforcement comes from `dispatchGate` — confirmed in code.**
   `checkPlanTasks` (`src/plan-intake.mjs:8-19`) calls
   `dispatchGate(plan, { taskId: task.id, at })` per task and `readyPlanTasks`
   keeps only `gate.dispatch`; the dependency rule itself is the
   `dependency-pending` blocker in `src/plan.mjs:889-893` (a dep qualifies only
   when `accepted`, plus the reviewer-gate `verifying` exception). The A→B test
   exercises it end to end.
3. **`pkg.id` stable across revisions; supersede is assessment's job.**
   `pkg.id` hashes only `[plan.id, task.id]` (`src/plan-intake.mjs:66-68`), so it
   is stable across revisions and distinct across plans (fourth test: two plans
   with task `A` yield two jobs). `taskRevision` (`src/assessment.mjs:147`)
   includes `planRevision`, so a new revision gets a new job id and `submit()`
   supersedes old-revision jobs — but only ones in `OPEN_STATES`
   (`src/assessment.mjs:61,283-288`). See N1.
4. **Brief write is fail-closed.** `writeBrief` (`src/plan-intake.mjs:22-42`)
   enforces dir mode 700, writes temp with `wx` mode 600, publishes via
   `linkSync`, and on `EEXIST` throws unless the existing file is a 600 file with
   identical content — so a colliding filename (tenth test: `plan-A-B`+`C` vs
   `plan-A`+`B-C`) keeps the first brief and skips the second. `safeBriefId`
   (`src/plan-intake.mjs:44`) rejects `/`, `\`, NUL; see N2. Missing-field tasks
   return before any FS touch (sixth test asserts the brief dir is never created).
5. **No ESM import cycle.** `plan-intake` imports `assessment.mjs` and `plan.mjs`;
   `assessment.mjs:16` imports `plan.mjs`, but `plan.mjs` imports only
   `fs`/`path`/`crypto`/`paths.mjs`/`capacity.mjs`/`task-type-lint.mjs` — the graph
   is a DAG. Both imports are used only inside function bodies at call time, so
   no top-level evaluation hazard. No move needed.
6. **gate-push `(new file)` scope escalation** is a known false positive per the
   lead note; the diff adds only the two brief-listed new files, so there is no
   genuine scope violation to report.

## Findings

### N1 (note) — new revision does not supersede a previous-revision job in `dispatched`/`verifying`/`awaiting-retry`

`src/plan-intake.mjs:11` dedupes per planRevision exactly as the brief specifies,
so a new revision resubmits even while the previous revision's job is still open.
`submit()` (`src/assessment.mjs:283-288`) then supersedes only `OPEN_STATES`
members — `queued`, `running`, `qualified`, `blocked`, `needs-clarification`,
`awaiting-orchestrator`, `dispatch-unknown` — leaving an old-revision job in
`dispatched`, `verifying` or `awaiting-retry` alive alongside the new one.
Concrete scenario: revision 1 of task A is `dispatched` to a worker; the plan is
re-authorized as revision 2; intake submits A-r2 (nothing blocks it: different
`planRevision`), and `submit()` creates a second live job without superseding
the r1 worker. Not blocking: the dedupe is exactly what the brief asked for, and
the supersede set belongs to `assessment.mjs` (out of scope for this task); the
tick's duplicate-authorization path (`src/assessment.mjs:868-901`) is where the
lead's wiring will meet it. Flagging so the tick-wiring task decides whether
that path covers it.

### N2 (note) — `safeBriefId` allows control characters and bare `..`/`.`

`src/plan-intake.mjs:44` rejects only `/`, `\` and NUL, so ids containing
newlines or control characters pass validation and land in a filename (cosmetic:
log/forgery nuisance, no traversal — the id is always one path component of
`<briefDir>/<planId>-<taskId>-r<rev>.md` and `path.resolve` cannot escape on a
component without a separator). Bare `..` / `.` likewise pass but are harmless
for the same reason (`plan-..-r1.md` is a single component). Concrete scenario:
task id `"A\nB"` produces a two-line filename that still stays inside `briefDir`.
Not blocking: traversal — the actual threat — is closed, and the tenth test
proves the collision path fails closed.

## Checks performed

- `node --check src/plan-intake.mjs` — pass.
- `node --test test/plan-intake.test.mjs` — 10/10 pass.
- `npm test` — 1406/1406 pass, 0 fail.
- Read `src/assessment.mjs` `JOB_STATES`/`OPEN_STATES`/`normalizeTaskPackage`/
  `taskRevision`/`submit` and `src/plan.mjs` `dispatchGate` to corroborate every
  lead note against the code, not the tests.
- Confirmed out-of-scope files untouched: diff touches only the two brief-listed
  new files.

## Unverified

- gate-push diff gate not run (read-only review worktree; the `(new file)`
  escalation is a known false positive per the lead note).
- Live supervisor-tick wiring (`assessment.mjs` tick integration) does not exist
  yet — the brief explicitly defers it; N1's supersede interaction will only be
  observable once that lands.
