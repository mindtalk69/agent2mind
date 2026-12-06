# Task: UI/UX design pass for the web dashboard (role-profiles R4)

Type: ui

## Goal
Plan `role-profiles` revision 2 (`tasks/role-profiles.plan.md`), task R4. The operator wants the
dashboard's layout and UI/UX refined, and asked for muse to do it. This task is the **design
proposal only. Write no code.** The operator approves the proposal before R5 implements it.

The dashboard is vanilla JS:
- `public/index.html`, 665 lines; tabs: Dashboard, Fleet, Providers, Projects, Tooling,
  Architecture, Settings;
- `public/app.js`, about 12k lines;
- `public/roles.js`, the Settings role cards and the new Orchestrator profiles section;
- `public/style.css`.

The live read-only instance is <http://127.0.0.1:7417/>. You may open it and take screenshots, but
**do not click anything that saves, applies, deploys or dispatches**.

Deliver:
1. **Problem list.** For each tab, state the issues you see: hierarchy, density, consistency,
   empty and error states, keyboard and focus, contrast, and mobile width. Cite the file and the
   selector or function for each. Rank them by impact.
2. **Settings redesign.** This is the main target. Settings is gaining profiles for several roles:
   - Orchestrator profiles (shipped);
   - Decision profiles: providers JEV, Microsoft Decision, Laya local and Laya service, each with a
     fallback chain;
   - Reviewer profiles: "project lanes" or a dedicated agent and model;
   - Hermes stays a single setting.

   Propose **one profiles pattern** that every role uses: a list, add, edit, delete, default, and
   validation errors. Add a per-project picker on the Projects tab for owner, decision and
   reviewer, with the "pending Apply" state.
3. **Overall layout.** Navigation, the page shell, and how the Dashboard tab surfaces holds, runs
   and decisions that need the operator.
4. **Mockups.**
   - Before and after for Settings and the Projects row: annotated screenshots or simple HTML or
     ASCII wireframes, saved under `docs/design/img/`.
   - A short component and token list (spacing, type, colour) that reuses the existing CSS
     variables.
5. **R5 plan.** An ordered list of implementation steps, each small enough for one brief, with the
   files each step touches.

Files:
- docs/design/2026-12-06-dashboard-refine.md
- docs/design/img/

## Context
- Skills to load: frontend-design, design:design-critique, design:accessibility-review. Load the
  ones your session lists, and name in the report any that it does not list.
- Pattern to respect: the existing CSS variables in `public/style.css` (for example `--amber`,
  used for `.pending`), and the vanilla-JS, no-build constraint (no frameworks).

## Classification and review
- Required capabilities, tools, permissions and environment: ui and design; browser or screenshot
  tool if available.
- Complexity and ambiguity: moderate.
- Incorrect-result impact: low. It is a proposal.
- Review depth: operator review of the proposal.
- Base: main.

## Acceptance criteria
- [ ] The document covers 1–5, with images or wireframes for Settings and the Projects row.
- [ ] No file outside `docs/design/` changes.

## How to verify
```bash
test -s docs/design/2026-12-06-dashboard-refine.md
git diff --stat main -- . ':!docs/design'   # must print nothing
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- Design only; no code changes; no new dependencies.
