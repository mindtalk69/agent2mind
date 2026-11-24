# Task: R4 — Setup button + first-run gate (themed)

Type: ui

## Goal
Add a header Setup button that opens a role-config panel; when `rolesConfigured` is false, show a first-run gate with a providers-first wizard (providers -> roles). Fully themed: no hardcoded colors, works in dark/light and all five `data-theme-preset` presets, using the existing semantic tokens in public/style.css.

Files:
- public/index.html
- public/style.css
- public/app.js
- src/server.mjs

## Acceptance criteria
- [ ] Setup button opens the panel; first-run gate shows when `rolesConfigured` is false
- [ ] wizard enforces providers before roles and blocks the gate until required roles resolve
- [ ] no hardcoded colors; dark/light and all presets render correctly
- [ ] `npm test` green

## How to verify
```bash
npm test
```

## Classification
- capabilities: ui
- impact: routine
- review depth: routine
- reviewer: pending (no lane assigned)
