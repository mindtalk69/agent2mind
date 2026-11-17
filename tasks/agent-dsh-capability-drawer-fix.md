# Task: Fix the capability-drawer findings (agy's change, reviewed by dsh and the lead)

## Goal
Make the two medium and the listed low findings from `reports/review-capability-drawer.md`
(branch agent/dsh/review-capability-drawer) pass, without changing behaviour that already works.
The acceptance test now has 9 checks; 2 fail until this is done.

## Context
- Base: branch agent/agy/capability-drawer at cc061bf (agy's change + lead's new tests).
- Files: `public/app.js` (fetchCapabilities ~line 255, the 60 s interval ~271, load() ~279,
  archAgentCard ~1892, archInspectorAgent ~2763), `public/capability-view.js`.
- Registry response: `{ ok, enabled, status, snapshot }`, `snapshot.version` changes only when
  facts change. modelMatch values are 'same' | 'differs' | 'unknown'.
- Acceptance test: `test/capability-view.test.mjs` (read tests 8 and 9 first).

## Scope — make exactly these changes
1. `fetchCapabilities(force)`: one module-level in-flight promise `CAP_INFLIGHT` shared by
   overlapping callers; the 60 s window applies to every call; `force` bypasses it only when the
   user presses the Refresh control (do not pass force from the other `load(true)` callers);
   request with `AbortSignal.timeout(8000)`; on failure set a capped backoff (60 s, doubling,
   max 15 min), reset on success or on a user Refresh; keep the last good body.
2. `load()`: do not await the registry. Start `fetchCapabilities(...)` without awaiting and let
   the existing render happen first.
3. When a fetch returns a snapshot whose `version` differs from the one last rendered, re-render
   the architecture map (cards and drawer), e.g. via the existing map render function; when the
   version is unchanged, re-render nothing (keeps drawer scroll and focus).
4. `capability-view.js`: ok class for `'same'` (not `'matches'`); `inspectorHtml(null, esc,
   { unavailable: true })` says the registry has no snapshot yet, distinct from "no profile for
   this worker". In app.js pass `unavailable: true` when a project is selected but there is no
   snapshot.
- Out of scope — do NOT touch: `src/`, `test/`, `docs/`, `data/`, `public/style.css`, any other
  file. Do not change the module's API shape or the data attributes the test checks.

## Acceptance criteria
- [ ] `node --test test/capability-view.test.mjs` passes 9/9.
- [ ] `node --test` passes in full.

## How to verify
```bash
node --test test/capability-view.test.mjs
node --test
node --check public/app.js public/capability-view.js
```

## Constraints
- No new dependencies; no unrelated refactors or reformatting.
- If something is ambiguous, choose the simplest option and say so at the end of your output.

<!-- Orchestrator only: agent=dsh branch=agent/dsh/capability-drawer-fix base=agent/agy/capability-drawer -->
