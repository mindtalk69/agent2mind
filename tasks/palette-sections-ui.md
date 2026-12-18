# Task: command palette, part a (T5a): section launcher with icons and status

Type: ui

Plan: `command-deck-shell` (open-agent2mind `docs/superpowers/plans/2026-12-14-command-deck-shell.md`), amendment r1.3,
task T5a. T5 is split: **T5a** (this) is the palette shell, section and sub-section entries, icons, status and recents;
**T5b** adds project, agent and action entries later. T1 (tokens), T3 (title bar) and T4a (tab rail, Ctrl/Cmd+1..7) are merged.

## Goal
`Ctrl+K` (`Cmd+K` on macOS) opens a palette over the dashboard. It lists the seven sections and the sub-sections inside them.
Each entry has an icon, and the three sections that already know what needs the operator show a status dot and a count.
Typing filters the list; Enter or a click jumps there. The look matches the command deck: dark glass, the dashboard's glow
dots, spring motion from the tokens. It works in a normal browser and inside the Tauri shell. It only navigates; it never
changes data.

## Decisions (operator, 2026-12-18)
- Built in the dashboard, not in the Rust shell (plan decision 1). The shell gets nothing new.
- Status comes from facts the page already holds. There is **no new server endpoint**: the only reason for one was a Rust
  menu reading it. If the shell's tray (T8) later needs section status, that task adds the endpoint.
- Only sections with an existing signal get a status. No rule is invented for the others: they show no dot.
- Well-designed icons: one consistent set, below.

## Context (what already exists; do not rebuild it)
- `public/app.js`: `let S` (line 1, loaded from `/api/state` at ~566); `const TABS` (~11273); `hashTarget()`; `showTab(name,
  push, mode)`; `paintTabBadge(name, count, label)` (~11400); `paintProjectsTabBadge()` (~11419) counts projects with
  pending changes; `renderNeedsOperator()` (~12013) computes `model.decisions` and paints the dashboard badge;
  `dashAttentionIds()` (~11945) lists agents with drift or low/exhausted token headroom.
- `public/index.html`: tab panels `#tab-<name>`; section ids that exist today: `#needs-op`, `#dash-agents`, `#kpis`
  (Fleet), `#arch-root`. Script tags at lines 681-682 (`titlebar.js`, `tab-shortcuts.js`).
- `public/tab-shortcuts.js` + `test/tab-shortcuts.test.mjs`: the pattern to copy. A classic-script IIFE that sets
  `root.A2M_TABKEYS` and `module.exports`, tested by importing the file and reading the global. Copy its modifier rules
  (`metaKey` on macOS, `ctrlKey` elsewhere; ignore `shiftKey`, `altKey`, `isComposing`, `defaultPrevented`).
- `public/style.css:152-157`: `.dot.ok|.off|.drift|.attention|.error` (colours and glow). `public/tokens.css`:
  `--dur-fast/base/slow`, `--ease-out`, `--ease-spring`, `--mono`, the colour tokens.
- No browser is available to you. Say in your report that the rendered palette is unchecked.

## Scope
- In scope (Files:)
  - `public/palette.js` (new)
  - `public/palette.css` (new)
  - `public/section-icons.js` (new)
  - `public/app.js` (wiring only)
  - `public/index.html` (two script tags, one stylesheet link, the `id`s listed below)
  - `test/palette.test.mjs` (new)
  - `tasks/palette-sections-ui.md`
- Out of scope - do NOT touch: `src/**` (no endpoint), `public/tokens.css`, `public/titlebar.*`, `public/tab-shortcuts.js`,
  `public/style.css`, the tab rail markup, any other test, `data/`, anything under open-agent2mind.

### 1. `public/section-icons.js`
IIFE exporting `A2M_ICONS` (also `module.exports`): `{ svg(name) -> string }` plus `names`. One icon per entry id below.
Every icon: `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`, `stroke-width="1.75"`, round caps and joins,
drawn on the 24px grid with a 2px safe margin, no text, no colour, `aria-hidden="true"`. Same visual weight across the set:
outline style, at most four shapes each. `svg('unknown')` returns a neutral dot icon, never throws.

### 2. `public/palette.js`
IIFE exporting `A2M_PALETTE` (also `module.exports`). Pure parts (tested):
- `ENTRIES`: an ordered array of `{ id, label, tab, target, keywords }`. `target` is an element id or `''` for the tab itself:

  | id | label | tab | target |
  |---|---|---|---|
  | dashboard | Dashboard | dashboard | `''` |
  | needs-op | Needs operator | dashboard | `needs-op` |
  | fleet-map | Fleet map | dashboard | `dash-map` |
  | live-activity | Live activity | dashboard | `dash-live` |
  | agents | Agents | dashboard | `dash-agents` |
  | why-breaks | Why it breaks | dashboard | `dash-why` |
  | spend | Spend over time | dashboard | `dash-spend` |
  | fleet | Fleet | fleet | `''` |
  | providers | Providers | providers | `''` |
  | projects | Projects | projects | `''` |
  | apply | Apply | projects | `projects-apply` |
  | tooling | Tooling | tooling | `''` |
  | architecture | Architecture | architecture | `''` |
  | settings | Settings | settings | `''` |
  | roles | AI Models & Agent Roles | settings | `settings-roles` |

  Add each missing `id` (`dash-map`, `dash-live`, `dash-why`, `dash-spend`, `projects-apply`, `settings-roles`) to the
  existing panel element in `public/index.html` that holds that heading. Change nothing else in that markup.
- `openKey(event, platform)` -> boolean: `k`/`K` with the platform modifier, same rules as `tab-shortcuts.js`.
- `filter(entries, query)` -> entries: case-insensitive match on label and keywords; an empty query keeps the order with
  recents first; otherwise prefix matches before substring matches, stable.
- `statusFor(id, facts)` -> `{ level: 'attention' | '', count: number }`. `facts = { decisions, pendingProjects,
  attentionAgents }` (numbers; missing means unknown). Rules, and no others: `dashboard` and `needs-op` <- `decisions`;
  `projects` <- `pendingProjects`; `fleet` <- `attentionAgents`. A count above 0 is `attention`; 0 or unknown is `''`.
- `pushRecent(list, id, max = 5)` -> new list, most recent first, no duplicates. Stored in `localStorage` key
  `a2m-palette-recent`; read and write inside try/catch.

DOM part: `mount({ facts: () => facts, go: (entry) => void, platform })` builds one `div.palette` dialog on first open
(`role="dialog"`, `aria-modal="true"`, `aria-label="Go to"`), with an input (`role="combobox"`, `aria-controls`,
`aria-activedescendant`) and a `role="listbox"` of `role="option"` rows: icon, label, the tab name in muted text, then a
status dot (`span.dot.attention`) with the count in `--mono` when the level is set. Arrow keys move, Enter or click picks,
Escape or a click outside closes, focus returns to where it was. Picking records a recent and calls `go(entry)`.

### 3. `public/palette.css`
Uses tokens only, no new hex values except transparency on existing tokens. A centred panel near the top, glass background
(`backdrop-filter` behind `@supports`, with a solid fallback), 1px border, a soft glow on the selected row, opening with
`--dur-base` and `--ease-spring`. Under `prefers-reduced-motion: reduce` there is no transition. Selected-row contrast is at
least 4.5:1 in both themes.

### 4. `public/app.js` wiring
- One `keydown` listener next to the T4a shortcut listener: if `A2M_PALETTE.openKey(e, platform)`, `preventDefault()` and open.
  `platform` is `window.__OA2M__ && window.__OA2M__.platform`, or from `navigator.platform` in a browser (Mac -> `macos`).
- `facts()` returns `{ decisions, pendingProjects, attentionAgents }` from the same numbers the badges use: keep the last
  values `renderNeedsOperator()` and `paintProjectsTabBadge()` computed (one variable each, set where they already call
  `paintTabBadge`), and `dashAttentionIds().length`. Do not compute them a second way.
- `go(entry)`: `const t = hashTarget('#' + entry.tab); showTab(t.tab, true, t.mode);` then, if `entry.target`, scroll that
  element into view (`block: 'start'`, smooth unless reduced motion) and move focus to its heading.
- Guard every use for `A2M_PALETTE` or `A2M_ICONS` being absent.

## Acceptance
- `test/palette.test.mjs` covers: `openKey` per platform and the ignored modifiers; `filter` ordering (recents, prefix,
  substring, stability); every `statusFor` rule including unknown facts; `pushRecent` dedupe and cap; every `ENTRIES` id has
  an icon and every icon string is one `<svg>` with the attributes in section 1; every non-empty `target` exists as an `id`
  in `public/index.html`.
- `npm test` passes in full; `node --check` passes on the three new files and `public/app.js`.
- No new dependency, no change under `src/`, no fetch added.
- The report states that nothing was seen in a browser or in the Windows shell.

## How to verify
```bash
node --check public/palette.js && node --check public/section-icons.js && node --check public/app.js
node --test test/palette.test.mjs test/tab-shortcuts.test.mjs test/titlebar.test.mjs
npm test
git diff --stat main...HEAD -- src data public/tokens.css public/style.css public/titlebar.js public/tab-shortcuts.js | tail -1
```
The last command must print nothing.

## Implementation notes (T5a, done 2026-12-18)
- Added `public/section-icons.js` (`A2M_ICONS`: 15 outline icons + neutral dot),
  `public/palette.js` (`A2M_PALETTE`: `ENTRIES`, `openKey`, `filter`, `statusFor`,
  `pushRecent`/`readRecents`, `mount`), `public/palette.css` (tokens only, glass
  behind `@supports`, `--dur-base`/`--ease-spring` opening, reduced-motion off),
  `test/palette.test.mjs` (18 tests).
- `public/index.html`: one `palette.css` link, `section-icons.js` + `palette.js`
  scripts before `app.js`, and the six missing ids (`dash-map`, `dash-live`,
  `dash-why`, `dash-spend`, `projects-apply`, `settings-roles`).
- `public/app.js` wiring only: `A2M_PALETTE.openKey` listener next to the T4a
  listener, `paletteFacts()` from the badge counts (`A2M_LAST_DECISIONS`,
  `A2M_LAST_PENDING_PROJECTS`, `dashAttentionIds().length`), `paletteGo()`.
  No endpoint, no fetch, no dependency.
- Verification: `node --check` clean on all touched JS; targeted test files pass;
  `npm test` passes in full; out-of-scope diff is empty. Nothing was seen in a
  browser or in the Windows shell: the rendered palette is unchecked.
