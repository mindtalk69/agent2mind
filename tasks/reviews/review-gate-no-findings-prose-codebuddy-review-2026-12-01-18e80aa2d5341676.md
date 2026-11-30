# Review: review-gate-no-findings-prose

- **Task:** review-gate-no-findings-prose
- **Reviewer:** codebuddy/hy3
- **Base:** `69413db869f37695a78b7d7e7ba948699a010a14`
- **Head:** `f25c0b5d3d4280c43f4f38bade2bbe68ada2da0e`
- **Verdict:** accept

## Scope reviewed

Exact diff `git diff 69413db869f37695a78b7d7e7ba948699a010a14 f25c0b5d3d4280c43f4f38bade2bbe68ada2da0e` — 4 files, 94 insertions, 7 deletions. Read in full, along with the surrounding `consistent()` state machine in `src/review-gate.mjs`, the `decide()` accept branch and review-gate hold path in `src/assessment.mjs`, both edited test files, the task spec `tasks/review-gate-no-findings-prose.md`, the real notices-overlap report/verdict fixture, and `docs/review-verdict.md`. The worktree HEAD was confirmed to equal the reviewed head, so all checks ran against the reviewed code.

## Analysis

**Review-gate consistency.** A new `declaredNoFindings` flag is set when a line matching the existing `noFindings` pattern appears inside a findings section. Once set, prose is permitted until the section ends; ID-shaped lines, bullets, ordered lists, tables, block quotes, horizontal rules, nested headings and fenced blocks are still rejected, and a parsed finding after the declaration fails closed. Every pre-existing rejection case remains rejected — I confirmed the only behavioral widening is prose following a "No findings." declaration inside a findings section. The real notices-overlap report now passes with its empty-findings verdict, and the same report on base returns `false` (removing its one summary sentence makes base return `true`), so the reported false hold is genuinely fixed. Contradictions (a declaration paired with any verdict finding or any subsequent finding-like line) still fail, and prose with no declaration still fails.

**Accept after a gate hold.** `decide({decision:'accept'})` now parses all `review:<id> accept` references. In `verifying`/`dispatched` it takes the first as before, so Hermes' auto-accept path is unchanged. For `awaiting-orchestrator` it additionally requires explicit non-Hermes authority, an array at `steps.reviewGate.jobs`, and a reference whose id is one of those gate jobs; otherwise it refuses. A JEV hold has no `reviewGate`, so it is still refused. The new test covers the Hermes, absent-authority, wrong-id, wrong-verb, no-reference and JEV-hold refusals plus the successful non-Hermes accept, and asserts no store mutation on every refusal. The gate itself populates `jobs` from the submitted review job ids and auto-accepts using the same `review:<job id>` shape, so the matcher is aligned with the producer.

## Findings

### N1 — Accepting a gate hold leaves the hold's summary and requires on the accepted job (note)

A gate hold is recorded via `block()`, which sets `summary` to "Hermes held …" with the blocking reasons and `requires: ['orchestrator-decision']`. The new accept path uses `save(job, {state:'accepted', …})` without clearing either field, so the accepted job still advertises that an orchestrator decision is outstanding and still carries the hold text. This is observable through the assessments listing in `src/server.mjs:440`. It is not a correctness blocker — `orchestrator.decision` sets `unblockedAt` in coordination and the `state` field is authoritative — but clearing `requires`/rewriting `summary` on acceptance would keep the record self-consistent. The pre-existing accept paths avoided this only because `report(job,'verifying',…)` had already reset `requires` to `[]`; the gate-hold path is the first to accept a job that still has them set.

## Checks performed

- `git diff 69413db869f37695a78b7d7e7ba948699a010a14 f25c0b5d3d4280c43f4f38bade2bbe68ada2da0e` — read in full; `git diff --stat` confirms 4 files / 94 insertions / 7 deletions.
- `git rev-parse HEAD` — worktree is exactly at the reviewed head `f25c0b5`.
- `node --check` on `src/review-gate.mjs`, `src/assessment.mjs`, `test/review-gate.test.mjs`, `test/reviewer-gate.test.mjs` — all pass.
- `node --test test/review-gate.test.mjs test/reviewer-gate.test.mjs` — 81 tests, 81 pass, 0 fail.
- `npm test` — 1570 tests, 1570 pass, 0 fail.
- Replayed base `consistent()` from `git show 69413db:src/review-gate.mjs` against the notices-overlap fixture — `false`; with the summary sentence removed — `true`.
- Probed head `consistent()` directly: clean report with prose → true; prose without a declaration → false; bullet, ordered item, table, block quote, rule, nested heading, fenced block, ID line, and declaration paired with a verdict finding → false.

## Unverified areas

- No end-to-end live run of an implementation job being held by the review gate and then accepted through the Orchestrator CLI/daemon; the accept path was exercised only at the assessor unit level with a synthetic held job.
- No live review generation; `consistent()` was exercised against the checked-in notices-overlap fixture and synthetic reports rather than newly produced review artifacts.
- Report layouts absent from the test corpus (for example a table inside a Findings section before any declaration) were only spot-checked, not exhaustively enumerated.
