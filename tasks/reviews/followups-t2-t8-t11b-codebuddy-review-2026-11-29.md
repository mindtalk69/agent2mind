# Independent review — followups-t2-t8-t11b (codebuddy/hy3)

## Verdict

accept — all four brief items are implemented in the six allowlisted files, each has a test, and every check is green. The four notes below are behaviour/scope observations, not gate defects.

## Scope inspected

- `git diff c481399 6a3df21`: 6 files, +79/−13 — `src/capability-registry.mjs`, `src/plan.mjs`, `src/task-type-lint.mjs`, `test/capability-registry.test.mjs`, `test/reviewer-gate.test.mjs`, `test/task-type-lint.test.mjs`. All are in the brief's Files list; no `src/assessment.mjs` change, no other file, no dependency or package file change.
- Brief `tasks/agent-codex-followups-t2-t8-t11b.md` read in full; PRD rows T2, T8, T11b cross-checked; AGENTS.md rule 10 and `.agents/skills/karpathy-guidelines/SKILL.md` applied.

## Checks performed

- `node --check src/plan.mjs && node --check src/task-type-lint.mjs && node --check src/capability-registry.mjs` — 3/3 OK.
- `node --test test/reviewer-gate.test.mjs test/task-type-lint.test.mjs test/capability-registry.test.mjs` — 70 tests, 70 pass, 0 fail, 0 skipped.
- `npm test` — 1400 tests, 1400 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo.
- Item-by-item diff trace: T2 → `src/plan.mjs:978-992`; T8 N1 → `src/task-type-lint.mjs:50`; T8 N2 → `src/task-type-lint.mjs:40-49`; T11b N1 → `src/capability-registry.mjs:115-119`. Each has a named new test (reviewer-gate:73, task-type-lint:29 and :55, capability-registry:55).
- Consumer audit for `expiresAt`/`freshness`/`stale`: repo-wide grep shows the field's `expiresAt` is read only by `freshness()` inside `resolveField` (`src/capability-registry.mjs:48-51,117-118`); `describeWorker`, `catalogChecks`, `adviseWorkers` (`src/capability-registry.mjs:555`) and `jevEvidence` read `freshness`/`stale`, not the raw expiry. No test, `public/` asset or doc asserts a field `expiresAt` value.
- Review-gate audit for the reset scenario: plan-level task id is `review:<taskId>` (`src/plan.mjs:977`) while assessment review jobs use attempt-scoped ids `review-<hash>-<agent>` (`src/review-gate.mjs:31`); `src/assessment.mjs:748-753` re-checks `reviewOf` (assessmentId, run, branch, implementer) at claim time and `:1239` re-checks parent state before `decide('accept')`.
- Karpathy rule 10: changes are surgical (no adjacent refactor, no new dependency), each edit traces to a brief item, and success criteria are executable tests. Read-only review: no implementation file written, no server on 7317/7417, no external network.

## Findings

### N1 — resolveField now takes the latest fresh expiry, widening the field's fresh window (note)

`src/capability-registry.mjs:116-118` replaces the base rule `expiresAt = earliest of all origins` with `expiresAt = latest expiry among non-stale origins` (falling back to earliest when none qualify). This is required for the brief's "stale only when no fresh independent origin supports the chosen value", but it also changes fields with no stale origin at all. Concrete: `context_length_tokens = 128000` from AA fetched 25 h ago (default 24 h TTL → `expiresAt = NOW−1h`, `stale` flag unset) and from OpenRouter fetched 1 h ago (`expiresAt = NOW+23h`), evaluated at NOW. Base marks the field stale at the earlier expiry; head marks it fresh until the later expiry, so the shorter-lived origin's expiry no longer bounds the field. Acceptable: the only reader of `expiresAt` is `freshness()` in the same function, and a still-fresh origin genuinely supports the value. `adviseWorkers` halving at `src/capability-registry.mjs:555` is not affected in practice because every AA-derived metric is collapsed to one origin by `originOf` and `modelgrep_coding_composite` is ranking-only, so no benchmark field currently has two independent origins.

### N2 — review-task reset is conditional on the current policy and does not cancel in-flight work (note)

`src/plan.mjs:976-992` resets the plan-level `review:T1` only when `requiresReview(task, reviewerPolicy)` is true and the row's `origin` is `reviewer-gate`. Concrete: attempt 1 of routine T1 ran under `mandatory` and left `review:T1` accepted; before the retry the reviewer role policy changes to `advisory`, so `requiresReview` is false on re-dispatch and the accepted attempt-1 review row is left in place. Acceptance is still correct (review is no longer required), but the plan retains a review artifact that looks like it covers an unreviewed attempt. Separately, the reset clears the plan row's `dispatch`/`result`/`reviewer` without stopping a running review: the actual review jobs are attempt-scoped (`src/review-gate.mjs:31`) and their verdicts are matched to the exact implementation attempt (`src/assessment.mjs:748-753`, `:1239`), so a still-running attempt-1 review cannot satisfy attempt 2. Note only; the brief explicitly asks for this reset and defers assessment-layer changes to a later task.

### N3 — review-type mismatch suppression is broader than the reported `*.md` case (note)

`src/task-type-lint.mjs:50` skips the mismatch check for any task whose declared types include `review`, not only review tasks whose files imply `docs`. Concrete: a task typed `review` touching only `public/app.js` (implied type `ui`) previously produced `task-type-mismatch` advisory and now produces none. This is exactly what the brief asks ("a task whose declared types include review gets no task-type-mismatch"), the finding is advisory only, and the blocking unknown-type check still runs before the `continue`, so dispatch is unaffected.

### N4 — two lead-note edge cases are reasoned about but not directly asserted (note)

`test/capability-registry.test.mjs:55-72` pairs a stale-flagged or clock-expired observation with a fresh one; it does not assert `expiresAt` itself or the all-fresh, unequal-expiry case from lead note 1. `test/reviewer-gate.test.mjs:73-94` resets an already `accepted` review task; it does not cover a `review:T1` that is still `dispatched`/`running` when T1 is re-dispatched (lead note 2). All four brief-mandated tests pass, and both edge cases are analysed in N1/N2, but the specific behaviours are untested.

## Unverified

- No live AA/modelgrep/OpenRouter or JEV responses (no external network per constraint); freshness conclusions come from unit fixtures and code reading.
- No live service/scheduler started (no servers on 7317/7417), so the assessment review-gate path with a reset plan review task was not exercised end-to-end; the conclusion in N2 is from source inspection.
- `npm test` was run on head 6a3df21 only; the base was not re-run.
- No second reviewer verdict for this branch was present at review time.
- Dashboard rendering of findings (the prior duplicate-id collision fixed here) was not observed in a browser.
