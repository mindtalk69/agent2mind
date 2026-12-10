# Task: Projects tab Roles cell with one pending style (role-profiles R5 step 6b)

Type: ui

## Goal
Plan `role-profiles` rev 2, R5 step 6. Approved design `docs/design/2026-12-06-dashboard-refine.md`
§2 "Per-project picker (Projects tab) with pending Apply" and wireframe
`docs/design/img/projects-row-after.txt`. Step 6a (merged) added:

- `POST /api/projects/<name>/decision` and `POST /api/projects/<name>/reviewer`, body
  `{ profile: string | null }`, → 200 `{ ok, project, profile, applyRequired: true }`; 400 is
  `{ ok:false, error }` for an unknown profile or `{ ok:false, errors[] }` for a bad body (read both);
- Apply now writes `policy.decision` / `policy.reviewer` into `fleet.json` like `policy.orchestrator`.

The existing owner picker is `projectOwnerCell(p, strategyCfg, profiles)` in `public/app.js` (around
line 1908), rendered under the project name, with its `change` handler POSTing
`/api/projects/<name>/orchestrator`. Profiles come from `/api/roles/orchestrator-profiles`,
`/api/roles/decision-profiles`, `/api/roles/reviewer-profiles`.

Change `public/app.js` (+ CSS in `public/style.css`, thead in `renderProjects()`):

1. **Roles cell.** Replace `projectOwnerCell` with a pure
   `projectRolesCell(p, strategyCfg, profiles)` where `profiles = { orchestrator, decision,
   reviewer }`, each `{ profiles, default }` or null. It renders three compact labelled selects
   in one new **Roles** column: `O` → `policy.orchestrator`, `D` → `policy.decision`, `R` →
   `policy.reviewer`. First option of each: `default (<default name>)` with value `""`; then the
   profile names. A role whose profiles failed to load (null) renders no select for that role.
   `aria-label` per select ("Orchestrator profile for <project>", …). The project name cell no
   longer contains the picker.
2. **One pending style** (design P4). For each key, pending = strategy value ≠ saved fleet value
   (`null`/`undefined`/`""` all mean default). A pending select gets `class="pending"` (existing
   amber token) and a following `<span class="role-saved" title="Saved fleet: <value or default> —
   pending Apply">i</span>`. If any of the three is pending, the project name gets one
   `<i class="pending-dot" aria-hidden="true"></i>` and the row's title says "Roles pending Apply".
   Remove the old `owner-badge` markup. The agents column's existing "strategy · pending Apply"
   text stays as it is in this step.
3. **One change handler** for all three selects (`data-project-role="<key>"`,
   `data-project="<name>"` is already used by the checkbox, so use `data-role-project`), POSTing
   to `/api/projects/<name>/<orchestrator|decision|reviewer>` with `{ profile: value || null }`;
   on success update `S.strategy.projects[name].policy[key]` and re-render; on failure toast the
   error (`error` or `errors[0]`) and restore the previous value.
4. **Load profiles.** Extend `refreshOrchestratorProfiles` (rename allowed) to fetch the three
   profile lists in parallel into `S.roleProfiles = { orchestrator, decision, reviewer }`, keeping
   its 30 s throttle and single in-flight request; a failed list becomes `null` for that role only.
5. **Runs column.** Merge "dispatches" and "last" into one **runs** column: the count, then the
   relative last-dispatch time under it (muted), tabular numerals. Header order: all projects,
   stack, runs, agents, Roles, lanes, docs, gaps, map.
6. **Narrow screens.** At `max-width: 700px` the three selects stack vertically.

Files:
- public/app.js
- public/style.css
- test/orchestrator-profiles-ui.test.mjs
- test/projects-roles-cell.test.mjs

## Context
- Pattern: `projectOwnerCell`, its `change` handler and `refreshOrchestratorProfiles` in
  `public/app.js`. `test/orchestrator-profiles-ui.test.mjs` evaluates `projectOwnerCell` from the
  app.js source (around line 248–310): **move** those owner-cell tests to the new
  `test/projects-roles-cell.test.mjs` against `projectRolesCell`, keeping each behaviour they
  check (marks the strategy value; shows the saved fleet value; pending only when strategy and
  fleet differ; nothing when profiles fail to load; names escaped). Do not change the
  orchestrator-profiles section tests in that file.
- Every user-controlled value through the existing escaping helper. Existing tokens only.

## Classification and review
- Capabilities: ui. Complexity: moderate. Incorrect-result impact: moderate (the picker writes
  strategy; Apply stays the only writer of fleet.json).
- Review: independent reviewer through Hermes; orchestrator review before merge.
- Base: main.

## Acceptance criteria
- [ ] `test/projects-roles-cell.test.mjs`: the moved owner behaviours for O; D and R render from
      their profiles with `default (<name>)` first; each pending key gets `.pending` and the
      `role-saved` title; the name dot appears only when at least one key is pending; a null
      profile list hides only that role's select; names escaped.
- [ ] A test of the change handler (vm or extracted function): posting to the right endpoint per
      key with `null` for the default option, restoring the previous value and showing
      `error`/`errors[0]` on a 400.
- [ ] The runs column shows count and last time; the header order matches item 5.
- [ ] `npm test` green; `node --check public/app.js`; no file outside `Files:` changes.

## How to verify
```bash
node --check public/app.js
node --test test/projects-roles-cell.test.mjs test/orchestrator-profiles-ui.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No server or API change. No new dependency. Do not touch `data/*.json`. The bulk bar
  (`#project-agent-tools`) O/D/R defaults are **not** in this step.
