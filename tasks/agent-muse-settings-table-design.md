# Task: Settings table view - match the operator's design (round 2 on top of settings-redesign-fix)

Type: ui

## Goal
Operator decision 2026-11-29 (screenshot shared in session): the Settings **Table view** must look like this
(dark theme shown; light theme uses the same tokens):

```text
┌ Model assignments ───────────────────────────────────── [▦▦][☰] ┐
│ Role                    Provider / Model              Action      │
│ ─────────────────────────────────────────────────────────────── │
│ (icon) Orchestrator     Anthropic                     ⚡  ⚙≡       │
│                         claude-opus-5-5 (dimmed)                  │
│ ─────────────────────────────────────────────────────────────── │
│ (icon) Hermes           DeepSeek / deepseek-flash      ⚡  ⚙≡       │
│ (icon) JEV              JEV / jev-latest               ⚡  ⚙≡       │
│ (icon) MS Decision      Azure OpenAI / Decision-1.1    ⚡  ⚙≡       │
│ (icon) Reviewer         Native / hy3                   ⚡  ⚙≡       │
│ ⓘ <footer note>                                                   │
└───────────────────────────────────────────────────────────────────┘
```

Exact requirements:
1. One rounded panel titled **"Model assignments"** (bold, ~15px). The Cards/Table toggle moves to the panel's
   top-right as a compact segmented pair of **icon buttons** (grid icon = cards, list icon = table; active one
   filled), each with `aria-label` and `aria-pressed`; the text buttons "Cards"/"Table" go away.
2. Three columns only: **Role | Provider / Model | Action** (header row in normal weight, muted rule under it).
   - Role: the role's existing colored icon (ICONS[id], its role color) + role name in **bold**; no sub-label.
   - Provider / Model: two lines - provider display name (normal text) and the model id below it in dimmed,
     smaller text. Values are the LIVE edited `cfg(id)` values (B1 from the fix round still holds).
     JEV and MS Decision are separate rows (not the combined Decisions card).
   - Action: two borderless **icon buttons**: lightning = Test (`data-act="test"`), sliders = Configure
     (`data-configure`, switches to Cards view focused on that role). `aria-label="Test <Role>"` /
     `"Configure <Role>"`, `title` the same. While a test runs the lightning shows a spinner state; the result
     shows as a small colored dot next to the lightning (ok / fail / untested) with the detail in `title` - no
     separate Status column.
3. Rows separated by a thin muted line; generous row height (~48px); no zebra striping.
4. Footer line with an ⓘ icon in muted text. It reports REAL state only (never invented): if no role was tested in
   this session: "Connection status has not been verified - use ⚡ to test a role."; otherwise
   "<n> of 5 roles tested · <k> failed" .
5. Icons are inline SVG (stroke = currentColor), no new files, no CDN, no emoji. Existing color tokens; works in
   light and dark themes; narrow screens: the table scrolls horizontally inside the panel, the page does not.
6. The safety rule still holds: Test never saves or applies.

Files:
- public/roles.js
- public/index.html
- test/roles-ui.test.mjs

## Scope
- Out of scope - do NOT touch: src/, other tabs, public/style.css (roles CSS stays inline in roles.js), the Cards
  view layout (only the toggle moves).

## Acceptance criteria
- [ ] Tests: table HTML has exactly the 3 headers; each of the 5 rows has a role name, provider + model lines
      from live cfg, and two icon buttons with the aria-labels above; footer text for "none tested" and for
      "2 of 5 tested · 1 failed"; toggle buttons have aria-pressed; all strings escaped.
- [ ] Report: describe the live table on a spare port (`A2M_FLEET_AUDIT=off`, never 7317/7417) against the list
      above, or say what you could not check.
- [ ] `node --check public/roles.js`; `npm test` green.

## How to verify
```bash
node --check public/roles.js
node --test test/roles-ui.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.
Reviewers: agy + dsh.
