# Task: notices popover is covered by page content (N-overlap)

Type: ui

## Goal
Operator screenshot 2026-11-30, Fleet tab: with the Operator notices popover open (`#notices-pop`, bell in the top
bar), the Fleet KPI tiles (`#kpis .kpi`, e.g. "267.23M TOKENS OBSERVED") paint on top of the popover and hide the
second notice. Cause: the header `.top` (`public/style.css` ~line 945) is a stacking context (`position:relative` +
`backdrop-filter`) with no `z-index`, so `.notices-pop{z-index:60}` (~line 4875) only ranks inside the header, and
later page content that forms its own stacking context paints over the whole header.

Files:
- public/style.css
- test/notices-view.test.mjs

## Spec
- Give the header a z-index above page content and below the full-screen layers: `.top{...; z-index:50}` in the
  ~line 945 rule. Full-screen layers stay above it: `.inspector-scrim` 55, mobile inspector 56,
  `.map-card.is-fallback-full` 58, `.modal` 60, `.remove-modal` 70. Do not change those values.
- Short comment on the rule saying why (the notices/menus in the header must stay above page content).
- No other CSS change.

## Acceptance criteria
- [ ] `public/style.css` `.top` rule (the one with `backdrop-filter`) has `z-index:50`.
- [ ] A test in `test/notices-view.test.mjs` reads `public/style.css` and asserts that the `.top` rule's z-index is
      >= 50 and lower than `.modal` and `.inspector-scrim`; it fails on the base commit.
- [ ] `npm test` green.

## How to verify
```bash
node --test test/notices-view.test.mjs && npm test
```

## Constraints
- Only the two files above. No new dependency. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
