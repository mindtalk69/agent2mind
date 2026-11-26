# Task: Show the model in the agent panel's character view

Type: ui
Compact task (no plan); orchestrator-authorized.
Base: current main HEAD at dispatch time (after the providers-panel-polish P1 merge; record your exact base).

## Problem
Users cannot see which model an agent runs in the character (panel) view. The model IS rendered (`public/app.js:2538` `.agent-model` from `card.model`), but `public/style.css:3741` hides it: `.agent-panel[data-view="character"] .agent-model{display:none!important}`. The Orca compact variant deliberately re-enables it (`public/compact-panel.css:46`), which confirms the data and markup already work.

## Goal
In the dashboard's character view (normal, not only the Orca compact surface), make the model visible as a compact chip/label — without competing with the character art:
- Show it where it reads naturally: next to the agent id line or as a small chip under/next to the character stage. Keep the existing `.agent-model` line behavior for the flat/card view exactly as it is.
- Long model ids ellipsize (existing pattern) and never break the panel layout; keep the full value available via `title`.
- Empty/unconfigured model: show the existing neutral text (`Model not configured` / `not selected` pattern) or omit the chip consistently with how the card view treats it — pick the existing convention, do not invent new copy.
- Theme tokens only (existing `--mono`, `--dim`, `--faint`, chip styles); both themes; no layout shift on selection; no change to the character art, poses, or motion.
- Keep the map-overview zoom hiding rule as-is (density at overview zoom is intentional); this task is the agent panel at inspection zoom.

## Files
- public/style.css (remove/replace the character-view hiding rule; add the chip styling if needed)
- public/app.js (only the `archAgentCard` render, if a chip element is needed)
- test/architecture-view.test.mjs or test/agent-model-chip.test.mjs (new): assert the character view no longer hides the model and a chip renders with the model text; keep existing panel assertions passing.
- public/compact-panel.css only if the Orca override needs alignm ent with the new markup (it should mostly just keep working).

## Constraints
- No dependencies; keep the zero-build plain JS/CSS pattern.
- Do not touch the Providers panel code paths (`providerModalHtml`, provider cards) — a separate task owns them.
- Verify both themes and narrow widths; keyboard focus unchanged.

## How to verify
```bash
PATH=/usr/bin:/bin node --test test/architecture-view.test.mjs test/agent-model-chip.test.mjs
git diff --check
PATH=/usr/bin:/bin npm test
```
Record actual counts. Known: architecture-view:432 can hit a 60s timeout under load (a per-fetch hardening is separately in review); report if it reproduces.

## Delivery
Work only in your assigned worktree. No push, merge, restart. Report changed files, test outputs, diff reference. No autonomous retry (budget 0).
Placement: this machine (local), this project's current execution host.
