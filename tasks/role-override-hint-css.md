# Task: style the override hint paragraph

Type: ui

## Goal
The "Apply with override" form now renders `<p class="role-override-hint" id="apply-override-hint-<id>">`
under the reason field (merged in `241ea674`). No CSS rule exists for `.role-override-hint`, so it shows
as a default paragraph, out of step with the label above it. Give it a small, readable secondary style
that follows the existing override block in all themes.

Files:
- public/style.css

## Classification and review
- Required capabilities, tools, permissions and environment: css; no build step
- Skills to load: none
- Complexity and ambiguity: low
- Incorrect-result impact: low (appearance only)
- Review depth: routine
- Independent reviewer: separate session, any assigned review lane except the implementer
- Base: main
- Head or immutable artifact: fill at review handoff

## Scope
- In scope: add rules next to the existing override block (`public/style.css` around line 4680, after
  `.role-override-row input:focus-visible ...`):
  - `.role-override-hint{margin:0;font-size:11px;line-height:1.4;color:var(--text-secondary)}`
  - the same light-theme and theme-preset treatment the sibling rules use (copy the
    `:is(html[data-theme="light"],html[data-theme-preset]:not([data-theme-preset="default"]))` pattern
    already applied to `.role-override`; use `var(--text-secondary)` or the light token the sibling label
    uses, do not invent a colour).
  - Keep contrast at WCAG AA against `.role-override`'s background in the default, light and a preset
    theme; state the three ratios you measured or the tokens you reused.
- Out of scope - do NOT touch: `public/roles.js`, any other CSS rule, any other file, tests.

## Acceptance criteria
- [ ] `.role-override-hint` has a rule using existing tokens only (no new colour literals)
- [ ] Light and preset themes are covered the same way as `.role-override`
- [ ] No other rule changes: `git diff` adds lines only, inside public/style.css
- [ ] The class name matches the markup in `public/roles.js` exactly

## How to verify
```bash
git diff --stat main...HEAD
grep -n "role-override-hint" public/style.css public/roles.js
npm test
```

## Review evidence
- Actual test results: fill at handoff
- Reviewers inspect the diff and report blocking findings, nonblocking suggestions, checks performed, and unverified areas (no browser render is expected). Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)
