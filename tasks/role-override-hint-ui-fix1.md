# Task: role editor polish, fix 1: the stale chip refresh must not rebuild the control

Type: ui

Fix task on branch `agent/muse/role-override-hint-ui` (commit `30f35ae2`). Read `tasks/role-override-hint-ui.md` first. Everything in the branch stays except the two handler changes below. Base: that branch.

## What is wrong
The branch makes the stale chip follow the selection by re-rendering the control on every change, and that
breaks the keyboard flow this task exists for:

1. `public/roles.js`, the `[data-f="model"]` change handler (~line 2050): it sets
   `field.innerHTML = modelFieldHTML(provVal, modelVal) + staleChipHTML(...)`. That replaces the model
   `<select>` the operator is on. After an arrow-key choice and Tab, focus has gone, and the model filter
   text inside `data-model-field` is rebuilt empty.
2. The `[data-fb-model]` change handler (~line 2085): it calls `mutateFallback(card, () => {})`, which runs
   `renderFallbackField` and rebuilds every fallback row, so the focused fallback select is replaced and
   focus is lost the same way. It also sets `markDirty` twice.

The provider-change handler (`prov` branch) already re-renders the model field on purpose; leave it.

Files:
- public/roles.js
- test/roles-ui.test.mjs

## Scope
- In scope:
  - Give the chip a stable host: render the primary chip as `<span class="rp-stale-host" data-stale-host>` wrapping the chip (empty when there is none), and the same host inside each fallback row. `staleChipHTML` keeps returning the chip or `''`; add a helper that returns the host markup, and use it in `roleCardHTML` and `fallbackFieldHTML` and in the provider-change re-render.
  - In the two change handlers, replace only the host's `innerHTML` with the new `staleChipHTML(...)` result. Do not touch the model control, the filter, the fallback rows, `userEdited`, `invalidateApply` or `markDirty` beyond what the handlers did before this branch.
  - Restore the `[data-fb-model]` handler to its pre-branch body (set `userEdited[roleId] = true`, `markDirty()`, return) and add the host update to it.
  - Tests in `test/roles-ui.test.mjs`: after a primary model change the model control element and the filter value are the same objects as before (not replaced) while the chip toggles; after a fallback model change the row elements are not replaced while its chip toggles; the earlier chip tests still pass with the host markup.
- Out of scope - do NOT touch:
  - `src/`, `public/app.js`, CSS files, the override request payload, the table view

## Acceptance criteria
- [ ] Changing the primary model keeps the same model `<select>` and filter element in the DOM and the filter text intact; only the chip host changes
- [ ] Changing a fallback model keeps the same row elements; only that row's chip host changes
- [ ] The chip still appears when the selection equals the stale entry and disappears otherwise, for primary and fallback
- [ ] Provider change still re-renders the model field as before; override hint, placeholder, focus and `state.stale` reset are unchanged
- [ ] No new network call; every interpolated value escaped; existing tests and lint pass

## How to verify
```bash
node --test test/roles-ui.test.mjs
node --check public/roles.js
npm test
```

## Review evidence
- Actual test results: fill at handoff
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)
