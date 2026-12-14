# T20d (scoping note, not dispatched): the four-check gate covers only `/api/roles/apply`

Source: pi's accepting review of T20b, `tasks/reviews/review-t20b-role-apply-wiring-pi-review-2026-12-14.verdict.json` (S1-S3, all pre-existing,
none a regression). T20b gates the Settings **Apply** route, the path of the 2026-11-27 incident. These other paths still change active role
configuration without a fresh live test or JEV:

| id | path | what it activates |
|---|---|---|
| S1 | `POST /api/roles/save` (`RC.saveRoles`), `POST /api/roles/restore` (`restoreRoleBackup`), named decision/reviewer profile saves | runtime roles (`reviewer`, `jev-decision`, `ms-decision`) are read from the roles store; orchestrator/hermes entries feed runtime reads and the implicit project-owner profile |
| S2 | `POST /api/projects/<name>/orchestrator` then `S.applyPlan` -> `RA.applyProjectOwner` -> `writeClaudeRole` (`src/strategy.mjs`), low-level `RA.applyRole`/`writeClaudeModel`/`writeHermesModel` | a Claude project's `.claude/settings.json`; the low-level writers have no guard of their own |
| S3 | `POST /api/strategies`, `/revisions`, `POST /api/strategies/assign` (`src/strategy-store.mjs`) | `readRolesForProject` makes the assigned revision effective for jobs; validation is structural only, historical snapshots deliberately store warnings |

## Open design question (operator decision, not a worker call)
What counts as **activation** vs a **saved draft**? Options: (a) gate every active-config write with the same four checks; (b) split draft and active
role config so saves stay free and only activation is gated; (c) gate only the writers that touch agent config files (S2) and leave the roles store
as policy. Strategy snapshots must keep their ability to store historical configuration. Until decided, T20 is "Apply route gated", not "role changes gated".

Proposed order once decided: S2 (agent config writers, highest blast radius) -> S1 (runtime roles) -> S3 (strategy assign).
Each needs its own brief with an independent review; T20c (Settings caveat card and override UI) is separate and unblocked by T20b.
