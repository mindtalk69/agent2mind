# Character view for the orchestration map — design

Date: 2026-11-14 · Status: awaiting approval · Source: operator task brief of 2026-11-14

## Intent

Give every worker agent on the Architecture map an optional **Character view**: a small robotic
companion that presents the same agent, model and execution state as today's card. The operator
should recognise each agent and model at a glance, see what it is really doing, and enjoy fluid
motion, without losing accuracy, readability or control.

## Goals

- Per-agent "Character view" checkbox and a global tri-state control (all / none / mixed).
- A family of five 2.5D robot archetypes, assigned deterministically and stably per agent ID.
- Agent identity (silhouette + existing accent) kept separate from model identity (badge + text).
- Animation driven only by the shared live state, in three layers: base state, task category,
  short reaction.
- A real `category` on live task records, so category motion is never guessed.
- Card ↔ character switch that keeps the same DOM node, selection, inspector, edges and viewport.
- Dark, Light, System, reduced motion, keyboard and screen-reader parity with the card.

## Non-goals

- No genuine 3D, WebGL, new CDN library, build step or runtime dependency.
- No characters for the Orchestrator, Hermes or JEV panels (workers only).
- No change to dispatch, scheduling, or what the live store accepts as state.
- No new provider logos. Only the existing `public/logos.js` glyphs are used.

## Anti-goals (failure even if it "works")

- A character that shows activity the backend did not report (working motion while idle, stale or
  disconnected; a checkmark without verification evidence; a category inferred from label text).
- An animation callback that changes, completes or delays a task.
- Simulation data appearing in a live character, or the reverse.
- Characters that move connectors, shift neighbours, or pan/zoom the map.
- An original robot that reads as an official provider mascot.

## Constraints (from the repository)

- Node ≥20 ESM backend; vanilla browser scripts using the `(function (root) { … })` pattern that
  attaches to `window` and is importable by `node:test`. No frontend build.
- GSAP 3.12.5 core and Anime.js 3.2.2 are already loaded from jsDelivr with `defer`. GSAP is used
  by `arch-motion.js` (packets) and `app.js`. Anime.js has no call sites in `app.js`.
- Each agent is one `<article class="agent-panel" data-arch-agent>` built by `renderArchMap` and
  patched in place by `execPatchCard`. Edges, selection, `arch-fx.js` and `arch-motion.js` all
  locate agents through that element.
- `agent-identity.js` allocates a persisted accent + marker per agent ID (`a2m-identities/v1`).
- `live-store.js` is the single live source; `exec-model.js` owns simulation; each store rejects
  the other's events. `agentStates()` already returns `execution: 'unknown'` when stale or
  disconnected.
- Task records today have no category. Assessment tasks do carry a required `taskType`
  (`src/assessment.mjs`). Records already carry `tool` (dependency setup only), `verification`
  and `attemptId`.
- Review gate: `npm test` green, `node --check`, no new runtime dependency, docs updated.

## Approaches considered

1. **Inline SVG inside the existing panel, CSS loops + GSAP one-shots (chosen).** Each archetype is
   an SVG `<symbol>` defined once and instanced with `<use>`; shading comes from shared gradients
   and theme tokens. Stays crisp at any zoom, inherits themes and the identity accent through CSS
   variables, keeps the panel element (so edges and selection are untouched), and is testable
   without a browser because the state mapping is pure. Cost: many animated SVG nodes at very
   large fleets, mitigated by offscreen pausing and the distant-zoom silhouette.
2. **One shared 2D canvas drawing all characters.** Cheapest per frame at very large fleets, as
   `arch-fx.js` does for the ambient field. Rejected: loses CSS theming, crisp zoom, per-part
   accessibility hiding and DOM hit-testing; the nameplate would have to be a separate overlay
   kept in sync by hand.
3. **Shared WebGL scene (Three.js).** Real lighting and depth. Rejected: a heavy new CDN
   dependency and a second rendering model for an effect that gradients, layered transforms and
   soft shadows already achieve. The brief asks for this only if 2.5D proves insufficient.

The operator's brief prefers 2.5D with existing tools; approach 1 is the lead's pick on that basis.

## Design

### Files

| File | Role |
|---|---|
| `public/agent-character.js` (new) | Pure registry + mapping + preference store, and the DOM controller. Attaches `window.AGENT_CHARACTER`. |
| `public/character-art.js` (new) | SVG symbol sheet (five archetypes, accessories, neutral badge) as strings. Original artwork. |
| `public/style.css` | `.agent-panel[data-view="character"]` layout, pose keyframes, theme and zoom rules. |
| `public/app.js` | Panel markup gains the character stage + checkbox; global control in map display settings; calls the controller after paint and after `execPatchCard`. |
| `public/index.html` | Two `<script defer>` tags. |
| `src/live-state.mjs`, `public/live-store.js` | `category` on task records (below). |
| `src/assessment.mjs` / dispatch brief parsing | Supply `taskType` to the live record. |
| `test/agent-character.test.mjs`, `test/live-state.test.mjs` | New and extended tests. |
| `README.md`, `GUIDE.md`, `docs/THIRD-PARTY.md`, `docs/HANDOFF.md` | Behaviour, asset and licence notes. |

### Presentation and switching

The panel keeps one element. `data-view="card|character"` on the article selects the layout with
CSS; both the card body and the character stage exist in the markup, and the inactive one is
`hidden` (removed from layout and from assistive technology). The article's outer width and
height are identical in both views, and edges continue to attach to the article box, so
connectors and neighbours do not move. Inside the character view:

```
┌───────────────────────────┐
│ [✓] Character     Details │   controls (same Details button as the card)
│                           │
│        ◖ robot ◗   [badge]│   stage: SVG, aria-hidden
│        ═══════            │   platform (fixed anchor)
│ codex · gpt-…             │   nameplate: agent, model
│ ● Running · 2 active      │   status chip (existing markup) + active count
│ fix provider form test    │   task summary (existing .agent-task text)
└───────────────────────────┘
```

The nameplate reuses the card's existing chip, model and task nodes rather than duplicating
them, so `execPatchCard` keeps a single place to write and the two views cannot disagree.
Clicking the stage selects the agent through the existing `.agent-hit` button; Details opens the
inspector as today. Switching toggles the attribute and runs one GSAP cross-fade/scale (≤320 ms)
on the two bodies; it never re-renders the map, re-subscribes, or touches the store.

### Preferences

`localStorage` key `a2m-characters/v1`:
`{ version: 1, default: 'card' | 'character', agents: { <agentId>: 'card' | 'character' } }`.

- The per-agent checkbox writes an explicit entry for that agent.
- The global control sets `default` **and clears all per-agent entries**, so "all" really means
  all; later individual changes are overrides on top of it.
- **Newly registered agents follow `default`.** The global control's help text states this:
  "Applies to agents added later, until you change one individually."
- Global checkbox state: checked when every displayed worker resolves to character, unchecked
  when none do, `indeterminate` + `aria-checked="mixed"` otherwise.
- The store is pluggable (same pattern as `agent-identity.js`) so tests use a memory store.
  Corrupt or unknown-version data falls back to all cards.

### Character registry and identity

Five archetypes: `orbital-drone`, `rounded-explorer`, `geometric-sentinel`, `floating-prism`,
`compact-assistant`. Assignment is a stable hash of the agent ID modulo the family, with an
optional explicit override map (`{ agentId: archetype }`) in the registry. Because it is a pure
function of the ID, it is stable across reloads, project switches and fleet reordering with no
extra storage, and new agents need no rendering code. The accent comes from the existing
`--identity-accent`; the existing `data-identity-marker` shape is drawn on the platform so
identity never depends on colour alone.

Model identity is a badge beside the character: the existing provider glyph from `LOGOS` in its
existing colours, plus the model name as text in the nameplate. Unknown provider → neutral
generic badge (inline, no network). No model → neutral badge and the text "Model not
configured". A model change updates only the badge, the text and one secondary detail (the
visor/trim tint taken from the existing provider colour token); silhouette and accent never
change. The inspector carries the line "Original illustration · not an official provider
mascot".

### State → animation mapping (pure, tested)

`poseFor(agentRecord, primaryTask, connection)` returns
`{ base, activity, label, reasonText, count, known }`. It reads `LiveStore.agentStates()` and the
task lifecycle only.

| Authoritative input | Base pose | Notes |
|---|---|---|
| `execution: 'unknown'` (stale/disconnected) | `unknown` | Desaturated, still, freshness label from `freshness()`. Overrides everything. |
| no active task | `idle` | Static rest; at most one small ambient move every 20–40 s. |
| `queued`, `verifying_assignment` | `queued` | Attentive, small queue symbol. |
| `dispatching` | `queued` | After a one-shot acknowledgment reaction. |
| `running` | `working` | Only pose that plays an activity layer. |
| `waiting`, `blocked`, `verifying`, `awaiting_review` | `paused` | Amber indicator + the record's actual `reason`. |
| `awaiting_orchestrator`, `awaiting_human` | `decision` | Distinct pose + the lifecycle's explicit label. |
| `cancelling` | `paused` | Label "Cancelling". |
| last result `completed` (no active task) | `settled` | After a one-shot success reaction. |
| last result `failed` | `fault` | Restrained diagnostic pose + error label; no working motion. |
| last result `cancelled` | `idle` | After a one-shot wind-down reaction. |

Primary task for an agent with several: the most recently updated `running` task, else the most
recently updated waiting task, else the oldest queued. The count comes from `activeTaskIds`.
The primary only changes when that ordering changes, and a pose change is debounced (250 ms
trailing) so streamed events do not flicker poses.

Reactions (acknowledge, success, fault, wind-down, tool tick) are triggered by the store's
existing `effects` hints, the same ones `arch-motion.js` consumes. They are one-shots on a
separate wrapper, coalesced (a new reaction replaces a pending one; none queue). A snapshot or a
return from a hidden tab sets the base pose directly and plays no reaction.

### Task category (backend change)

Add `category` to the live task record in `taskBase`, mirrored in `public/live-store.js`
`mergeTask`. It is one of `implementation | research | testing | review | documentation |
integration | null`, derived only from a declared `taskType`:

| `taskType` | `category` |
|---|---|
| `ui`, `api`, `core`, `perf`, `tail`, `migration` | `implementation` |
| `research` | `research` |
| `tests` | `testing` |
| `review` | `review` |
| `docs` | `documentation` |
| `integration` | `integration` |
| missing or anything else | `null` → neutral working motion |

Source: a `Type:` line in the task brief. `agent-dispatch` copies every brief into the worktree
as `.agent-task.md`, and Hermes-assessed tasks are dispatched with that same brief, so this one
line covers both paths (corrected 2026-11-14 after reading `src/runs.mjs` and
`src/assessment.mjs`). Orca tasks pass through a `taskType` field when the source provides one.
Nothing is inferred from labels, branch names or output text. The inspector shows the category and its source, or "not declared".

Evidence-bound details: a pass checkmark appears in the testing motion only when
`verification === 'passed'`; the tool indicator appears only while the record's `tool` field is
set (today: dependency setup); the integration motion requires `category === 'integration'`.

### Variants

Each category has three variants differing in gesture, timing (±15 %), orbit direction and one
accessory detail. The variant is `hash(attemptId) % 3`, so re-renders are stable and a retry may
differ. Retry itself is shown by the existing attempt label and history, not by motion.

### Animation ownership

| Layer | Owner | Animates |
|---|---|---|
| Base pose and activity loops | CSS keyframes | `transform`/`opacity` of inner `<g>` parts |
| Reactions and the view switch | GSAP | `transform`/`opacity` of the `.char-react` wrapper and the two view bodies |
| Anime.js | — | Nothing in the character layer |

CSS and GSAP never target the same element. Controller teardown kills its GSAP tweens and
disconnects its observers.

### Zoom, themes, accessibility, performance

- Distant zoom (the map's existing density/zoom thresholds): silhouette only (`<use>` of a flat
  symbol), name and status chip kept, accessories, badge detail and task summary suppressed.
- Dark: restrained emissive accent and one soft local glow. Light: stronger contour stroke, soft
  drop shadow, deeper accent from the existing light palette; no glow.
- Reduced motion (`prefers-reduced-motion` or the existing `a2m-motion` switch off): static pose
  per state with the same labels and indicators; no loops, no reactions.
- The SVG stage is `aria-hidden`; the panel's accessible name and the nameplate text carry
  everything. The checkbox is a real `<input type="checkbox">` with a label; Tab order matches
  the card.
- One `IntersectionObserver` plus `visibilitychange` sets `data-char-paused`, which stops loops
  with `animation-play-state`. On resume the pose is recomputed from current state.
- Art is one shared symbol sheet; no per-agent asset downloads. If the sheet fails to initialise
  or the controller throws, the panel falls back to the standard card and logs once.
- Performance fallback: if the median frame time over a 2 s sample exceeds 24 ms while characters
  are shown, the controller drops to static poses and shows "Animation reduced for performance"
  in the map display settings.
- Measurement: real fleet (12 agents) and a synthetic 60-agent fleet, the latter only in the
  simulation source and in tests.

### Live / simulation isolation

The controller receives records from whichever store is active through the same call sites that
feed `execPatchCard`; it holds no task state of its own beyond the last pose per agent, which is
cleared when the source switches. Simulation tasks get categories from the scripted scenario,
labelled as simulation as today.

## Verification

Tests (`node:test`): preference persistence, global/mixed/override rules and new-agent default;
archetype stability under reordering; every lifecycle → pose; stale/disconnected override;
category mapping and evidence-bound details; variant determinism; reaction coalescing and
no-replay on snapshot; controller cleanup; task record unchanged by a view switch; live records
never accept simulation events. Browser checks with screenshots for Dark, Light, System, reduced
motion, both zoom levels, asset failure and the performance fallback.

Motion demonstration: a labelled simulation scenario showing several archetypes, one idle agent
beside working agents, two task categories, a completion, a wait and a failure, recorded as a
short clip under `docs/screenshots/`.

## Order of work

1. Backend `category` on task records, with tests.
2. Pure module: registry, preferences, mapping, variants, with tests.
3. One prototype archetype (`rounded-explorer`) end to end in the panel, reviewed with the
   operator before the other four are drawn.
4. Remaining archetypes, category motions, reactions.
5. Zoom, themes, reduced motion, pausing, fallbacks, measurement.
6. Demo scenario, documentation and licence notes.

## Left to the builder

Exact SVG geometry and keyframe curves; hash function choice; the precise zoom threshold (reuse
the map's existing one); CSS class names; how the dispatch brief `Type:` line is parsed.

## Calls made by the lead (not operator decisions)

- Global control clears individual overrides and sets the default for future agents.
- Five archetypes; three variants per category.
- Workers only; coordinators keep their panels.
- Anime.js owns nothing in this feature.
- `verifying` and `awaiting_review` share the paused pose with their own labels.
- Category comes only from a declared `taskType`; plain dispatch runs need a `Type:` line.
- Prototype checkpoint after step 3.

## Open for the operator

- **Who builds it.** `docs/agents/fleet.json` has no lanes for this project, so nothing is
  delegable here, and direct Orchestrator work is capped at 30 minutes / $5
  (`policy.delegation`). This feature exceeds that. Either authorise an Orchestrator exception
  with a larger limit for this task, or assign lanes first.
