# Independent review — copilot t8-task-type-lint (2026-11-29)

- task: t8-task-type-lint
- plan-rev: n/a (brief `tasks/agent-copilot-t8-task-type-lint.md`, committed on main)
- base: 09b418c, head: fffeafa
- scope: read-only review of `git diff 09b418c fffeafa`; only these two files written
- verdict: **accept** (no blocking findings)

## Diff under review

`git diff 09b418c fffeafa --stat` shows exactly two new files, 150 insertions, no
modifications to existing code — in scope per the brief:

- `src/task-type-lint.mjs` (69 lines, under the ~80-line budget)
- `test/task-type-lint.test.mjs` (81 lines, `node:test` + `node:assert/strict`)

Out-of-scope files untouched: `src/plan.mjs` and `src/ladder.mjs` are not in the
diff. The module is pure (no fs, single import from `src/ladder.mjs`), matching the brief.

## Brief acceptance mapping (all verified by running the code)

| Brief requirement | Result |
|---|---|
| unknown taskType / unknown capability → blocking | pass — `task('bad-type','deploy',…)` and `task('bad-capability','core',…,['infra'])` each yield one blocking `task-type-unknown` whose detail names the value and lists the known set |
| `security` accepted | pass — typed `security` + capability `security` yields `[]` |
| ui-only files typed core → advisory mismatch | pass — detail exactly `dashboard touches only ui files but is typed core` |
| same files typed ui → nothing | pass |
| mixed files → nothing | pass (`public/index.html` + `docs/guide.md` imply nothing) |
| test-only files typed `tests` → nothing | pass (declared `core` + capability `tests` covers the implied type) |
| 3 core-only tasks → one concentration finding; 2 → none | pass (`taskId: null`, detail suggests classifying by surface) |
| empty/malformed input → `[]` without throwing | pass (`undefined`, `null`, `[]`, task without files) |
| `npm test` green; `node --check` | pass — see Checks |

Ambiguous multi-rule files are handled correctly: `public/guide.md` matches two `ui`
patterns but stays within one rule (`Set` dedupes to `['ui']`), while a file matching
two different rules (e.g. `public/guide.md` if it also matched `docs`) would give that
file two implied types and correctly suppress the mismatch. Karpathy check: minimal,
surgical (two new files, no adjacent-code churn), success criteria defined by the
brief's own cases.

## Findings

### S1 (should-fix) — normalized absent `taskType` (`''`) is reported as blocking unknown type

`src/task-type-lint.mjs:14` pushes `task.taskType` whenever it is not `undefined`/`null`,
so a normalized plan task with no stated type (`taskType: ''`, which is exactly what
`normalizePlan`/`normalizeTask` in `src/plan.mjs:164` produces for a missing type)
yields a blocking `task-type-unknown` with detail `Unknown task type ""; known types: …`.
An identical but un-normalized task (`{ id, files }`, no `taskType` key) yields `[]`.
Probed directly against the reviewed head:

```text
norm-absent: [{"code":"task-type-unknown","severity":"blocking","detail":"Unknown task type \"\"; …","taskId":"t1"}]
undef-absent: []
```

This is **not blocking** for this review: the brief's input contract is "normalized plan
tasks" but it never defines missing-type behavior, and flagging a typeless task is
fail-closed in the spirit of the PRD goal (every task states a type). The `(none)`
rendering in the mismatch detail shows the author already treats empty-declared as a
state. Suggested follow-up (one line, lead's call when wiring into `validatePlan`):
skip falsy declared values (`if (task.taskType) …`) so a missing type reads as
`(none)` via the advisory mismatch path — or keep the blocking behavior deliberately
and rename the code/detail to `task-type-missing`. Either way, decide before
`validatePlan` wiring, since every untyped plan task would otherwise trip a blocking
finding with an unactionable `""` message.

### N1 (note) — tasks without a `files` array skip all checks, including unknown-type

`src/task-type-lint.mjs:30` filters to tasks with an array `files`, so
`{ id: 'x', taskType: 'nonsense' }` (no `files`) returns `[]` — probed and confirmed.
This matches the brief's acceptance criterion verbatim ("task without files → `[]`
without throwing") and the committed test asserts it, so it is compliant, not a defect.
Recorded only so the lead knows unknown-type coverage has a `files`-array precondition
when the module is wired into `validatePlan`.

## Lead notes disposition

1. `normalizePlan` `''` finding — confirmed by probe above; judged **should-fix (S1)**,
   not blocking (brief is silent on missing-type; fail-closed is defensible).
2. Files-less tasks skipped — judged **compliant note (N1)**; the brief mandates it.
3. `gate-push` scope escalation on `(new file)` entries — known false positive; the
   branch adds only the two brief-named new files, so there is no genuine scope breach.
   Gate not re-run here (read-only review, no push requested).
4. Module not wired into `validatePlan` — explicitly out of scope per the brief ("do not
   edit `src/plan.mjs`"); the lead wires it after T2 merges. Not verified (see below).

## Checks performed

- `git diff 09b418c fffeafa --stat` — 2 new files, 150 insertions, nothing else touched.
- `node --check src/task-type-lint.mjs` — OK.
- `node --test test/task-type-lint.test.mjs` — 10 pass, 0 fail.
- `npm test` — 1374 pass, 0 fail, 0 skipped.
- Direct edge probes: normalized-absent vs undefined-absent vs no-files-unknown vs
  non-array input (outputs quoted under S1/N1).
- Karpathy-guidelines pass: states assumptions (brief silent on missing-type), no scope
  widening proposed, minimal fix suggested for S1.

## Areas not verified

- Live wiring into `validatePlan` (out of scope; lead does it after T2 merges) — no
  end-to-end check that a normalized plan flows through `lintTaskTypes` as assumed.
- `gate-push` on the branch (not run; known `(new file)` false positive per lead).
- External model/capability evidence — none needed; pure lint module with no routing choice.
