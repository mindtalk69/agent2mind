# Review: P2 — Independent review — providers-panel-polish P1

Type: review
Plan: providers-panel-polish / revision 1; task P2.
Base: `403c2df`.
Head: `f5d2ce6` (`agent/muse/providers-panel-polish-p1`).
Implementer: muse (not the reviewer).
Reviewer: codebuddy (independent of the implementer), local execution host.

## Scope
In scope, and the only files in the committed diff (`git show --stat f5d2ce6`):
- `public/app.js` (+89 / -8)
- `public/style.css` (+50 / -4)
- `test/providers-panel-polish.test.mjs` (new, 162 lines)

No other file changed. No implementation file was edited by this review.

## Verification performed (actual output)

The review worktree is on the base commit, so the head tree was exported read-only with
`git archive f5d2ce6 | tar -x -C /tmp/p1-review` and every command below was run there.
`git diff --check 403c2df f5d2ce6` → clean (no output).

1. New file:
   `node --test test/providers-panel-polish.test.mjs`
   → `# tests 6 / # pass 6 / # fail 0 / # cancelled 0` (all six named tests `ok`).
   This reproduces the recorded "new file 6/6".

2. Provider-focused regression suites:
   `node --test test/provider*.test.mjs test/providers*.test.mjs`
   → `# tests 89 / # pass 89 / # fail 0 / # cancelled 0`.

3. Full suite:
   `npm test`
   → `# tests 975 / # pass 974 / # fail 0 / # cancelled 1`; `npm` exit status 1 solely because
   of that cancellation. The cancelled test is:
   `not ok 141 - provider setup and apply share authorization and reject unconfirmed writes`,
   `location: test/architecture-view.test.mjs:432:1`, `failureType: testTimeoutFailure`,
   `duration_ms: 60002`. This is the known pre-existing `architecture-view:432` 60 s timeout
   documented in `docs/HANDOFF.md:1626` and prior review briefs; it reproduces at base and is
   unrelated to this diff. A standalone `node --test test/architecture-view.test.mjs` run was
   killed by the harness at that same 60 s test, consistent with the same cause.

4. The claim's "both files 56 pass / 0 fail / 1 cancelled (known 432)" is consistent with a
   scoped run of `test/architecture-view.test.mjs` (51 tests, one being the known timeout) plus
   `test/providers-panel-polish.test.mjs` (6 tests) = 57 tests → 56 pass + 1 cancelled. That
   specific two-file invocation could not complete in the foreground because of the same 60 s
   timeout; the full-suite run above covers both files and gives the authoritative counts.

## Checklist results

- **Tooltip copy vs real handlers — accurate.** `TIPS` (`public/app.js:10812-10820`) match the
  wired handlers: Validate → `/api/providers/{id}/test` (`app.js:10075-10086`, reachability +
  credential check); Fetch models → `/api/providers/{id}/discover` (`app.js:10108-10126`,
  refreshes the model list); Assign → `openProviderBindModal(id)` (`app.js:11043-11047`);
  Configure / Key → `openProvidersModal()` + `restoreProviderForm()` (`app.js:10947-10966`,
  endpoint and key fields); Details → `showProviderDetail()` (`app.js:10923-10931`, Models list
  plus Test/Discover/Plan/Verify); Support → the kind's docs URL. None of the six tooltips
  claims a save or an apply.
- **Support URLs — verified, registry-only.** `supportUrl()` (`app.js:10802-10807`) resolves
  `docs`, then `portalUrl`, from `setup.kinds`; the server builds `kinds` from the full registry
  (`src/provider-registry.mjs:543`: `{ id, ...PROVIDER_KINDS[id] }`), so both fields reach the
  browser. `PROVIDER_KINDS.openrouter.docs === 'https://openrouter.ai/docs'` confirmed in
  `src/provider-kinds.mjs`. All first-party kinds carry official vendor URLs; `custom-openai`
  has both fields empty and correctly renders the focusable note (`app.js:10826`), not a dead
  link. New-tab semantics are complete: `target="_blank"` + `rel="noopener noreferrer"` +
  `aria-label="… (opens in a new tab)"` + an `aria-hidden` `↗` marker (`app.js:10825`).
- **No credentials in tooltips / aria / titles / URLs.** All tooltip and aria strings are static
  and credential-free; the only added `title` is `esc(p.endpoint || 'Default endpoint')`
  (`app.js:10836`), and `href`/`aria-label`/`data-provider-card` values are `esc()`-ed. The
  masked key and fingerprint are not rendered anywhere in either view; tests assert `/SECRET/`
  never appears.
- **Routes and confirm flows preserved.** All original hooks remain byte-for-byte:
  `data-provider-test`, `data-provider-models`, `data-assign-provider`, `data-edit-provider`,
  `data-catalog-detail`, plus `data-provider-card` and `data-provider-view`. `actions()` has only
  two callers, both updated to the new `(p, label, models)` signature (`app.js:10838, 10843`).
  The plan/apply `confirm('Apply the current server plan…')` (`app.js:10967`) and the "save key
  unverified" confirm (`app.js:10086`) are untouched; "Fetch models" in the catalog was already
  un-disabled before this diff (the `disabled title="Save a key first"` guard exists only in the
  separate `providerCardsHtml()` modal renderer at `app.js:971-973`, which P1 does not touch).
- **Theme tokens.** Every token used by the new CSS (`--surface-raised`, `--ink`, `--faint`,
  `--line`, `--line-strong`, `--mono`, `--shadow-soft`, `--dur-fast`, `--ease-out`, `--accent`,
  `--selection-line`) is defined in the dark, light and each named preset theme. No hex/rgb
  literals appear in the polish block. Selection uses `--accent` + `--selection-line`
  (`style.css:4410-4411`); global `:focus-visible` outline (`style.css:459`) is not overridden
  for buttons.
- **A11y.** Hover and `:focus-visible` tooltips, Escape-to-blur (`app.js:10852-10856`), the
  viewport clamp helper (`app.js:10860-10880`), decorative `aria-hidden` icons and visible
  labels, and a focusable `role="note"` for missing links are all present. See blocking finding
  B1 for a rendering defect that defeats the tooltips in the primary Cards view.
- **Letter fallback.** `public/catalog.js:4-8` keeps `.catalog-letter` beneath the product icon;
  `qwen` is not in the `icons` set, so it renders the letter only, while `openrouter` renders
  both. Verified by the test and by reading the helper.

## Findings

### B1 (blocking) — Card-view tooltips are clipped by the card's `overflow:hidden`

- `public/style.css:526`: `.card{... padding:14px; display:flex; flex-direction:column; ... overflow:hidden}`.
  `.provider-fleet-card` inherits this; none of the rules at `style.css:4270-4297` or
  `style.css:4410` overrides `overflow`.
- `public/style.css:4275`: `.provider-fleet-card .card-actions{... margin-top:auto; padding-top:4px}`
  pins the actions row to the bottom of the card's content box.
- `public/style.css:4307-4315`: `.provider-action-btn[data-tip]::after` is
  `position:absolute; top:calc(100% + 8px)` relative to the button — i.e. it opens **below** the
  button. On the bottom action row the bubble starts 8 px under a button whose bottom edge is at
  the content-box bottom, while the clip boundary is only 14 px (the card's bottom padding)
  further down. A ~25 px-tall bubble (10.5 px font, 5 px padding, 1 px border) therefore has only
  its top ~6 px inside the clip region; the text sits ~12 px past the boundary and is effectively
  invisible in the Cards view. `z-index:30` does not help — `overflow:hidden` clips descendants
  regardless of stacking order.
- This breaks a headline P1 deliverable ("six actions with one-line `data-tip` tooltips",
  "hover + focus tooltips") in the default view, and makes the JS clamp helper irrelevant there.
  The same pattern in `.tool-btn[data-tip]` (`style.css:3307-3316`) works because toolbars have
  no `overflow:hidden` ancestor; the new tooltips are the first ones placed inside a clipped
  card.
- Suggested fix: give the card a higher-specificity override,
  `.provider-fleet-card{overflow:visible}` (the endpoint's own ellipsis at `style.css:4294` and
  the selected-card `box-shadow`/`outline` at `style.css:4410` are independent and keep working).
  Optionally mark the hovered/focused card with `z-index:1` via
  `:has([data-tip]:hover, [data-tip]:focus-visible)` so the bubble is not painted over by a later
  sibling card. Alternatively place the bubble above the action row, or render it as a fixed-
  positioned tooltip outside the card. The same caveat applies to the bottom row of the List
  view inside `.catalog-scroll{overflow:auto}` (`style.css:4326`), though middle rows overlay
  fine there.
- Basis: deterministic CSS cascade/box-model deduction from the committed styles. No browser or
  headless renderer is installed on this host, so this was not confirmed with a screenshot; the
  conclusion should be treated as high-confidence static analysis, and is cheap to verify
  visually in the dashboard (hover the bottom-row action on any provider card).

### N1 (nonblocking) — tooltip text is interpolated into `data-tip` without `esc()`

`public/app.js:10821`: `data-tip="${tip}"` differs from every other attribute in this renderer,
which uses `esc()`. The current `TIPS` values are static literals, so there is no injection path
today; wrapping with `esc(tip)` would preserve the renderer's escaping invariant if tips ever
become data-derived.

### N2 (nonblocking) — tooltip text is CSS-generated only

`public/style.css:4308-4318` renders the tip via `::after { content: attr(data-tip) }`. Screen
readers do not reliably announce generated content, and there is no `aria-describedby` linking
it to the control. This is not a loss of accessible name (each button has a visible `<span>`
label; the Support link has an `aria-label`; the no-support note's visible text is itself
explanatory), so treating it as an enhancement is reasonable.

### N3 (nonblocking) — credential-leak assertion does not cover the List view

`test/providers-panel-polish.test.mjs` asserts `/SECRET/` is absent from card markup (tests 1 and
2) but not from `hosts['#providers-list'].innerHTML`; only the invented-URL check uses
`catalog + list` (test 3). The two views share `actions()`/`supportAction()`, so the risk is low;
adding `list` to the credential assertion would make the guarantee explicit.

## Unverified areas
- No browser/screenshot verification of the rendered panel (none installed on this host); B1 is
  a CSS-layout deduction as stated, and the theme-token/focus-ring checks are source-level.
- `setup.kinds` was validated by reading `src/provider-registry.mjs:543` and the test's vm
  harness, not by exercising a live `/api/setup` response.
- Keyboard interaction (Escape blur, focus tooltip clamp) was verified by source inspection and
  regex assertions in the test, not by driving a real DOM.

## Verdict
**REJECT** — one blocking finding, B1: the card-view tooltips are clipped by the inherited
`.card{overflow:hidden}` at `public/style.css:526` because the tooltip opens below a bottom-pinned
action row (`public/style.css:4275, 4307-4315`). Everything else in the diff — registry-derived
Support URLs and their new-tab/aria semantics, accurate tooltip copy, preserved routes and
confirm flows, token-only theming, and the letter fallback — is correct, and all recorded test
counts reproduce. Fix B1 (one CSS override, optionally with a `z-index` bump), re-run the scoped
suites, and re-review.
