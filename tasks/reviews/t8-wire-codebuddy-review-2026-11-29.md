# T8 wire — independent review (codebuddy/hy3, 2026-11-29)

**Verdict: ACCEPT.** Base `3f643ae`, head `26b2808`. Reviewed `git diff 3f643ae 26b2808` — 2 files, +31/−0 (`src/plan.mjs` +5, `test/plan-task-type-lint.test.mjs` +26) — against the T8 brief `tasks/agent-copilot-t8-task-type-lint.md` (whose "orchestrator wires it into `validatePlan` after review" step this diff performs) and AGENTS.md "Current direction" rule 10 (karpathy-guidelines). No blocking findings; two nonblocking notes. No implementation file was modified by this review.

Assumption stated up front per rule 10: the brief read in this checkout is the *core* lint task (it forbids editing `src/plan.mjs` for that task); the head commit is the explicitly allowed follow-up wiring step. I therefore judge the diff on correct integration of the already-merged `lintTaskTypes`, not on re-litigating the lint module itself.

## Checks performed

| Check | Result |
| --- | --- |
| `git diff 3f643ae 26b2808` | Exactly the two files above, nothing out of scope. Import added `src/plan.mjs:30`; wiring block `src/plan.mjs:610-613`. |
| `node --check src/task-type-lint.mjs` | OK (module already present at base). |
| `node --test test/task-type-lint.test.mjs` | 13 tests, 13 pass, 0 fail, 0 skipped. |
| `node --test test/plan-task-type-lint.test.mjs` | 2 tests, 2 pass, 0 fail, 0 skipped. |
| `npm test` | **1396 tests, 1396 pass, 0 fail, 0 skipped.** |
| Blocking/advisory mapping | `src/plan.mjs:612` routes on `lint.severity === 'blocking'` and passes the same value into `finding(..., { severity: lint.severity, taskId })`. `finding()` (`src/plan.mjs:425-435`) defaults to `blocking` but is overridden correctly. Array placement and `finding.severity` agree. Concrete probe: `taskType:'deploy'` → one `blocking` `task-type-unknown`; `taskType:'core'` + `public/x.css` → one `advisory` `task-type-mismatch`, never in `blocking`. Test asserts both plus `mismatch[0].severity === 'advisory'`. |
| Import cycle | `plan.mjs → task-type-lint.mjs → ladder.mjs → health.mjs → {paths,agents}.mjs`. `ladder.mjs`/`health.mjs` do not import `plan.mjs`; no cycle. Only new import is used, no orphan. |
| Existing plan stores | All 7 `tasks/*.plan.json` parsed and run through `validatePlan`: task types present are only `core, ui, review, research, docs, api` — all in `KNOWN_TYPES` (`TYPES` ids + `security`). **Zero new `task-type-unknown`/blocking findings** in any stored plan; only pre-existing blocking counts (0, 3, 0, 0, 12, 0, 0) and advisory `task-type-mismatch` rows. `data/` holds no plan store with a `taskType`/`type` field. |
| Capability surface | Fleet lane capabilities are `core, docs, migration, research, review, ui` — all known types, so no legitimate capability is newly blocked. |
| Reviewer-gate tasks | `taskType:'review'` is in `TYPES`, so reviewer-gate tasks (`src/plan.mjs:979-985`, `origin:'reviewer-gate'`) pass the *blocking* unknown check. They can attract an advisory mismatch — see N1. |
| Prior blocking issue B1 (empty `taskType`) | Confirmed resolved by the fix merged before this base: `declaredTypes` (`src/task-type-lint.mjs:12-17`) now filters blank strings, and the new test "a capabilities-only task (normalized empty taskType) gets no task-type finding" passes end-to-end through `validatePlan`. |
| Karpathy rule 10 | Minimal (5 lines of wiring + 2 focused tests), surgical, no new dependency, no config knob, no adjacent refactor, no weakened test. Concrete scenario added for both severity directions. |
| Constraints | Read-only review: only the two report files written. No servers on 7317/7417, no external network, no implementation file touched. |

## Findings

### N1 (note) — reviewer-gate tasks get a false-positive `task-type-mismatch` advisory

`src/plan.mjs:612` surfaces every lint finding, including `task-type-mismatch`, into `validatePlan`'s advisory list. Reviewer-gate tasks are created with `taskType:'review'` and `files: task.files` (`src/plan.mjs:979-985`), and reviewed tasks' files are frequently `tasks/*.review.md`. The lint's docs rule (`src/task-type-lint.mjs:5`, `*.md` → `docs`) then implies `docs`, which is not in the reviewer task's declared `['review']`.

Concrete scenario, reproduced read-only: `validatePlan` on `gemini-provider.plan.json` yields advisory `task-type-mismatch` for `G2` (`origin: reviewer-gate`, `taskType: review`, `files: ["tasks/gemini-provider.review.md"]`) with detail `G2 touches only docs files but is typed review`. The same pattern appears on `P2` (providers-panel-polish) and `R3` (roles-provider-selection). This is advisory only: `validatePlan` sets `state = 'needs-revision'` solely from `blocking` (`src/plan.mjs:655-657`), so dispatch is not affected. It is misleading noise on a normal rule-4 workflow, not a defect in the wiring logic. Root fix belongs in the lint module (out of scope for this diff), e.g. exempt `origin:'reviewer-gate'` or review-doc paths from the implied-type rule.

### N2 (note) — two unknown declared types on one task produce duplicate finding ids

`finding()` builds its id from `severity:code:taskId` (`src/plan.mjs:427`), so repeated `task-type-unknown` findings for the same task share an id. The lint emits one finding per unknown declared value (`src/task-type-lint.mjs:40-49`), and the wiring at `src/plan.mjs:612` calls `finding()` once per lint finding.

Concrete scenario, reproduced read-only: a task `{id:'A', taskType:'deploy', capabilities:['devops']}` through `validatePlan` yields two blocking findings with identical id `blocking:task-type-unknown:A`. Both block as intended, so the gate is correct; only the duplicate id could cause key collisions if the findings are rendered as a keyed list. Low impact, no behavior change.

## Lead notes assessment

1. **Blocking/advisory mapping and `finding()` severity — correct.** Mapping, severity field and array placement all agree; tests cover both directions and the "mismatch never blocks" assertion.
2. **No import cycle — confirmed.** Dependency chain has no edge back to `plan.mjs`.
3. **Existing plan record / test plan with an unknown type — none found.** All stored-plan types and capabilities are known; no stored plan gained a blocking finding; all 1396 tests pass.
4. **Reviewer-gate tasks pass the lint — confirmed for the blocking check.** `review` is a known type, so reviewer-gate tasks are never blocked; they only emit the advisory described in N1.

## Areas not verified

- Gate-push / JEV / external-network behavior: out of scope by constraint; not run.
- No second (muse) verdict for `t8-wire` was present at review time; this is codebuddy's independent assessment only.
- Plan stores under `data/` were checked for `taskType`/`type` fields and found empty; runtime plan state held by a live service (no servers were started) was not inspected.
- Duplicate finding-id rendering in the dashboard was reasoned about from `finding()`'s id format, not observed in a browser.

## Verdict rationale

The diff does exactly the wiring step the brief anticipates: one import, one 3-line loop, and two targeted tests. Severity mapping is internally consistent, no import cycle exists, no stored plan or existing test is newly blocked, and reviewer-gate tasks clear the blocking check. `npm test` is green at 1396/1396. The two notes are advisory-only observations about finding quality, not correctness of the gate. With no blocking finding, the verdict is **accept**.
