# Task: role-profiles docs (R6)

Type: docs

## Goal
Plan `role-profiles` rev 2, R6. R1–R5 are merged (2026-12-10); the docs still describe only the
orchestrator profiles. Document what shipped, from the code and the merged briefs, without inventing
behaviour:

- **Decision profiles** (R1/R2): `data/roles.json` `decisionProfiles` / `defaultDecisionProfile`,
  providers `jev | ms-decision | laya-local | laya-service`, fallback order, the seeded `default`
  (`{provider:'jev', fallback:['mai-decision']}` — read the actual seed in `src/server.mjs` and
  `src/decision-profile.mjs`), project pick `fleet.json` `policy.decision`.
- **Reviewer profiles** (R3): `reviewerProfiles` (`{mode:'lanes'}` or
  `{mode:'dedicated', agent, model}`), project pick `policy.reviewer`, how `reviewersFor` honours it.
- **Endpoints** (R5 steps 2, 6a): `GET/POST /api/roles/decision-profiles`,
  `GET/POST /api/roles/reviewer-profiles` (default seeding; delete of `default` → 400; delete of a
  default or used profile → 409 with `projects`), `POST /api/projects/<name>/{orchestrator,decision,reviewer}`
  `{profile|null}` → strategy only, `applyRequired: true`; Apply now carries `policy.decision` and
  `policy.reviewer` like `policy.orchestrator` (set, cleared on null, kept when absent).
- **Dashboard** (R5): Settings → profile sections for orchestrator, decision, reviewer (one shared
  pattern, Blocking/Advisory copy); Projects → Roles column (O/D/R selects, pending style: amber
  select, saved-value tip, name dot) and the merged runs column; Dashboard → Needs-operator panel
  (decisions / in review / failed, links to the Architecture review gate), collapsible remembered
  map, Coordination/Task events labels; shell → tablist with arrow/Home/End keys and badges, slim
  header with theme/palette/export in "More actions", Escape returns focus.
- **Exec helper** (ql-exec-stall): `src/exec-file.mjs` `execFileAsync` belongs in the module lists
  that name the src modules (`docs/HANDOFF.md`, `README.md` where a list exists) with one line:
  spawn-based execFile replacement that keeps output after a blocked event loop and bounds the wait.

Edits:
1. `CONTEXT.md`: add **Decision profile** and **Reviewer profile** next to **Orchestrator profile**,
   same style.
2. `AGENTS.md`: where rule 12 / roles describe per-project orchestrator profiles, add one short
   paragraph that a project may also name a decision profile (`policy.decision`) and a reviewer
   profile (`policy.reviewer`), resolved at runtime, defaults when absent.
3. `GUIDE.md`: extend §4.12 (or add §4.13 "Per-project decision and reviewer profiles") with the
   operator steps (create profile in Settings → pick in Projects Roles → Apply), and update §5
   "Reading the dashboard" for the Needs-operator panel, Roles column, tab keys and header menu.
4. `docs/HANDOFF.md`: current state lines for R1–R5 done, the endpoints, the exec helper in the
   module list, and the open follow-ups: gate rung tail drops failing test names (two
   not-reproducible gate failures on 2026-12-10); `src/runtimes/a2a.mjs` and `src/orca-monitor.mjs`
   still on native `execFile`; event-loop stall source unmeasured; seed `default` when missing, not
   only when the map is empty.
5. `README.md`: add the exec helper to the module list if one exists; update any test count it
   states to the current `npm test` total.

Files:
- CONTEXT.md
- AGENTS.md
- GUIDE.md
- docs/HANDOFF.md
- README.md

## Context
- Sources of truth: `src/decision-profile.mjs`, `src/reviewer-profile.mjs`, `src/server.mjs`,
  `src/strategy.mjs`, `public/roles.js`, `public/app.js`, `tasks/rp-r5-*.md`,
  `tasks/role-profiles.plan.md`, `docs/design/2026-12-06-dashboard-refine.md`.
- Match each file's existing voice and heading style. No generated blocks are edited by hand
  (the lanes tables at the end of CLAUDE.md/AGENTS.md are generated: leave them).

## Classification and review
- Capabilities: docs. Complexity: moderate. Incorrect-result impact: moderate (operators follow it).
- Review: independent reviewer through Hermes checks every claim against the code. Base: main.

## Acceptance criteria
- [ ] Every endpoint, key and default named in the docs exists in the code with that name/shape.
- [ ] CONTEXT.md has both new terms; GUIDE has the operator steps and dashboard reading notes;
      HANDOFF lists the follow-ups above.
- [ ] `npm test` green (docs tests, if any, still pass); no file outside `Files:` changes; no
      generated block edited.

## How to verify
```bash
grep -n "Decision profile\|Reviewer profile" CONTEXT.md
grep -n "decision-profiles\|reviewer-profiles\|exec-file" docs/HANDOFF.md GUIDE.md
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- Docs only. Do not touch `data/*.json` or code.
