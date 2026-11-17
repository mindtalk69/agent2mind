# Task: Review agy's capability-drawer change and write findings

## Goal
Independent review of commit 060cf41 (branch agent/agy/capability-drawer) before the lead
merges it. Write findings to one report file. Do NOT change any code.

## Context
- Change under review: `git diff 259d346 060cf41` (public/capability-view.js, public/app.js,
  public/index.html, public/style.css). The spec it implemented:
  `tasks/agent-agy-capability-drawer.md`. Acceptance test: `test/capability-view.test.mjs`.
- Data producer (read only): `src/capability-registry.mjs`.

## Scope
- In scope: read the diff and the spec; run the tests; write `reports/review-capability-drawer.md`.
- Out of scope — do NOT touch: every other file. No fixes, no refactors.

## What to check (one line per finding: file:line, problem, suggested fix, severity high/med/low)
- Unescaped data reaching innerHTML (XSS), including attributes.
- Anything that implies "verified" or merges availability/evidence/tested into one signal.
- Project isolation: a profile from another project shown for the selected project.
- Fetch behaviour: more than once per 60 s, unbounded retries, a failed fetch breaking the map.
- Hard-coded colours that break the light theme presets.
- Spec items not implemented.
If nothing is wrong in a category, write "none" for it.

## Acceptance criteria
- [ ] `reports/review-capability-drawer.md` exists with one section per category above.
- [ ] `git diff --name-only HEAD~1` lists only that report.

## How to verify
```bash
node --test test/capability-view.test.mjs
git diff --name-only 060cf41 HEAD
```

<!-- Orchestrator only: agent=dsh branch=agent/dsh/review-capability-drawer base=agent/agy/capability-drawer -->
