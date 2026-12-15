# RT1 Report: Pure Run Tree Model

Files:
- `public/run-tree-model.js` (`RUN_TREE_MODEL.buildRunTree`)
- `test/run-tree-model.test.mjs` (exports `buildRunTreeFixture` and `FIXTURE_NOW` for RT2)

## Shared Fixture Builder

`test/run-tree-model.test.mjs` exports:
- `buildRunTreeFixture(overrides = {})` -> `{ input: { tasks, coordination, gates, plans }, opts: { objectiveId, now } }`
- `FIXTURE_NOW` (`'2026-12-15T10:10:00.000Z'`)

It builds one objective (`plan-demo-pricing`), one orchestrator (`claude` / `claude-opus-4-5`), parallel tasks `task-a` and `task-b` (`dependsOn: []`), `task-a` failing on attempt 1 (`task-a#1`) and succeeding/accepted on attempt 2 (`task-a#2`), an open operator gate on `task-b` (`Needs you`), `task-c` depending on `task-a` (`running`), and review task `task-r` with `reviewOf` pointing to `task-a#2`.

## Record Fields Relied On (File + Line)

### Tasks & Attempt History
- `public/live-store.js`: `store.tasks` (L78), `store.coordination` (L80), `store.gates` (L86), `ATTEMPT_CAP = 20` (L45), `mergeTask` attempt preservation (L183-187), `LIFECYCLE` vocabulary including `verifying`, `awaiting_review`, `awaiting_orchestrator`, `awaiting_human` (L24-40).
- `src/live-state.mjs`: `taskBase` (`id`, `project`, `runId`, `worktree`, `agent`, `label`, `lifecycle`, `state`, `accepted`, `verification`, `review`, `attempt`, `attemptId`, `attempts`, `startedAt`, `endedAt`, `dependsOn`, `updatedAt`) (L187-236); `attemptOf` (`n`, `id`, `agent`, `startedAt`, `endedAt`, `lifecycle`, `state`, `exit`, `reason`) (L432-444); `mergeAttemptHistory` and `ATTEMPT_CAP = 20` (L44, L449-470).
- `src/assessment.mjs`: `normalizeTaskPackage` `planId`, `planRevision`, `planTaskId` (L237-242) and `reviewOf` (`assessmentId`, `run`, `agent`, `model`, `taskId`, `reportPath`, `base`, `head`, `advisory`) (L254-260).

### Coordination & Objectives
- `src/coordination.mjs`:
  - `normalizeCoordinationEvent`: `id`, `type`, `at`, `project`, `objective`, `objectiveId`, `correlationId`, `handoffId`, `taskId`, `attemptId`, `agent`, `status`, `data` (L228-266).
  - `handoffFrom`: `id`, `handoffId`, `correlationId`, `project`, `objective`, `objectiveId`, `agent`, `taskId`, `attemptId`, `status`, `lastAt`, `sentAt`, `acknowledgedAt`, `dispatchRequestedAt`, `dispatchAcknowledgedAt`, `resultAt` (L380-425).
  - `derivePlan`: `observed`, `id`, `revision`, `project`, `objective`, `state`, `tasks`, `lastAt` (L430-559).
  - `deriveCoordination`: `plan`, `handoffs`, `recent` (L718-736).

### Plans
- `src/plan.mjs`: `PLAN_STATES` (L36-39), `PLAN_TASK_STATES` (`awaiting-orchestrator`, `awaiting-human`) (L41-44), `normalizeTask` (`id`, `objective`, `dependsOn`, `state`, `attempt`, `dispatch`, `reviewer`) (L156-194), `normalizePlan` (`id`, `revision`, `project`, `objective`, `tasks`, `authorization`, `state`, `createdAt`, `updatedAt`) (L237-316), and `planSummary` returned by `GET /api/plans` (L1256-1297; served at `src/server.mjs` L601-605).

### Operator Gates
- `src/live-state.mjs`: `normalizeGates` (`id`, `taskId`, `status`, `question`) (L633-640) and open-gate status check `/resolv|closed|answer/` (L406).
- `src/orca-monitor.mjs`: `normalizeGate` (`id`, `task`, `status`, `question`) (L95-102).

## What Could Not Be Derived (Gaps in Current Records)

1. **Worker `model` per attempt**: `taskBase` (`src/live-state.mjs` L187-236), `attemptOf` (`src/live-state.mjs` L432-444), and `planSummary` (`src/plan.mjs` L1260-1266) do not carry a per-attempt `model` field today (`model` is stored on `agentRecords` / `fleet.json`, not inside `store.tasks` or `attempts[]`). `buildRunTree` reads `attempt.model` / `task.model` when present and otherwise leaves `model: null`.
2. **Project orchestrator `(agent + model)` on plans/coordination**: `planSummary` (`src/plan.mjs` L1256-1297) carries `authorization.by` (actor name only, optional) and does not include the resolved orchestrator `{ agent, model }` from `resolveOwner` (`src/orchestrator-owner.mjs` L14-27). When no `orchestrator: { agent, model }` record is present on the plan, coordination, or input, `buildRunTree` returns `orchestrator: null` (or `{ agent, model: null }` if only `agent` is present) and records a warning.
3. **Objective link (`objectiveId` / `planId`) on dispatch/Orca tasks**: `taskBase` (`src/live-state.mjs` L187-236) does not include `objectiveId` or `planId` directly. When tasks lack `objectiveId`/`planId`, `buildRunTree` links them only via explicit ID membership in `plan.tasks[]`, `coordination.handoffs[]`, or `coordination.recent[]` (`taskId` / `planTaskId` / recorded `runId`), never guessing by project or timestamp.
4. **Parent lineage on `store.tasks` without a plan**: `normalizeDispatchTask` (`src/live-state.mjs` L273) and `normalizePlan` (`src/plan.mjs` L166) normalize absent `dependsOn` to `[]`. Any non-review task with empty `dependsOn` attaches directly to `objective.id` with a `"parent not recorded"` warning and no invented `parent` edge.

## Cost Finding

**No actual per-attempt USD cost is recorded anywhere in the codebase today.**
- `src/delegation.mjs` (L29, L99, L339, L353-354, L369) and `src/strategy-store.mjs` (L50, L66-68, L198, L268) only define `limits.costUsd` / `maxDirectExecutionCostUsd`, which are **policy caps**, never incurred cost.
- `src/health.mjs` (`spendFromSessions`, L129-170) reads token counts (`input`, `output`, `cache`, `total`) from machine-wide CLI session logs (`.pi`, `.grok`, `.codex`, `.local/share/opencode`), not per-attempt USD cost.
- `public/app.js` (`costLine`, L1831-1841) only estimates machine-wide spend in the Spend card from session tokens × listed model rates.

Accordingly, `buildRunTree` ignores `limits.costUsd`, never estimates from tokens or elapsed time, sets `node.cost = null` unless an attempt/task record carries an explicit numeric `costUsd`/`cost`, deduplicates by `attemptId`, and reports `summary.cost = { recordedUsd: 0, attemptsWithCost: 0, attemptsTotal: N, partial: N > 0 }` when no attempt cost is recorded.
