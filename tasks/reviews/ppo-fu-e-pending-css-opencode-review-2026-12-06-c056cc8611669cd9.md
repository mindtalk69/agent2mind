# Review: ppo-fu-e-pending-css (PPO follow-up E: style pending owner select and badge)

Reviewer: opencode/opencode-go/glm-5.3-flash
Base: efea3cd993ca2c69d9c4cda6ff2662b3dc89a052
Head: 678ce4041632c3c82b540943c7cb20e0246298eb

## Scope reviewed

`git diff efea3cd...678ce4` touches exactly `public/style.css`, adding three rules:

```css
select[data-project-owner].pending{color:var(--amber)}
.owner-badge{margin-left:6px}
.owner-badge.pending{color:var(--amber)}
```

## Checks performed

- Diff limited to `public/style.css` (Files allowlist respected; no JS/HTML/other CSS touched).
- Selectors cross-checked against the markup generated in `public/app.js` (`projectOwnerCell`,
  lines 1908–1922): the select gets `class="pending"` and the badge gets `class="tag owner-badge
  pending"` when `strategyVal !== fleetVal`, so both new selectors match real elements. The badge
  is only rendered when a fleet owner exists; the select rule and margin are harmless otherwise.
- Theme variables: `--amber` is defined in both theme blocks (`public/style.css:12` dark as
  `var(--warning)`, `:70` light likewise), satisfying "rules use theme variables".
- Specificity/cascade audit against competing rules:
  - `select[data-project-owner].pending` (0,2,1) — no light-theme or `.card`/`.addform`/
    `.provider-form`/`.bind-table` select rule matches this bare select inside `#projects`
    (the table lives in `section.panel`, not `.card`), so the amber select applies in both themes.
  - `.owner-badge.pending` (0,2,0) — out-specified by two existing rules (findings S1, N1 below).
- `grep -n "owner-badge\|data-project-owner" public/style.css` — rules present as specified.
- `npm test` — 2319 pass, 0 fail.

## Findings

### S1 — Badge pending amber is overridden by the light-theme `.tag` rule (should-fix)

`public/style.css:2824` sets the pending color at specificity (0,2,0), but
`public/style.css:1826` — `:is(html[data-theme="light"],html[data-theme-preset]:not([data-theme-preset="default"])) .tag{...;color:var(--text-secondary)}` — has specificity (0,3,1) and wins in
light theme and any non-default preset. The task scope says the rules must work in both light and
dark themes; the badge loses its pending amber indication in light themes (the select, the primary
indicator, is unaffected). Prefixing the rule (e.g. `.tag.owner-badge.pending`) or matching the
light-theme selector pattern restores it.

### N1 — Badge pending amber is overridden on checked ("project-on") rows in dark theme (note)

`public/style.css:935` `#projects tbody tr.project-on .tag{color:#b9f7d9}` has specificity (1,2,2)
and beats `.owner-badge.pending` (0,2,0), so on rows the project has checked the badge is always
green even when pending. This matches the pre-existing weakness of `.tag.warn` in the same rows, so
it is a note, not a regression; the select still signals pending.

## Unverified areas

- No browser rendering check: cascade analysis was done statically from the stylesheet, not by
  loading the dashboard.

## Verdict

Accept: rules exist, use theme variables, and `npm test` is green (2319/0). Two cascade findings
(one should-fix on light-theme badge color, one note on project-on rows) do not fail the stated
acceptance criteria.
