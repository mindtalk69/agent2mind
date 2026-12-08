# AI Strategy & Model Configuration

Versioned strategies for the intelligence behind each role. The orchestration
flow is unchanged (Orchestrator prepares → Hermes verifies → JEV decides →
dispatch → reviewer). What varies per strategy is the model behind each role,
the execution mode, the decision-making policy, and the validation requirements.

## Model

A strategy is a named set of immutable revisions:

`data/strategies/<name>/rev-<N>.json`:

- `name`, `revision`, `created`, `description`
- `roles`: the exact `roles.json` shape (`roles`, `orchestratorProfiles`,
  `defaultOrchestratorProfile`, decision/reviewer profiles). Reuses
  `normalizeRoles` / `roleConfig`, so runtime semantics are identical.
- `policy`:
  - `decision`: `{ primary: 'jev-decision' | 'ms-decision', highImpactHoldOnEscalate: bool }`
  - `execution`: `{ maxDirectExecutionMinutes, maxDirectExecutionCostUsd }`
    (positive numbers; the fleet delegation policy remains the ceiling)
  - `validation`: `{ reviewerPolicy, reverifyDays }`

`data/strategies/index.json`:

- `strategies`: `{ name: { latest, description, updated } }`
- `assignments`: `{ project: { strategy, revision } }` (missing entry = unbound)

Rules:

- Only revisions that pass validation are saved, with one exception: the
  migration snapshot preserves the running config verbatim and records drift
  as `provenance.warnings`. There are no draft revisions on disk; the Settings
  role cards are the working draft.
- Revisions are immutable: saving with different content creates `rev N+1`.
- Only a saved revision is assignable; a stale (superseded) revision is
  refused at assign time with a concrete error.
- An unbound project behaves exactly as today (`data/roles.json`).

## Presets

- `balanced`: current global config (created by migration). Default for new ideas.
- `high-assurance`: top-tier models, `reviewerPolicy: mandatory`, high impact
  holds on any JEV non-accept.
- `fast-cheap`: flash/lite models, advisory review for routine work.
- `research`: strong orchestrator, cheap executors.

Presets are ordinary strategies; only `balanced/rev-1` ships from migration.

## Lifecycle

Create (from global roles or cloned from a revision) → validate on save →
immutable revision → compare (stored-JSON diff, never invented) → assign per
project → monitor. Assignment is per project, one revision at a time; clearing
the assignment restores global behavior.

## Validation (save gate, fails closed)

Per role: `validateRoleAssignment` against the provider registry plus the
live scan (native-provider rule included). Profiles:
`validateOrchestratorProfiles`. Required roles must have provider + model.
Policy: `decision.primary` known, execution numbers positive, reviewerPolicy
known, `reverifyDays` a positive integer. Network connection tests stay manual
(Test all); a revision records which roles were live-tested and when.

## Resolution (scheduler)

`readRolesForProject(project)` in `src/strategy-store.mjs`: bound project →
the assigned validated revision's roles; anything missing or unbound →
`loadRoles()` (current global). The assessment layer passes the job's project
(`job.task.project`, plan dispatch uses `plan.project`); calls without a
project keep today's behavior byte for byte.

Out of scope for this slice: the assessor's MS-decision read stays global
(no project context there); an in-place revision editor (Settings edits the
global draft, snapshots become revisions); per-task-type strategy overrides.

## API

- `GET /api/strategies` — names, latest revisions, assignments
- `POST /api/strategies` — `{ name, description?, from? }` (from global or a revision)
- `GET /api/strategies/:name` — revision list
- `POST /api/strategies/:name/revisions` — `{ roles, policy, description? }`, validated, immutable
- `GET /api/strategies/:name/diff?from=&to=` — stored-JSON diff only
- `POST /api/strategies/assign` — `{ project, strategy, revision | null }`
- `GET /api/strategies/assignments`

All writes back up the index with mode 600 via `backupFile`.

## UI

A strategy bar above the role cards (new `public/strategies.js`, no `app.js`
changes): strategy/revision pickers, save-snapshot-from-global, compare view,
per-project assign picker. No invented providers or models; compare renders
the stored diff.

## Migration

`tools/migrate-roles-to-strategy.mjs` snapshots `data/roles.json` to
`balanced/rev-1` verbatim (identical semantics is the requirement). The strict
gate applies to new and edited revisions; the snapshot instead records
registry/live drift as `provenance.warnings` in the revision (native-provider
and readiness checks additionally need a live scan). No project is bound, so
behavior is unchanged until an assignment is made.
