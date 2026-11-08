# Architecture command center

The Architecture tab is a functional mission-control view over the same local evidence the rest of
agent2mind uses. It is not a mock or a separate runtime: panels, states, counts and actions are derived
from `/api/state`, `/api/projects/{name}/activity`, the routing log and the capabilities snapshot.

The two modes are addressable: `#architecture` opens the real **Live** view, and
`#architecture/simulator` (or the short `#simulator`) opens the scripted **Simulator**. Switching modes
replaces the hash rather than pushing history, so Back never steps through demonstration states.

The tab keeps the name **Architecture** because it shows the fleet's real orchestration topology;
**Simulator** is one mode, not a replacement for Live. Keeping the nouns separate is deliberate: the
real Generate/Apply/Deploy controls and the live source badge must never read as fabricated, and the
amber simulator banner must never read as real work.

The interface supports **Dark** (the original default), **Light**, and **System** modes. A three-icon
segmented control in the header persists the mode; System follows the operating system and updates
without re-rendering the graph. Switching themes never resets pan/zoom, the selected panel, in-flight progress or orchestration
state.

![Dark fleet command center](screenshots/architecture-fleet.jpg)

![Light fleet command center](screenshots/architecture-fleet-light.jpg)

## Visual system

The palette is a deep-navy system with a restrained selection/identity/status split. Selection
is cyan; the Orchestrator container is blue; Hermes is violet and JEV is teal; every worker panel
carries its own cool accent; execution outcomes are mint, amber or coral. A state is always paired
with a word or icon, so selection never becomes confused with success or failure, and identity
accents never read as execution state.

| token | value | use |
|---|---|---|
| `--bg` | `#080D19` | canvas |
| `--panel` | `#111B2D` | panel surface |
| `--raised` | `#172640` | raised / selected surface |
| `--ink` | `#E8F0FF` | primary text |
| `--dim` | `#94A6C2` | secondary text |
| `--faint` | `#7E91B0` | metadata, still above 4.5:1 on raised surfaces |
| `--cyan` | `#45D9FF` | selection, focus, selection outline |
| `--orchestrator` | `#79AFFF` | orchestrator container frame (quiet, no outer glow) |
| `--hermes-fg` | `#B69AFF` | Hermes identity: monogram, rail, port, dispatch packets |
| `--jev-fg` | `#48DDC5` | JEV identity: monogram, rail, decision packets |
| `--identity-accent` | per agent | worker rail, icon ring, header dot, sweep, result packets |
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

## Orchestration hierarchy

The Orchestrator is a **shared coordination container**, not a third agent or model. It owns the
shared objective, overall execution stage and combined activity summary, and contains two distinct,
separately selectable roles:

```text
Orchestrator (shared container)
├── Hermes ↔ JEV       on-demand routing check
└── Agent model layer  assigned and ordered through Hermes
```

**Hermes — Agent Coordinator.** The visible assignment and dispatch point. It reads the live task
vocabulary, the saved lanes or generated plan, assignment models, plan/map order and recorded returns.
The real Generate layout, Generator, Apply and Deploy controls sit inside Hermes. Deploy remains an
operator-triggered request to supervised Orca workers; this UI does not claim autonomous dispatch,
and it does not invent task percentages.

**JEV — Orchestration Partner.** An independent routing check invoked on demand. The dashboard has
no live JEV exchange stream, so JEV honestly stays on Standby; the panel shows its defined role and
boundary rather than a fabricated probability or approval. JEV has no direct agent dispatch edge.

![Hermes coordination inspector](screenshots/architecture-hermes-light.jpg)

![JEV on-demand partnership inspector](screenshots/architecture-jev-light.jpg)

The **plan model** selector (Opus 5.5 / Fable) is explicitly a planning control. It changes which
model produces a layout and never replaces Hermes or JEV. There is no "Assign as orchestrator"
action because the application does not support changing the hierarchy that way. The underlying engine
still uses its existing plan generator and generated Claude/JEV/Hermes contract; this shared container
is the UI hierarchy over that engine, with the operator retaining the dispatch trigger.

The Hermes–JEV link is a dotted, bidirectional collaboration link labeled **routing check · on
demand**. It has no looping animation. It would only light up from a real recorded exchange; the
current implementation exposes none, so the link remains static. By contrast, the parent container
has a global activity indicator that animates while a real orchestration request is in flight, and
Hermes has its own independent live dot while coordinating. JEV remains still. This avoids implying
that both roles work on every task.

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
| selection / focus | `#45D9FF` | `#007A99` |
| orchestrator frame | `#79AFFF` | `#345FC5` |
| success | `#42D6A4` | `#147D59` |
| waiting / attention | `#F5BE62` | `#926000` |
| error | `#FF7185` | `#C5354E` |
| Hermes identity | `#B69AFF` | `#7040BE` |
| JEV identity | `#48DDC5` | `#087F72` |

For example, the running badge uses a bright cyan label on a deep blue-tinted surface in dark mode and
a deep teal label on a pale teal surface in light mode. The contrast checks in `test/theme.test.mjs`
evaluate the actual foreground/background pairs in both themes, including composited translucent
backgrounds. The muted token in light mode is `#5B6B82` so metadata remains at least 4.5:1 on raised
surfaces.

Hermes and JEV have clearly distinct identities: `--hermes-*` (luminous violet) and
`--jev-*` (aqua teal), each with foreground, background and border tokens in both themes, applied
to the monogram, the narrow panel rail, the header detail and the communication endpoint with only
a faint surface tint. The Orchestrator container itself is a restrained blue frame with no outer
glow, so the two internal panels and the actual communication carry the emphasis. Their state
chips still use the independent execution-status tokens, so a role can be selected, running,
waiting or failed without losing its recognizable identity.

Worker panels carry individual accents from a shared identity registry
(`public/agent-identity.js`): a curated 14-slot palette in the same cool family (the ten
established worker hues plus leaf, orchid, clay and steel; deeper variants in light mode). Each
agent is assigned a stable slot by its persistent agent ID — never by name, position or model —
and assignments persist in versioned localStorage, so adding, removing or reordering agents never
recolors an existing one. Newcomers take the free slot perceptually farthest (CIELAB distance)
from the agents already displayed; the ten established identities stay pinned as explicit
overrides, and Hermes/JEV hues are reserved. Each panel exposes four reusable tokens —
`--identity-accent`, `--identity-tint`, `--identity-border`, `--identity-glow` — applied to the
rail, icon ring, header dot, working effects and outgoing packets over the shared navy surface.
No per-agent CSS or rendering branches exist: the registry writes `--identity-accent` inline and
everything token-driven follows. Cohesion comes from similar brightness, restrained saturation
and one application pattern; the accents never replace the provider logos. Idle panels keep a
quiet identity accent with no working animation. Past palette exhaustion, slots are reused —
preferring colors with no displayed holder — with marker shapes (dot, ring, square, diamond) on
the header mark; names and logos always stay visible, so identity never relies on color alone.

Model identity colors remain separate from status. Provider marks keep their brand colors and are put
on a dark, neutral `--model-tile-bg` backing in both themes; a model's brand accent can never make an
idle card look failed or completed. The app logo stays in the global header only. The Orchestrator
container uses one shared inline symbol with two cooperating nodes and a small agent network; Hermes
and JEV use neutral **H** and **J** monograms, not competing application logos. The shared symbol
uses the violet family, while its two top nodes carry the separate identity accents.

System mode follows `prefers-color-scheme` while the user is on System. An explicit Dark or Light
choice stays fixed even if the OS changes. Theme changes use a 220ms color transition, skipped for
reduced-motion users and when the Motion switch is off; graph positions, selection and the
orchestrator stage are untouched because the switch is pure CSS.

## Layout and data

- **Header** — vector mark (`public/logo.svg`), workspace/host, overall run state and the two global
  controls. The mark keeps the existing three-bar identity, now connected to three agent nodes.
- **Project rail** — **Fleet overview** plus one tab per project. Each tab shows lanes, dispatches and a
  checked/live dot. Selecting a tab is inspection-only; it does not tick the project in Projects.
- **Orchestrator container** — shared objective, execution stage, availability and combined activity
  summary, with Hermes and JEV inside it. The shared symbol sits in the header of this container; the
  container is selectable for the overall run.
- **Hermes** — Agent Coordinator and visible dispatch point: managed task lanes, assigned agents and
  models, plan/map order, returns, and the real Generate/Generator/Apply/Deploy controls plus the
  planning-only plan-model selector.
- **JEV** — Orchestration Partner: defined on-demand routing-check role, explicit boundary, no live
  activity claim, no agent edges, and a static collaboration link to Hermes.
- **Agent panels** — one real agent or project lane per panel: provider mark, role, model, task, state,
  metrics, a latest-result preview, and Verify on failed/waiting panels. Selecting one outlines its
  assignment path through Hermes.
- **Connections** — SVG task-assignment edges (Hermes → agent) and result-return edges (agent → review
  gate), routed in gutters and row gaps around card text. Edges are keyboard-focusable buttons. The
  Hermes–JEV collaboration link uses a dotted double-headed style and an on-demand label; there is no
  JEV → agent edge.
- **Inspector** — contextual detail for the Orchestrator container, Hermes, JEV, an agent, a task, a
  connection, the gate or the failed-task list. On phones, selection opens the inspector as a bottom
  sheet with a scrim. The constrained desktop inspector is a flex column with `min-height:0`, so long
  Hermes/JEV/agent details scroll inside a token-colored rail (`--scroll-track` / `--scroll-thumb`)
  instead of being clipped. The Orchestrator's `N failed` count is a button; the agent inspector adds
  **Recorded on this project** with the per-agent routing history.
- **Activity** — expandable timeline with real session actions (plan/apply/deploy result) and recorded
  project dispatch or gate-day evidence.

Project maps use saved `docs/agents/fleet.json` lanes when present, otherwise the strategy preview is
labelled explicitly. Fleet view shows every registered agent. The project rail includes every project
in the scan, so "each project has a map" is visible without a hidden dropdown.

![Project map with an inspected agent](screenshots/architecture-selected.jpg)

The project map above is sim-koreksi: six saved lanes, real conditions, the coordination controls
inside Hermes (with Apply/Deploy disabled until a layout exists), and the selected codex panel with its
assignment path. The
inspector carries the full project activity and model context; unrelated branches are dimmed but kept
readable. The container's dispatch port is aligned beneath Hermes, so the task-assignment bus visibly
leaves the coordinator rather than an abstract center point.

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

A failed **task** is not a failed **agent**: the panel's state chip comes from agent readiness and
deploy evidence, while the execution strip and the Orchestrator run line report live task states. To
keep the count attributable, the `N failed` segment opens a failures inspector scoped to the current
source (an agent-dispatch project or the selected Orca run); each row carries agent, task, reason,
exit code and time, and opens that agent. The agent inspector's **Recorded on this project** block is
the longitudinal view — per-agent dispatches, failed vs returned results, failure classes and last
date, derived from every routing row in `src/activity.mjs` — with fewer than three records marked
*untested*. The live count alone is never treated as a performance verdict.

The container stage is driven by the real request lifecycle (`loading`, `applying`, `deploying`,
`deployed`, `applied`, error), never by a timer. Hermes derives `Coordinating`, `Applying`,
`Dispatching`, `Awaiting apply`, `Dispatched` or `Blocked` from that same real evidence. JEV currently
exposes only `Standby` because no live JEV exchange is available to the dashboard. `npm test` covers stage transitions, deploy
counts, state precedence, blockers, coordination assignments/order/returns and map-local readiness.

## Motion

- Initial map reveal staggers panels over ~500ms with 34ms offsets.
- Hover/buttons 150ms; selection/details 230ms; pan/zoom/fit 380ms.
- Every communication animates sender → packet → recipient, coordinated by GSAP core
  (`public/arch-motion.js`, no plugins): a 190ms sender pulse, a 350–700ms packet scaled to
  connection length with a compact label (Objective, Context, Routing check, Decision, Assigning
  task, Result), and a 280ms recipient ack. Packets travel in the sender's identity accent and
  land with a recipient-colored acknowledgment: Hermes dispatches in violet (pulsing its dispatch
  port first), workers acknowledge in their own accent, results return in the worker accent, and
  Hermes ↔ JEV exchanges run over parallel upper/lower paths in violet and teal with clear
  direction. Covered paths: Orchestrator → Hermes/JEV from the header dispatch anchor, Hermes ↔
  JEV, Hermes → workers on dispatch edges, workers → gate on result edges, and deploy
  request/ack pulses. Handoffs show sender + recipient pulses with no invented edge. At most 2
  packets per edge and 12 total; bursts within 350ms share one representative packet plus a ×N
  count while the timeline keeps every event. Inactive connections stay thin and subdued; an
  active worker shows no traffic on its connection unless a real event fires.
- The working animation is one reusable component driven by identity tokens and actual
  execution state: one managed GSAP timeline per working panel (`panelFx*` in `public/app.js`,
  keyed only by `data-activity` and `--identity-*`) coordinates three identity-colored effects —
  an orbital arc around the icon (~3.2s), a short luminous segment
  sweeping the panel perimeter with a fading tail (~4.2s, clipped to the rounded shape, below
  content, never intercepting clicks), and a pulse beside the Working label (~2.1s). Phase
  offsets keep concurrent panels organic; past four simultaneous workers the treatment drops to
  calm density (dimmer sweep, no trail particle) without removing any indicator. The lifecycle
  starts on entry into a working state, never restarts on output updates, and stops on idle,
  completion, failure, cancellation, removal or confirmed cancellation; hidden tabs pause every
  timeline and reconcile with execution state on return. Without GSAP, orbit and pulse fall back
  to CSS keyframes and the sweep stays off.
- One unified `data-activity` signature drives Hermes, JEV and every worker: idle (quiet
  identity accent), queued (static), working (the coordinated treatment above), waiting/cancelling
  (quiet amber pulse with a pause glyph and the reason, no orbit), completed/failed/cancelled
  (static after a 320ms settle). Each header derives from authoritative current-run data
  (`panelExecStatus`): active work in scope always wins over the scan availability guess, so an
  “Idle” header can never sit above a “Working” strip. Availability appears only as a secondary
  note when the agent cannot take work; history is always labeled “Last result” with a relative
  time; unreachable backends show “State unknown” with all working motion stopped. A panel
  follows its active runs, not its latest preview: with several runs it shows a truthful summary
  such as “2 active · 1 waiting”. Selection is a crisp cyan outline outside the panel, always
  distinguishable from the animated perimeter. Cards render in stable model order and never
  re-sort on status changes. Execution state, communication pulses and selection are independent;
  callbacks never touch task state. Hidden tabs skip animation entirely so no backlog replays.
- The Orchestrator container is a quiet single-border frame; Hermes and JEV carry the emphasis,
  and only real orchestration events pulse briefly. JEV shows its role, boundary and latest real
  collaboration event, or a clean standby when none exists. The review gate labels every metric
  scope (all-time log vs this project), separates delivered “returned” runs from gate “accept”
  approvals, and gives failure attention a strong treatment while ordinary success stays subtle.
  Inspection controls add Active-only filtering (with a visible “Showing N of M” notice) and a
  Hide-inactive-connections toggle; both are pure view concerns that never cancel work, move the
  viewport, or discard state. Hover and keyboard focus emphasize a component’s own paths while
  gently dimming the rest.
- The shared Orchestrator symbol's hub and ring animate only when the whole run is active; Hermes has
  a separate live dot on its own cadence when coordinating; JEV stays still except when answering.
- The activity poll runs every 12s while visible; it stops when the tab is hidden, the page is hidden
  or the architecture root leaves the viewport. Loops pause with `data-paused`.
- `prefers-reduced-motion` disables stagger, packets, orbits, indeterminate shimmer and the logo halo
  on first load. The header **Motion** control toggles the same behaviors manually and persists the
  choice. With motion off, travel becomes static directional edge/panel highlights and every state
  stays readable from icons + labels.

## Accessibility

- Agent selection is a full-card button with a descriptive `aria-label`; panels keep their own
  Verify button above the hit layer. Hermes, JEV and the parent container have native Inspect buttons
  and panel-background selection; task chips, assignment chips, project tabs, zoom controls and gate
  are native buttons.
- Connections are focusable groups with `role="button"` and Enter activation; Escape clears selection.
- Focus is visible on both the card and the selected edges, and the selected Hermes panel shows a
  path outline when an agent is selected. On mobile the details sheet moves focus to its close button
  and restores the prior role/agent on close.
- Scrollable inspector, activity, docs and plan surfaces use the same theme-aware scrollbar tokens as
  the page; the scroll rail is visible in both palettes and in the mobile bottom sheet.
- State is always color + label + icon; the H/J monograms and the shared two-node symbol carry identity
  independently of status. Text remains static during animation, and the layout avoids large animated
  blur layers. The faint token is kept above 4.5:1 on the raised surface.
- The mobile flow stacks the shared container, Hermes, the collaboration link, JEV, agents, gate and
  timeline; there is no horizontal overflow. Details open in a bottom sheet only when the operator
  selects something.

![Mobile command center, dark](screenshots/architecture-mobile.jpg)

![Mobile command center, light](screenshots/architecture-mobile-light.jpg)

![Mobile details bottom sheet, light](screenshots/architecture-mobile-details.jpg)

## Implementation

| file | role |
|---|---|
| `public/arch-model.js` | pure state derivation, task/availability/blocker/handoff helpers, route path builder |
| `public/exec-model.js` | shared live/simulation execution event model, Orca + dispatch adapters, deterministic scenarios |
| `public/arch-motion.js` | pure packet/activity helpers plus the GSAP-core sender → packet → recipient controller |
| `public/agent-identity.js` | shared identity registry: curated palette, stable allocator, persistence, panel applier |
| `public/app.js` | command-center rendering, selection, inspector, timeline, pan/zoom, real action flows, per-panel GSAP activity lifecycle |
| `public/style.css` | visual and motion tokens; map, panel, inspector, sheet and responsive rules |
| `public/logo.svg` | header app mark (three connected bars/nodes), also served as the favicon; the Orchestrator symbol is inline and distinct |
| `test/architecture-model.test.mjs` | state precedence, deploy counts, blockers, Hermes/JEV derivation, route geometry |
| `test/architecture-hierarchy.test.mjs` | shared container, Hermes dispatch origin, neutral JEV boundary, no assign-as-orchestrator action |
| `test/exec-model.test.mjs` | execution store, adapters, simulation determinism and isolation |
| `test/exec-sim-scenarios.test.mjs` | orchestrator dispatch, bidirectional collab, concurrency + idle, waiting/handoff/result, recovery |
| `test/arch-motion.test.mjs` | packet budgets, activity mapping incl. disconnected→unknown, labels, burst keys |
| `test/agent-identity.test.mjs` | palette conformance, allocation stability, persistence, exhaustion markers |
| `test/theme.test.mjs` | semantic token completeness, exact palette values, WCAG AA contrast, icon-control wiring |
| `test/activity.test.mjs` | project activity, per-agent failed/returned aggregation |
| `test/architecture-view.test.mjs` | map viewport, inspector, fullscreen, simulator routing, failure drill-down wiring |
| `src/activity.mjs` | project snapshot: routing rows, per-agent history, git state, tooling |
| `src/scan.mjs` | adds the real hostname used by the header workspace chip |
| `src/capacity.mjs` | swallows async Codex stdin EPIPE so a background probe cannot crash the service |

No new runtime dependency was added. The diagram uses HTML panels plus one SVG layer, pan/zoom with
CSS transforms, GSAP core (no plugins) to coordinate sender → packet → recipient sequences, and CSS
for theme-aware visuals; `requestAnimationFrame` remains for the simulation clock and layout. Anime.js
stays limited to the Fleet tab's optional chart polish and never animates the same properties. The
architecture needs no canvas, WebGL or layout engine because node positions are deterministic and the
project lane sets are small. Playwright was used only from the gitignored `.preview/` area for visual
verification and is not a project dependency.

## Verification

```bash
npm test                     # 263 tests
node --check public/app.js
node --check public/arch-model.js
node --check public/arch-motion.js
node --check public/exec-model.js
node --check public/agent-identity.js
node --check src/capacity.mjs
```

A real-data Playwright pass checked: 9 fleet panels, 6 project lanes, 18/12 connections, keyboard
selection of cards and edges, task selection, zoom/fit/reset and drag pan, mobile stacked mode and
bottom sheet, reduced-motion computed styles, project activity hydration and the expandable timeline.
A mocked `/architect` + `/deploy` pass verified the real request lifecycle: coordinating → review →
applying → applied → dispatching (outgoing pulses from Hermes) → dispatched with return pulses,
completed and failed card states, retry deploy, and session timeline entries.

The motion pass (2026-11-07) replayed both shipped simulation scripts end to end in Node with the
exact browser files: standard (31 events, T1+T2 concurrent, sim-e idle) and recovery (41 events, up
to 3 concurrent, T2 failed → retry → completed on attempt 2, T4 assigned → running → cancelling →
cancelled, T3 assigned → waiting → running → completed with reason “waiting for T1 — needs the
middleware options”). It asserted orchestrator dispatch ×2 (Hermes + JEV), bidirectional collab,
packet durations clamped to 350–700ms, distinct per-direction burst keys, disconnected → “State
unknown” activity mapping, and the presence of the dispatch anchor, parallel collab paths,
`data-activity` wiring, hidden-tab guard and theme/reduced-motion CSS in the shipped files. No
browser was installed in that environment, so pixel rendering was not screenshotted there; verify
packets, orbits and both themes visually in a browser before release.

The hierarchy pass verified: one shared Orchestrator container; Hermes and JEV rendered as distinct selectable panels; dispatch paths originating at Hermes; zero JEV→agent edges; the collaboration link static (`data-collaboration-live="false"`); task selection highlighting related agents and connections; plan-model changes preserving Hermes/JEV identity; and the container/Hermes active states during a mocked plan/apply/deploy lifecycle. The theme pass additionally verified: dark default even when the OS is light; the three-icon
Dark/Light/System control and localStorage persistence across reloads; System following `prefers-color-scheme` in both
directions; icon selection by click, keyboard arrows and reload; explicit Light staying light when the OS turns dark; selected codex, inspector heading,
zoom transform and orchestrator stage surviving a theme switch unchanged; light/dark computed surfaces
and accent colors; no horizontal overflow at 1440, 1024 and 390 px; and no theme tween under
`prefers-reduced-motion`. Screenshots are in `docs/screenshots/` (`*-light.jpg` for light mode).
