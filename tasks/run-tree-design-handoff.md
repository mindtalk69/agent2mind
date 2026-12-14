# Handoff Spec: Run Tree card system (Architecture, "Run Tree" view)

Status: design spec for RT2 (`tasks/run-tree-rt2-view.md`). Read-only view; Hermes owns dispatch. No Figma file exists
and the operator's recording never reached the orchestrator, so this is derived from the written prompt and from the
project's existing tokens (`public/style.css` :root, dark default, light theme via the theme switch). **Use existing
tokens only; add no new colours.** Names below are the repo's own tokens.

## Overview
The operator opens Architecture → Run Tree to answer three questions: what is the fleet working on, what runs in
parallel, what needs me. One selected objective is shown as an orchestrator header card, a summary strip, and a tree of
attempt cards. Concept: "holo cards": glass panels with a glowing status rail, a mono telemetry footer, and hair-thin
blue elbow connectors whose light travels only while an attempt is running.

```figure
 summary strip  ┌ RUNNING 2 ┐ ┌ NEEDS YOU 1 ┐ ┌ FAILED 1 ┐ ┌ COST $— (0 of 5) partial ┐
                              ┌──────────────────────────────────────┐
 objective card               │ ◆ OBJECTIVE   orchestrator: claude   │
                              │ Fix the pricing page                 │
                              └───────────────────┬──────────────────┘
                       ┌──────────────────────────┴───────────┐
 task columns   ┌──────┴────────────┐                  ┌──────┴────────────┐
                │▌agy · gemini-4    │                  │▌codex · gpt-6.2   │
                │▌Build price table │                  │▌Wire checkout API │
                │▌● RUNNING  04:12  │                  │▌▲ NEEDS YOU       │
                │▌cost not recorded │                  │▌  decision open   │
                └──────┬────────────┘                  └───────────────────┘
                ┌──────┴────────────┐  retry of ┌ ✗ FAILED  ─ ─ ─ ┐
 review row     │▌pi · review  ✓    │  ◄ ─ ─ ─  │ attempt 1 kept  │
                └───────────────────┘           └─────────────────┘
```

## Layout
- Container `.rt` inside the existing Architecture panel; the switcher gets a fifth button `data-arch-view="runtree"`.
- Order top to bottom: summary strip, objective card, tree. Tree = CSS grid; parallel tasks are columns
  (`grid-auto-flow: column; grid-auto-columns: minmax(240px, 1fr)`), children stack under their parent, gap `16px` columns /
  `28px` rows (room for the elbow).
- Connectors: SVG layer behind cards (`pointer-events:none`), elbow path (vertical from parent bottom, horizontal bus,
  vertical into child top), `stroke-width:1`, `vector-effect:non-scaling-stroke`, radius 6 on the corner.
- Canvas scrolls horizontally when columns exceed the width; the summary strip and objective card stay sticky at the left.

## Design tokens used
| Token | Usage |
|---|---|
| `--surface-glass`, `--surface-glass-strong` | card body (translucent, `backdrop-filter: blur(6px)` where supported) |
| `--border`, `--line-soft` | card outline; `--line-strong` on hover |
| `--shadow-panel` | resting card; `--shadow-raise` on hover/selected |
| `--radius` (14px) | card; `--radius-sm` (9px) chips and the summary tiles; `--radius-xs` (6px) badges |
| `--status-running-*` | running rail, badge, travelling connector light |
| `--status-queued-*` | queued / waiting on a dependency |
| `--status-waiting-*` + `--glow-warning` | **Needs you** (operator decision), the only amber, pulsing, card in the tree |
| `--status-completed-*` | accepted/verified |
| `--status-failed-*` + `--glow-error` | failed attempt (card stays, dashed outline) |
| `--status-orchestrator-*` | objective header and "orchestrator deciding" |
| `--reviewer-*`, `--hermes-*`, `--jev-*` | review cards, Hermes-run steps, JEV evidence chip |
| `--selection`, `--selection-line`, `--glow-selection` | selected card ring, connector colour (thin blue) |
| `--edge-active`, `--edge-success`, `--edge-error` | connector stroke by child state; `--edge-result` for plain recorded edges |
| `--font` / `--mono` | text / telemetry (model, elapsed, cost, ids) |
| `--dur-fast/med`, `--ease-out` | all transitions |

## Components
| Component | Variant | Content | Notes |
|---|---|---|---|
| Summary tile | running / needs-you / failed / cost | big number + label | totals come from the model and **do not change when a branch is collapsed**; cost tile reads `not recorded` or `$X.XX partial (n of m)`; each tile is a button that scrolls to and focuses the first matching card |
| Objective card | selected objective | title, orchestrator name, task count, overall state | wide, `--status-orchestrator-*`; no actions |
| Attempt card | execution | agent chip, model (mono), one-line task, state badge, elapsed (mono), cost | min-height 96px; the whole card is one `button` |
| Attempt card | review | same, with a `review` tag and verdict (accepted / rejected / pending) | `--reviewer-*`; kept visually distinct from execution |
| Attempt card | retry | failed card plus a retry link chip "retry of attempt N" | failed card remains, dashed outline; new attempt linked by a labelled connector |
| Needs-you marker | on any card | amber top-right ribbon "NEEDS YOU" + one-line what is asked | only for `awaiting-human` or an open gate; text and colour together |
| Branch toggle | collapsed / expanded | chevron + `+N` child count | a real `button`, `aria-expanded`, shows count while collapsed |
| Orphan group | under the objective | label "parent not recorded" | tasks whose parent is not in the records; lineage is never guessed |

### Attempt card anatomy (top to bottom, 240-300px wide)
1. Rail: 3px left edge in the state colour, soft glow (`--glow-*`), the "futuristic" accent.
2. Row 1: agent chip (initial disc + name) left; state badge right (icon + word, never colour alone).
3. Row 2: model in `--mono`, `--faint`, 11px.
4. Row 3: one-line task, 13px, 2-line clamp.
5. Footer (mono, 11px, hairline above): `elapsed` left, `cost` right (`not recorded` in `--faint`), ids in the tooltip only.

## States and interactions
| Element | State | Behaviour |
|---|---|---|
| Card | default | `--surface-glass`, `--border`, `--shadow-panel` |
| Card | hover | border `--line-strong`, lift `translateY(-1px)`, `--dur-fast` |
| Card | focus-visible | 2px `--selection` ring, offset 2px (never removed) |
| Card | selected | `--selection-line` border + `--glow-selection`; opens the existing inspector (`archInspectorHead`, `data-inspect`); selection survives live updates |
| Card | running | rail pulses (opacity .7↔1, 2.4s); connector into it shows a travelling dash |
| Card | needs you | amber ribbon, slow glow pulse (3s), sorted into view by the summary tile |
| Card | failed | dashed `--status-failed-border`, no animation, stays when retried |
| Card | queued | `--status-queued-*`, static |
| Branch toggle | click / Enter / Space | collapse or open; summary totals unchanged; expansion kept across refresh |
| Connector | running child | `stroke-dasharray: 4 10` animated along the path, `--edge-active` |
| Connector | other | static `--edge-result` / `--edge-success` / `--edge-error` |
| Whole view | loading | 3 skeleton cards (shimmer), strip tiles show `–` |
| Whole view | empty | "No objective selected. Pick one from the list." |
| Whole view | error | inline `--status-failed-*` banner with the recorded error text |

## Responsive behaviour
| Breakpoint | Changes |
|---|---|
| ≥1100px | full grid, parallel tasks side by side, connectors as above |
| 700-1099px | columns `minmax(220px,1fr)`, strip wraps to 2×2, horizontal scroll if needed |
| <700px | single column: tree becomes an indented list, a 1px left spine replaces elbows, branch toggles stay, strip is a horizontal scroll row of tiles, cards full width; footer metrics wrap |

## Edge cases
- Long task text: 2-line clamp with full text in the inspector; long model ids truncate in the middle with a title.
- Missing cost: `not recorded` (never `$0`). Summary cost label `partial` when some attempts have cost, `not recorded` when none.
- Missing elapsed: `—`. Missing agent/model: `unassigned`.
- Many tasks (30+): columns scroll horizontally; collapsed branches by default beyond depth 3.
- Orphan task: grouped under the objective with the "parent not recorded" label.
- Long agent names / other languages: chip text truncates, never wraps the badge off the card; use logical properties for RTL.

## Motion
| Element | Trigger | Animation | Duration | Easing |
|---|---|---|---|---|
| Card | hover | lift + border | `--dur-fast` | `--ease-out` |
| Branch | toggle | height/opacity fade of children, connectors redraw | `--dur-med` | `--ease-in-out` |
| Rail / ribbon | running / needs you | opacity or glow pulse | 2.4s / 3s loop | ease-in-out |
| Connector | running | dash travel | 1.6s loop | linear |
All motion off under `@media (prefers-reduced-motion: reduce)` (rail static, dashes static, no lift), as the file already does at
`public/style.css` ~825 and ~1634.

## Accessibility
- Landmarks: the view is a `region` labelled "Run Tree"; the tree is a `tree`, cards `treeitem` with `aria-level`,
  `aria-expanded` on parents, `aria-selected` on the selected card, `aria-setsize/posinset` as recorded.
- Keyboard: Tab to the strip then the tree (roving tabindex); ↑/↓ move between visible items, ←/→ collapse/expand or move
  to parent/first child, Enter/Space selects and opens the inspector, Home/End first/last; Esc returns focus to the card.
- Text: every state has a word and an icon; contrast ≥ 4.5:1 for text and 3:1 for the rail and connectors in BOTH themes
  (the tokens above already carry light-theme values; do not hard-code hex).
- Announcements: one polite `aria-live` region for "N running, M need you" changes; do not announce every tick.
- Needs-you cards: accessible name starts with "Needs you:".
- Touch targets ≥ 40×40 for the toggle and tiles on narrow widths.

## Out of scope
Dispatching or editing from the view, new record kinds, cost estimation, drag/zoom canvas.
