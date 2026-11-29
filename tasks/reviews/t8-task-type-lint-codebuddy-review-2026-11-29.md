# T8 task-type lint — independent review (codebuddy/hy3, 2026-11-29)

**Verdict: REJECT.** Base `09b418c`, head `fffeafa`. Reviewed `git diff 09b418c fffeafa` (2 new files, +150/-0) against `tasks/agent-copilot-t8-task-type-lint.md` and AGENTS.md "Current direction" rule 10 (karpathy-guidelines). One blocking finding (B1) and two notes. No implementation file was modified by this review.

## Checks performed

| Check | Result |
| --- | --- |
| `git diff 09b418c fffeafa` | `src/task-type-lint.mjs` (+69), `test/task-type-lint.test.mjs` (+81): 2 files, +150/-0. No out-of-scope file touched — `src/plan.mjs`, `src/ladder.mjs` and every other file are unchanged. |
| `node --check src/task-type-lint.mjs` | OK |
| `node --test test/task-type-lint.test.mjs` | **10 tests, 10 pass, 0 fail, 0 skipped** |
| `npm test` | **1374 tests, 1374 pass, 0 fail, 0 skipped** |
| Input contract read | `src/plan.mjs:160,164-167` (`normalizePlan`/`normalizeTask`), `src/plan.mjs:556,589,592` (`validatePlan`), `src/ladder.mjs:21-32` (`TYPES`). Confirmed normalized tasks always carry `files: []`, `capabilities: []` and `taskType` as a **string defaulting to `''`**. `KNOWN_TYPES` (line 10) = `TYPES` ids + `security`, as the brief requires. |
| Concrete normalized-input probe (node, read-only) | Capabilities-only task → `{id:'lint-by-cap', taskType:'', capabilities:['tests'], files:['test/foo.test.mjs']}`; `lintTaskTypes` returned one **blocking** `task-type-unknown` for `""` — B1 reproduced. |
| Concrete probes on other paths with normalized tasks | 3 core tasks → exactly one concentration finding with `taskId: null`; ui-only files typed `core` → one advisory mismatch; ui-only files typed `ui` → `[]`; mixed files → `[]`. These match the brief. |
| Malformed-input probe | `lintTaskTypes([{id:'no-files', taskType:'deploy'}])` → `[]` — N2 reproduced. |
| Brief acceptance criteria | All 10 listed cases have named tests except the empty-string `taskType` case. Module is 69 lines (under ~80), pure, no fs, sole import is `TYPES` from `ladder.mjs`, `FILE_RULES` exported. |
| Karpathy rule 10 | Minimal, surgical: two new files only, no new dependency, no config knob, no abstraction for single-use code, no adjacent refactor. No test was weakened to make the suite green. |
| Constraints | No servers started (7317/7417 untouched), no external network, no implementation file written; only the two report files were created. |

## Findings

### B1 (blocking) — empty `taskType` from `normalizePlan` is reported as an unknown type

`src/task-type-lint.mjs:14` skips a stated task type only when it is `undefined` or `null`, but the brief defines the input as **normalized plan tasks**, and `normalizePlan` sets `taskType: text(t.taskType || t.type, 80)` at `src/plan.mjs:164` — always a string, `''` when absent. The guard therefore pushes `''` into `declared` at line 14, and lines 35-43 emit `task-type-unknown` (blocking) for it.

Concrete scenario, reproduced with node: `normalizePlan({ tasks: [{ id: 'lint-by-cap', capabilities: ['tests'], files: ['test/foo.test.mjs'] }] }).tasks` → `{ taskType: '', capabilities: ['tests'], files: [...] }`; `lintTaskTypes(...)` → one blocking finding, detail `Unknown task type ""; known types: core, ui, ...`. A capabilities-only task is exactly the pattern AGENTS.md rule 2 recommends ("classify each task by capability"), and the brief says a task states `taskType` **and/or** `capabilities`. Once the lead wires this into `validatePlan` (which normalizes at `src/plan.mjs:556`), every task that omits `taskType` — the common case — would be blocked by a false positive, jamming dispatch under rule 4. The module's own guard shows it intended to ignore an absent task type; it just uses the wrong sentinel. Surrounding code treats `''` as "not stated" by truthiness (`src/plan.mjs:592`), so this module is also inconsistent with the codebase. Minimal fix (not applied, out of scope): treat a blank `taskType` as absent in `declaredTypes`, e.g. `if (task.taskType) values.push(task.taskType);`.

### N2 (note) — file-less tasks are skipped, so their unknown types are not reported

`src/task-type-lint.mjs:30` filters out any task lacking a `files` array before any check runs. Concrete scenario: `lintTaskTypes([{ id: 'no-files', taskType: 'deploy' }])` → `[]`, so the genuinely unknown `deploy` goes unreported. This matches the brief's own acceptance criterion ("empty/malformed input … task without files → `[]` without throwing"), and normalized tasks always have a `files` array (`src/plan.mjs:160`) with empty allowlists already blocked at `src/plan.mjs:589`. Not blocking; recorded as a coverage note.

### N3 (note) — not wired into `validatePlan`; end-to-end behavior unexercised

No reference to `lintTaskTypes` exists outside `src/task-type-lint.mjs` and its test. This is expected: the brief says the orchestrator wires it into `validatePlan` after review and forbids editing `src/plan.mjs`, matching lead note 4. Consequently finding conversion / blocking-gate behavior inside `validatePlan` could not be checked. Not blocking.

## Lead notes assessment

1. **Confirmed — blocking (B1).** The brief's input contract is normalized plan tasks, and `normalizePlan` produces `taskType: ''`; the module flags that as an unknown type. It is a real false positive on the recommended capability-only pattern, not a theoretical edge case.
2. **Confirmed behavior — note (N2), not blocking.** The brief explicitly asks file-less tasks to yield `[]`, and normalized tasks always have a `files` array.
3. **Not applicable to this diff.** No gate-push code is present in `09b418c..fffeafa`; the known `(new file)` scope-escalation false positive was not re-tested and does not affect this verdict.
4. **Confirmed — note (N3), not blocking.** Wiring is the lead's follow-up after T2; its absence is mandated by the brief and is not a defect of this diff.

## Areas not verified

- Behavior inside `validatePlan` once wired (conversion of lint findings into plan findings, actual blocking of dispatch) — the module is intentionally not wired yet.
- No muse review verdict exists for this task in `tasks/reviews/` at review time; this is codebuddy's independent verdict only.
- Real-world plans with deliberately blank `taskType` were not enumerated across `data/`; blast radius is inferred from `normalizePlan`'s contract and `validatePlan`'s existing truthiness semantics.
- Gate-push `(new file)` scope escalation (lead note 3) was not re-run: it is outside this diff.

## Verdict rationale

The diff is small, pure, well-tested (10/10 targeted, 1374/1374 full suite) and implements the concentration, mismatch, unknown-capability and malformed-input rules as briefed. But it fails on its own stated input contract: a normalized capabilities-only task carries `taskType: ''` and receives a blocking `task-type-unknown` for the empty string. That would reject the exact capability-first tasks rule 2 promotes as soon as the lead wires the lint into `validatePlan`. A blocking false positive on the primary input is a blocking defect, so the result is rejected pending the `declaredTypes` fix and a regression test for blank `taskType`.
