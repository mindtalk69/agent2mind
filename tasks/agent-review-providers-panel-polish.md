# Task P2: Independent review — providers-panel-polish P1

Type: review
Plan: providers-panel-polish / revision 1; task P2.
Base: 403c2df.
Head: muse commit `f5d2ce6` (branch `agent/muse/providers-panel-polish-p1`).

## Goal
Independently review the committed diff (3 files: public/app.js, public/style.css, test/providers-panel-polish.test.mjs). You are NOT the implementer (muse). Do not edit implementation files. Produce `tasks/providers-panel-polish.review.md` with exact locations.

## What P1 claims
- Cards/List view: header with logo + display name left, labeled validation badge right (centered dot removed); endpoint below header (full URL on title); meta in fixed order models → auth → key → agents; six icon+label actions (Validate, Fetch models, Assign agents, Configure/Key, Details, Support) with one-line `data-tip` tooltips; Support resolved ONLY from the kind registry's docs/portalUrl (OpenRouter → https://openrouter.ai/docs), opens in a new tab with rel + aria; kinds without a URL show a focusable "No support link configured" note.
- Escape blurs a focused tooltip control; a clamp helper keeps tooltips in-viewport; hover + focus tooltips; icon-only controls named.
- All data-* hooks, routes and confirm flows unchanged; theme-token-only CSS; selected-card styling via --accent/--selection-line.
- New test file: 6 tests (header/status order, icon+label + exact tooltip copy, registry-derived Support URLs, letter fallbacks incl. qwen, no credential leakage, Escape/viewport wiring, token-only CSS).
- Recorded: new file 6/6; both files 56 pass/0 fail/1 cancelled (known 432); full npm test 974 pass/0 fail/1 cancelled; git diff --check clean.

## Review checklist
- Tooltip copy vs the REAL handlers in the diff: nothing claims behavior the code does not have; saves/applies described accurately.
- Support URLs: verified official destinations only (compare with src/provider-kinds.mjs docs/portalUrl); new-tab semantics (target=_blank + rel noopener) and aria indication; custom kinds without URL get the note, not a dead link.
- No credentials in tooltips/aria/titles/URLs.
- Existing actions/routes preserved byte-for-byte where they matter (data-* attributes, confirm flows, plan-before-apply).
- Theme: no hardcoded colors; both themes; focus ring visibility.
- A11y: hover AND focus tooltips, Escape behavior, accessible names on icon-only controls.
- Letter fallback still works (incl. a kind with no SVG, e.g. qwen).
- Run the scoped suites yourself and record actual output.

## Verdict
End with `ACCEPT` / `ACCEPT WITH NONBLOCKING` (list) / `REJECT` (blocking with exact locations + suggested fixes).

## Delivery
Write ONLY tasks/providers-panel-polish.review.md (in your worktree; it will be committed for you). No push, merge, dispatch, implementation edits. No autonomous retry (budget 0).
Placement: this machine (local), this project's current execution host.
