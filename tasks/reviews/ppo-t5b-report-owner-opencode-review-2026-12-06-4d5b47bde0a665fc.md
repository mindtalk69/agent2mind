# Review — ppo-t5b-report-owner (opencode, 2026-12-06)

- task: ppo-t5b-report-owner — address every supervision report to the project owner
- reviewer: opencode/opencode-go/glm-5.3-flash (independent, separate session)
- base: 98e7205510d7ca9df3e9e70abb6823b6c7f89d65
- head: f537a847d07897c4d290919e38978b4731236c2b
- diff reviewed: `git diff 98e7205 f537a84` (2 files: `src/assessment.mjs`, `test/orchestrator-routing.test.mjs`)
- brief: `tasks/ppo-t5b-report-owner.md`

## Summary of the change

`emitReport` in `src/assessment.mjs` (line ~1230) previously hardcoded `to: 'claude'` for every
report and only resolved the project owner when `requires` included `orchestrator-decision`.
The head now resolves `owner = projectOwner(job)` once for every report and addresses both the
`assessment.blocked` and `supervision.report` emits to `owner.agent`, stamping
`data.ownerProfile = owner.profile` on all reports. Three tests were added to
`test/orchestrator-routing.test.mjs`: a non-hold report (`needs-clarification`) in a gpt-lead
project goes to `codex` with `ownerProfile: 'gpt-lead'` (including the blocked event), a
non-hold report in a no-profile project still goes to `claude` with `ownerProfile: 'default'`,
and the owner inbox filter shows the progress report only to the owner (`codex`), not `claude`.

## Checks performed

- Read the exact diff (`git diff 98e7205 f537a84`); confirmed only the two allowed files changed,
  no existing assertions were touched.
- Read `projectOwner` (src/assessment.mjs:1219), `resolveOwner` (src/orchestrator-owner.mjs:14),
  and `defaultCoordinators`: with no profiles configured the owner resolves to `claude` /
  `default`, so the "no change without profiles" criterion holds, including the unreadable-fleet
  and throw fallbacks (catch → `resolveOwner({}, {})` → `claude`).
- `projectOwner` is computed exactly once per `emitReport` call and reused for both the
  `assessment.blocked` and `supervision.report` emits — the brief's "compute it once" cache rule
  is satisfied; no additional per-report file reads beyond what `projectOwner` already did for holds.
- Enumerated all `emitReport` call sites (:1270 via `report`/`block`, :1696, :1702, :2161, :2452):
  the reassess/branch-cleanup sites already pass `['orchestrator-decision']`, so their addressing
  is unchanged; the needs-clarification and drop paths now correctly address the owner.
- Verified `data = { ...data, ownerProfile: owner.profile }` is safe when `data` is undefined and
  adds no unknown fields downstream: `ownerProfile` is consumed only in `src/assessment.mjs` and
  the routing tests; `notices.mjs`, `coordination.mjs` and the dashboard key off
  `type`/`status`/`to`, not `ownerProfile`.
- Checked the owner-scoped paths that were intentionally out of scope and remain unchanged:
  `markCreditFailure` and `auto-recovered` still emit `supervision.report` with `to: 'claude'`
  directly (not via `emitReport`), and `audit-schedule.mjs` builds its own `to: 'claude'` events.
  The brief scopes the change to `emitReport`, so this is consistent.
- Checked the inbox owner filter (src/coordination.mjs:813): events addressed to `codex` are
  excluded from a `claude`-owner filter, matching the third new test.
- `node --check src/assessment.mjs` and `node --check test/orchestrator-routing.test.mjs` → clean.
- `node --test test/orchestrator-routing.test.mjs test/coordination.test.mjs` → 24 pass, 0 fail.
- `npm test` → 2281 pass, 0 fail.
- Working tree clean at `f537a84`; no merge or push performed.

## Acceptance criteria

- Non-hold reports addressed to the project owner: **met** (test: gpt-lead project → `to: 'codex'`,
  blocked event included).
- No change without profiles: **met** (test: no-profile project → `to: 'claude'`,
  `ownerProfile: 'default'`; unreadable-fleet path already covered by the T5 loop test).
- `npm test` green: **met** (2281 pass).

## Findings

No blocking findings. One note recorded in the verdict file for awareness:

### N1 — owner-scoped paths outside emitReport still hardcode `to: 'claude'` (note)

`src/assessment.mjs` lines ~1254 (`markCreditFailure` provider-credit report) and ~1315
(`auto-recovered` report), plus `src/audit-schedule.mjs:184`, emit `supervision.report` events
with `to: 'claude'` directly rather than through `emitReport`. After this change, a project owned
by a non-claude profile receives its progress and hold reports in its owner's inbox, but
provider-credit and auto-recovery notifications still go only to `claude`. The brief explicitly
scopes the change to `emitReport` and lists those paths nowhere, so this is not a defect of this
diff — recorded as a note for a possible follow-up so the operator knows credit/recovery notices
do not follow the owner.

## Unverified areas

- Live behavior of the dashboard (`public/`) when a `supervision.report` is addressed to a
  non-claude owner (rendering/filtering in the browser is not covered by the test suite).
- Real multi-project production setups where several projects have different owners and share one
  coordination log — verified by unit tests and code reading only.
- The `readCoordinationInbox` filter semantics for events with no `to` field are shared by
  existing tests; not re-derived here beyond reading the code.
