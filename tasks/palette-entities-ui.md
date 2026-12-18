# Task: command palette, part b (T5b): project and agent entries

Type: ui

Plan: `command-deck-shell` (open-agent2mind `docs/superpowers/plans/2026-12-14-command-deck-shell.md`), amendment r1.3,
task T5b. T5a (sections, icons, status, recents) is merged: `public/palette.js`, `public/palette.css`,
`public/section-icons.js`, `test/palette.test.mjs`, wiring in `public/app.js` (`paletteFacts`, `paletteGo`, `paletteOpen`).

## Goal
The palette also lists every project and every agent. Typing a name finds it; Enter or a click jumps there: a project
opens the Projects tab and focuses its row, an agent opens the Fleet tab and scrolls to its card with the same brief
highlight the architecture view uses. The palette still **only navigates**: no entry changes data, starts a run or
applies anything. No action entries (operator decision, 2026-12-18).

## Context (what already exists; do not rebuild it)
- `public/palette.js`: module-level `ENTRIES` (static sections), `filter(entries, query, recents)`, `entryById`, `statusFor`,
  `pushRecent`/`readRecents` (key `a2m-palette-recent`), `mount({ facts, go, platform })` with `render`, `optionHtml`,
  `pick(id)`. `pick` looks the id up in the static `ENTRIES`; `render` filters `ENTRIES`. Both must see the dynamic
  entries too.
- `public/app.js`: `S.scan.projects` (each has `name`, `stack`), `S.scan.agents` (each has `id`, `lane`);
  `paletteGo(entry)` navigates by `entry.tab` and `entry.target`; `openArchProjects()` (~9938) is the pattern for focusing a
  project row (`[data-project="<name>"]`, `closest('tr').scrollIntoView`, `focus`); the `[data-open-agent]` handler (~9589)
  is the pattern for an agent card (`[data-agent="<id>"]`, `scrollIntoView`, add class `attention` for 1600ms, honouring
  `ARCH_UI.motion`).
- `public/section-icons.js`: `A2M_ICONS.svg(name)` returns a neutral dot for an unknown name.
- No browser is available to you. Say in your report that the rendered palette is unchecked.

## Scope
- In scope (Files:)
  - `public/palette.js`
  - `public/palette.css` (only if a new row style is needed)
  - `public/app.js` (wiring only: `paletteEntities()`, extend `paletteGo`)
  - `test/palette.test.mjs`
  - `tasks/palette-entities-ui.md`
- Out of scope - do NOT touch: `src/**`, `public/index.html`, `public/style.css`, `public/tokens.css`,
  `public/section-icons.js`, `public/tab-shortcuts.js`, `public/titlebar.*`, any other test, `data/`, anything under
  open-agent2mind.

## What to build
1. **Entity entries.** `mount(opts)` accepts `opts.entities()` -> `[{ kind: 'project'|'agent', id, label, detail }]`,
   called each time the palette opens (fresh data, never cached across opens). `palette.js` turns each into an entry
   `{ id: kind + ':' + id, label, tab, target: '', keywords: [kind, detail], kind, ref: id }` with `tab` `projects` for a
   project and `fleet` for an agent. A missing or throwing `opts.entities` yields no entities and the static sections still
   work. Ignore entities with an empty id or label, and cap the list at 200 (projects first).
2. **One list.** `render`, `pick` and recents use the combined list (static entries, then projects, then agents). Entity
   ids are namespaced, so they cannot clash with section ids. A recent id whose entity no longer exists is skipped, not an
   error. With an empty query show the static sections and recents as today and **no** entities except recents, so the
   default view does not grow; entities appear once the query is non-empty.
3. **Row look.** Entity rows reuse `optionHtml`; the icon is `iconSvg('project')` or `iconSvg('agent')` (neutral dot until
   an icon exists), the right-hand tab label stays. No status dot. All text is escaped; project and agent names are
   untrusted input.
4. **Navigation** (`paletteGo` in `app.js`): for `entry.kind === 'project'`, `showTab('projects', true)` then, after the
   panel paints (`setTimeout` 60ms like `openArchProjects`), focus `[data-project="<name>"]` with the name quote-stripped
   as the existing code does. For `entry.kind === 'agent'`, `showTab('fleet', true)` then the card scroll and 1600ms
   highlight as in the `[data-open-agent]` handler, honouring reduced motion. A missing row or card is a quiet no-op.
5. **Wiring.** `paletteOpen()` passes `entities: paletteEntities`, which maps `S.scan.projects` and `S.scan.agents`
   (guarding `S`, `S.scan` and each list being absent) to the shape above: project `detail` is its stack, agent `detail` is
   its lane.
6. Section entries, status dots, the focus trap, the modal watch and keyboard handling stay exactly as they are.

## Acceptance
- `test/palette.test.mjs`: all existing tests pass unchanged; new tests cover entity entry construction and namespacing,
  caps and empty/duplicate/missing-id handling, a throwing `entities` callback, filtering finds a project and an agent by
  name and by detail, the empty query shows no entities except recents, a stale recent is skipped, `pick` on an entity
  calls `go` with `kind` and `ref`, and HTML escaping of a name such as `<img src=x onerror=alert(1)>`.
- `node --check public/palette.js public/app.js`; `npm test` passes; no dependency added.
- The report says plainly that nothing was seen in a browser.

## How to verify
```bash
node --check public/palette.js && node --check public/app.js
node --test test/palette.test.mjs
npm test
git diff --stat main...HEAD -- src data public/index.html public/style.css public/tokens.css public/section-icons.js | tail -1
```
The last command must print nothing.

## Constraints
- One commit. No push, merge, rebase or branch switch. Never skip or delete a test. No new endpoint, no new dependency.
