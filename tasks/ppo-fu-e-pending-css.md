# Task: style the pending owner select and badge (PPO follow-up E)

Type: ui

## Goal
T7 adds `class="pending"` to `select[data-project-owner]` and `.owner-badge` when the owner differs
from the saved fleet. No CSS rule matches either, so the pending state shows only in the hover
title. Add rules to `public/style.css` that reuse the existing `.agent-source.pending` look (find
that rule and match its colour and treatment). Also give `.owner-badge` a small left margin.

Files:
- public/style.css

## Scope
- In scope: the CSS rules only. Must work in both light and dark themes; use the existing CSS
  variables.
- Out of scope - do NOT touch: JS, HTML, other CSS files.

## Classification and review
- Required capabilities, tools, permissions and environment: ui.
- Complexity and ambiguity: low.
- Incorrect-result impact: low.
- Review depth: routine.
- Base: main.

## Acceptance criteria
- [ ] The rules exist and use theme variables; `npm test` gives 0 fail.

## How to verify
```bash
grep -n "owner-badge\|data-project-owner" public/style.css
npm test
```

## Recovery
- Budget: maxAttempts 1.
