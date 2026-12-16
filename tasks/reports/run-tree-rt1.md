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

## Blocking Findings Fixed (B1–B6)

Verified by running `test/run-tree-model.test.mjs` against `HEAD` (`602b1bf`), `325a46e`, and `6444e1e`, plus isolated mutations against the fixed `public/run-tree-model.js`: all 22 tests pass on the updated `public/run-tree-model.js`.

1. **B1 — Determinism without `opts.now`**
   - **Change (`public/run-tree-model.js`)**: Removed the `Date.now()` fallback in `buildRunTree` (`nowMs = options.now === undefined ? null : toMs(options.now)`). `computeElapsedMs` uses only recorded `startedAt`/`endedAt` timestamps and `opts.now`; when `opts.now` is omitted and an active (non-terminal, non-queued, `endedAt == null`) attempt exists, `elapsedMs` stays `null` and a warning (`Reference clock (opts.now) not provided; elapsedMs is null for active attempts`) is recorded.
   - **Test failing on old head**: `B1: omitted opts.now never falls back to Date.now(); running elapsedMs is null with warning and stable across advancing clock` (failed on `6444e1e` because `elapsedMs` changed from `600000` to `660000` when the mocked `Date` clock ticked +60s).

2. **B2 — Dispatch identity (`data.branch` <-> `project/worktree@started`)**
   - **Change (`public/run-tree-model.js`)**: Added `branchToWorktree`, `taskWorktree`, and `taskProject` helpers and collected recorded branches/worktrees (and `taskId` / `correlationId` links) from `coordination.recent`, `coordination.handoffs`, and `plan.tasks[]` in `collectObjectives` and `buildRunTree`. Live `dispatch` tasks (`sourceKind === 'dispatch'`) match the objective by `(branch / worktree, project)` and resolve back to their recorded `planTask` (replacing the queued plan row instead of emitting a duplicate queued node, while inheriting `dependsOn`/`reviewOf` and aliasing dependent/gate references). Also excluded `sourceKind === 'dispatch'` `runId` (which `normalizeDispatchTask` sets to `started` timestamp) from cross-project `runIds` matching.
   - **Test failing on old head**: `B2: dispatch.acknowledged data.branch resolves to normalized live dispatch worktree and counts summary.running` using `normalizeCoordinationEvent`, `normalizeDispatchTask`, and `planSummary` (failed on `6444e1e` with `summary.running: 0 !== 1`).

3. **B3 — Bare Orca task IDs in dependencies and gates**
   - **Change (`public/run-tree-model.js`)**: Added `parseOrcaTaskId` (`orca:<runId>:<taskId>`), indexed Orca `runId`s and bare IDs per objective, and updated `resolveTaskRef` so when the owner (or explicit `reviewOf.run`) has a recorded Orca `runId`, bare references resolve inside `orca:<runId>:<bare>` FIRST before falling back to exact/plan-task matches (and never cross-matching other Orca runs). When the owner has NO recorded run and the reference is bare, `resolveTaskRef` collects both bare/plan-alias candidates and selected Orca run candidates BEFORE accepting a bare match, emitting an ambiguity warning and no edge whenever more than one candidate across runs (plain-plus-Orca or multiple Orca runs) exists. Updated gate indexing so `gate.runId` resolves `orca:<runId>:<bare>` first, and unscoped bare gates (such as from `normalizeGates`) check all matching candidate tasks across all supplied `tasks` and `plans` (`collectGateBareMatches`) — rejecting ambiguous matches (plain-vs-Orca or multi-run across different objectives) without marking the task `Needs you` and emitting an ambiguity warning.
   - **Tests failing on old heads**:
     - `B3: bare Orca dependency and gate IDs resolve within the recorded run and refuse ambiguous multi-run matches` (failed on `6444e1e` because `n2.parentId` fell back to `'obj-orca'` instead of `'orca:run-1:t1@d1'`).
     - `B3: Orca task resolves bare dependency inside its recorded run before plain tasks; unscoped gates reject plain-vs-Orca and cross-objective ambiguity` (failed on `325a46e` because `orca:run-a:deploy` resolved `'prep'` to plain `'prep#1'` instead of `'orca:run-a:prep@d1'`, unscoped `g-prep` marked plain `'prep'` `Needs you`, and cross-objective `g-cross` marked `'orca:run-1:prep'` `Needs you`).
     - `B3: unscoped consumer rejects plain-plus-multi-Orca and plain-plus-single-Orca bare dependency ambiguity` (failed on `602b1bf` because plain `prep` matched before checking `bareOrcaTasks`, giving `consumer` `parentId: 'prep#1'` with no ambiguity warning).

4. **B4 — Independent counting of `failed` and `needs-you` (`openDecisions`)**
   - **Change (`public/run-tree-model.js`)**: `deriveAttemptPresentation` now returns `isFailed` alongside presentation fields, and `buildRunTree` tracks `failedNodeIds` internally (without adding extra keys to public `node` objects) so an attempt with a recorded failure lifecycle and an open gate presents as `Needs you` while contributing to both `summary.failed` and `summary.openDecisions`.
   - **Test failing on old head**: `B4: failed attempt with an open gate counts in both summary.failed and summary.openDecisions` (failed on `6444e1e` with `summary.failed: 0 !== 1`).

5. **B5 — Finite numeric cost only**
   - **Change (`public/run-tree-model.js`)**: Restricted `extractCost` to finite non-negative numbers in `costUsd` or `cost` directly on the record, dropping `{ usd }` and `{ totalUsd }` object unwrapping.
   - **Test failing on old head**: `B5: object-valued cost fields are ignored; only finite numeric costUsd or cost counts` (failed on `6444e1e` with `node.cost: 2 !== null` for `cost: { usd: 2 }`).

6. **B6 — Order-independent per-task attempt union, cost resolution, and summation**
   - **Change (`public/run-tree-model.js`)**: Grouped all belonging rows per `taskId` (`liveTaskRowsById`) instead of letting the last row overwrite earlier snapshots, and replaced `collectAttemptsForTask` with `collectAttemptsForTaskRows` (using deterministic row/candidate ordering via `compareTaskRows` / `compareAttemptCandidates`, ending with a canonical sorted-key JSON tie-break `canonicalStringify` over the snapshot) to preserve the union of recorded attempts (`attempts[]` and top-level snapshots) across all rows sharing a `taskId` with one node per `attemptId`, deterministic `isCurrent`/`dependsOn`/`reviewOf`/`title`/`reviewState`, and post-union `capped` detection. Pre-resolved cost per `attemptId` across all belonging rows sets conflicting costs to `null` with a warning, and sums unique `attemptId`s in sorted order via Neumaier compensated summation rounded to micro-dollars.
   - **Tests failing on old heads**:
     - `B6: cost resolution across duplicate attemptIds and summation are order-independent and flag conflicts` (failed on `6444e1e` with `recordedUsd: 0, partial: true` vs `0.42, partial: false`, and `0.250001` vs `0.25` for `0.01 + 0.24 + 0.0000005` reversed).
     - `B6: multiple rows sharing the same taskId preserve the union of attempts, edges and costs in any row order` (failed on `325a46e` when the short row was last, dropping `job#1`, the retry edge, `failed: 1`, and `0.18` from `recordedUsd`).
     - `B6: tied snapshots of the same attempt produce identical output across all six permutations` (failed on `602b1bf` when tied `job#2` snapshots with differing `dependsOn`, `review.state`, and `costUsd` were reordered, flipping `parentId`, parent edge order, `Needs you` vs `Orchestrator deciding`, and `summary.openDecisions`).

## Additional Cases Not Derivable From Records

- **Ambiguous bare Orca IDs across multiple runs without `runId`**: When `normalizeGates` emits a bare `taskId` (it drops `runId`) and the objective includes tasks with that same bare ID in more than one Orca run, or a non-Orca task depends on a bare ID present in multiple runs, the owning run cannot be derived; `buildRunTree` refuses to guess, attaches no edge/gate, and emits a warning.
- **Unlinked `dispatch.acknowledged` without `taskId` alongside queued plan tasks**: When `dispatch.acknowledged` records `data.branch` without `taskId` (or matching `correlationId`), the live worktree task links to the objective and counts in `summary.running`, but cannot be proven to replace a specific queued row in `plan.tasks[]`.

## Known limits accepted at merge (orchestrator, operator-approved 2026-12-16)

Codex rejected the fix-3 head (`b541f04`, verdict `tasks/reviews/run-tree-rt1-model-fix3-codex-review-2026-12-16-b541f04.verdict.json`) on two order-dependence cases that need contradictory snapshots of the SAME attempt. Everything else in B1 to B6 was confirmed with mutations. The model merged with these two documented, not fixed:

1. **Conflicting `dependsOn` across tied snapshots.** When snapshots of one attempt tie on every sort key and list different `dependsOn`, the model unions the lists (an extra parent edge) instead of taking the canonical snapshot's list. Output is still identical in every row order; only the extra edge is wrong.
2. **Objective and project fallback read tied rows in input order.** With no objective title in plan or coordination, two tied rows that differ only in objective (or project) can change `objective.title`/`project` and, in the branch-only dispatch case, whether a running dispatch counts (`summary.running` 1 or 0).

Neither occurs with consistent records (one snapshot per attempt, or snapshots that agree). If the dashboard ever shows two tied, disagreeing snapshots of one attempt, treat the totals as unreliable and fix the producer. A follow-up round can close both (canonical-first for `dependsOn`, canonical resolution for objective and project).
