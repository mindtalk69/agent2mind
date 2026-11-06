# Architecture command center

The Architecture tab is a functional mission-control view over the same local evidence the rest of
agent2mind uses. It is not a mock or a separate runtime: panels, states, counts and actions are derived
from `/api/state`, `/api/projects/{name}/activity`, the routing log and the capabilities snapshot.

The interface supports **Dark** (the original default), **Light**, and **System** modes. A three-icon
segmented control in the header persists the mode; System follows the operating system and updates
without re-rendering the graph. Switching themes never resets pan/zoom, the selected panel, in-flight progress or orchestration
state.

![Dark fleet command center](screenshots/architecture-fleet.jpg)

![Light fleet command center](screenshots/architecture-fleet-light.jpg)

## Visual system

The palette is a deep-navy system with a restrained cyan/violet/runtime-status split. Selection is
cyan; orchestration is violet; execution outcomes are mint, amber or coral. A state is always paired
with a word or icon, so selection never becomes confused with success or failure.

| token | value | use |
|---|---|---|
| `--bg` | `#080D19` | canvas |
| `--panel` | `#111B2D` | panel surface |
| `--raised` | `#172640` | raised / selected surface |
| `--ink` | `#E8F0FF` | primary text |
| `--dim` | `#94A6C2` | secondary text |
| `--faint` | `#7E91B0` | metadata, still above 4.5:1 on raised surfaces |
| `--cyan` | `#45D9FF` | selection, live edges, focus |
| `--violet` | `#A78BFA` | orchestrator and coordination |
| `--mint` | `#42D6A4` | completed / healthy |
| `--amber` | `#F5BE62` | waiting / attention |
| `--coral` | `#FF7185` | failed / blocked |
| `--ease-out` | `cubic-bezier(.2,.7,.2,1)` | ordinary transitions |
| `--dur-fast` | `150ms` | hover, buttons |
| `--dur-med` | `230ms` | selection, details |
| `--dur-slow` | `380ms` | pan/zoom/fit |

Surfaces use fine 1px borders, a low-amplitude inner highlight and a soft shadow. Glow is reserved for
selection, live connections and the orchestrator core. The header, project rail, map, inspector and
timeline share the same radius, border and eyebrow language.

## Theme model

Themes are built from semantic tokens, not inverted colors. Both themes use the same names and the
same meaning: `surface`, `surface-raised`, `text-primary`, `text-secondary`, `faint`, `border`,
`selection`, `orchestrator`, `success`, `warning`, `error`. Status badges add a foreground, a subtle
background and a border for each of `idle`, `running`, `queued`, `waiting`, `completed`, `failed`,
`selection` and `orchestrator`.

| semantic role | dark | light |
|---|---|---|
| app background | `#080D19` | `#F4F7FC` |
| panel surface | `#111B2D` | `#FFFFFF` |
| raised surface | `#172640` | `#EAF0F8` |
| primary text | `#E8F0FF` | `#14213A` |
| secondary text | `#94A6C2` | `#52627A` |
| panel border | `#2B3D58` | `#CAD5E5` |
| selection / active flow | `#45D9FF` | `#007A99` |
| orchestration | `#A78BFA` | `#7145C2` |
| success | `#42D6A4` | `#147D59` |
| waiting / attention | `#F5BE62` | `#926000` |
| error | `#FF7185` | `#C5354E` |

For example, the running badge uses a bright cyan label on a deep blue-tinted surface in dark mode and
a deep teal label on a pale teal surface in light mode. The contrast checks in `test/theme.test.mjs`
evaluate the actual foreground/background pairs in both themes, including composited translucent
backgrounds. The muted token in light mode is `#5B6B82` so metadata remains at least 4.5:1 on raised
surfaces.

Model identity colors remain separate from status. Provider marks keep their brand colors and are put
on a dark, neutral `--model-tile-bg` backing in both themes; a model's brand accent can never make an
idle card look failed or completed. The app logo keeps its original dark tile and is presented on a
light container in light mode instead of being recolored.

System mode follows `prefers-color-scheme` while the user is on System. An explicit Dark or Light
choice stays fixed even if the OS changes. Theme changes use a 220ms color transition, skipped for
reduced-motion users and when the Motion switch is off; graph positions, selection and the
orchestrator stage are untouched because the switch is pure CSS.

## Layout and data

- **Header** — vector mark (`public/logo.svg`), workspace/host, overall run state and the two global
  controls. The mark keeps the existing three-bar identity, now connected to three agent nodes.
- **Project rail** — **Fleet overview** plus one tab per project. Each tab shows lanes, dispatches and a
  checked/live dot. Selecting a tab is inspection-only; it does not tick the project in Projects.
- **Orchestrator** — controller model selector, objective, current stage, availability, capability
  tasks, dependencies, blockers and handoffs. Claude/JEV/Hermes remain the fixed role contract.
- **Agent panels** — one real agent or project lane per panel: provider mark, role, model, task, state,
  metrics, a latest-result preview, and Verify on failed/waiting panels.
- **Connections** — SVG dispatch edges (orchestrator → agent) and result edges (agent → review gate),
  routed in gutters and row gaps around card text. Edges are keyboard-focusable buttons.
- **Inspector** — contextual detail for the orchestrator, an agent, a task, a connection or the gate.
  On phones, selection opens the inspector as a bottom sheet with a scrim.
- **Activity** — expandable timeline with real session actions (plan/apply/deploy result) and recorded
  project dispatch or gate-day evidence.

Project maps use saved `docs/agents/fleet.json` lanes when present, otherwise the strategy preview is
labelled explicitly. Fleet view shows every registered agent. The project rail includes every project
in the scan, so "each project has a map" is visible without a hidden dropdown.

![Project map with an inspected agent](screenshots/architecture-selected.jpg)

The project map above is sim-koreksi: six saved lanes, real conditions, the controller actions
disabled until a layout exists, and the selected codex panel with its two live connections. The
inspector carries the full project activity and model context; unrelated branches are dimmed but kept
readable.

![Light project map with an inspected agent](screenshots/architecture-selected-light.jpg)

## State derivation

`public/arch-model.js` is a pure view model, unit-tested in `test/architecture-model.test.mjs`.
Precedence for an agent panel:

1. real deploy failure;
2. real deploy success (completed, with a settling check);
3. a real deploy request in flight (running, indeterminate);
4. not ready (failed) or dispatcher unsupported (waiting);
5. disabled strategy / exhausted headroom (waiting);
6. provider-reported active runs (running, indeterminate);
7. queued by a not-yet-applied controller layout;
8. idle.

No panel receives a percentage unless the data actually provides one. The deploy action records the
real response per agent; success settles, failure shows the returned error and offers Verify/retry.
Capacity/headroom/credits appear only when `capabilities` reports them. Latest result is project
activity first, then the health snapshot.

Orchestrator stage is driven by the real request lifecycle (`loading`, `applying`, `deploying`,
`deployed`, `applied`, error), never by a timer. `npm test` covers stage transitions, deploy counts,
state precedence, blockers and map-local readiness.

## Motion

- Initial map reveal staggers panels over ~500ms with 34ms offsets.
- Hover/buttons 150ms; selection/details 230ms; pan/zoom/fit 380ms.
- A real deploy request emits one pulse from the orchestrator to each planned agent; the response
  emits the reverse pulse for workers that actually started.
- Running cards use a localized dot and an indeterminate bar; completed cards get a short check/ring
  settle; failed cards use coral plus a readable error.
- The activity poll runs every 12s while visible; it stops when the tab is hidden, the page is hidden
  or the architecture root leaves the viewport. Loops pause with `data-paused`.
- `prefers-reduced-motion` disables stagger, pulsing, indeterminate shimmer and the logo halo on first
  load. The header **Motion** control toggles the same behaviors manually and persists the choice.
  Pulses become a short static highlight instead of moving dots.

## Accessibility

- Agent selection is a full-card button with a descriptive `aria-label`; panels keep their own
  Verify button above the hit layer. Task chips, project tabs, zoom controls and gate are native
  buttons.
- Connections are focusable groups with `role="button"` and Enter activation; Escape clears selection.
- Focus is visible on both the card and the selected edges. On mobile the details sheet moves focus to
  its close button and restores the prior agent on close.
- State is always color + label + icon. Text remains static during animation, and the layout avoids
  large animated blur layers. The faint token is kept above 4.5:1 on the raised surface.
- The mobile flow stacks the orchestrator, agents, gate and timeline; there is no horizontal overflow.
  Details open in a bottom sheet only when the operator selects something.

![Mobile command center, dark](screenshots/architecture-mobile.jpg)

![Mobile command center, light](screenshots/architecture-mobile-light.jpg)

![Mobile details bottom sheet, light](screenshots/architecture-mobile-details.jpg)

## Implementation

| file | role |
|---|---|
| `public/arch-model.js` | pure state derivation, task/availability/blocker/handoff helpers, route path builder |
| `public/app.js` | command-center rendering, selection, inspector, timeline, pan/zoom, real action flows |
| `public/style.css` | visual and motion tokens; map, panel, inspector, sheet and responsive rules |
| `public/logo.svg` | vector mark (three connected bars/nodes), also served as the favicon |
| `test/architecture-model.test.mjs` | state precedence, deploy counts, blockers, route geometry |
| `test/theme.test.mjs` | semantic token completeness, exact palette values, WCAG AA contrast, icon-control wiring |
| `src/scan.mjs` | adds the real hostname used by the header workspace chip |
| `src/capacity.mjs` | swallows async Codex stdin EPIPE so a background probe cannot crash the service |

No new runtime dependency was added. The diagram uses HTML panels plus one SVG layer, pan/zoom with
CSS transforms, and the Web Animations-free `requestAnimationFrame`/CSS motion system. The existing
GSAP/Anime CDN scripts remain for the Fleet tab's optional chart polish; the architecture does not
need a canvas, WebGL or a layout engine because node positions are deterministic and the project lane
sets are small. Playwright was used only from the gitignored `.preview/` area for visual verification
and is not a project dependency.

## Verification

```bash
npm test                     # 121 tests
node --check public/app.js
node --check public/arch-model.js
node --check src/capacity.mjs
```

A real-data Playwright pass checked: 9 fleet panels, 6 project lanes, 18/12 connections, keyboard
selection of cards and edges, task selection, zoom/fit/reset and drag pan, mobile stacked mode and
bottom sheet, reduced-motion computed styles, project activity hydration and the expandable timeline.
A mocked `/architect` + `/deploy` pass verified the real request lifecycle: coordinating → review →
applying → applied → dispatching (3 outgoing pulses) → dispatched 2/3 with 2 return pulses, completed
and failed card states, retry deploy, and session timeline entries.

The theme pass additionally verified: dark default even when the OS is light; the three-icon
Dark/Light/System control and localStorage persistence across reloads; System following `prefers-color-scheme` in both
directions; icon selection by click, keyboard arrows and reload; explicit Light staying light when the OS turns dark; selected codex, inspector heading,
zoom transform and orchestrator stage surviving a theme switch unchanged; light/dark computed surfaces
and accent colors; no horizontal overflow at 1440, 1024 and 390 px; and no theme tween under
`prefers-reduced-motion`. Screenshots are in `docs/screenshots/` (`*-light.jpg` for light mode).
