# Handoff — state of agent2mind

GW4 adds the separate `agent2mind-a2a.service` Linux user unit, enabled via `agent2mind install-service --a2a` and bound to `127.0.0.1:7318` by default.

## 2026-12-10 — role-profiles R1–R5 done; R6 docs

R1–R5 are merged. `data/roles.json` holds named **decision profiles** (`decisionProfiles` /
`defaultDecisionProfile`: primary `provider` — `jev`, `mai-decision`, `h2o-lightning`,
`laya-local`, `laya-service` — plus ordered `fallback`; seeded `default` is
`{provider: 'jev', fallback: ['mai-decision']}`) and named **reviewer profiles**
(`reviewerProfiles` / `defaultReviewerProfile`: `{mode: 'lanes'}` or
`{mode: 'dedicated', agent, model}` with `fallback: 'lanes' | 'hold'`). A project picks by name in
`fleet.json` `policy.decision` / `policy.reviewer`, resolved at runtime
(`src/decision-profile.mjs` `resolveDecisionProfile`, `src/reviewer-profile.mjs`
`resolveReviewerProfile`, `review-gate.mjs` `reviewersFor`); Apply carries both keys like
`policy.orchestrator` (name sets, `null` clears, absent keeps). Endpoints:
`GET`/`POST /api/roles/decision-profiles`, `GET`/`POST /api/roles/reviewer-profiles` (default
seeding on first named save; delete of `default` → 400; delete of the configured default or a
profile projects select → 409 with `projects`), and
`POST /api/projects/<name>/{orchestrator,decision,reviewer}` `{profile|null}` (strategy only,
`applyRequired: true`). Dashboard: Settings hosts orchestrator/decision/reviewer profile sections
on one shared pattern (Blocking/Advisory copy); Projects has the Roles column (O/D/R selects,
amber pending select, saved-value tip, name dot) and the merged runs column; Dashboard has the
Needs-operator panel (Decisions / In review / Failed, opening the Architecture review gate);
shell is a tablist (arrows with wrap, Home/End, badges) under a slim header (theme/palette/export
in "More actions", Escape returns focus). `src/exec-file.mjs` `execFileAsync` (ql-exec-stall: a
spawn-based `execFile` replacement that keeps output after a blocked event loop and bounds the
wait with `GRACE_MS`) is adopted by `src/activity.mjs`, `src/artifact-commit.mjs`,
`src/assessment.mjs`, `src/capacity.mjs`, `src/completion.mjs`, `src/geo.mjs`,
`src/quality-gate.mjs`, `src/review-gate.mjs` and `src/scan.mjs`.

Open follow-ups: the gate rung tail (40 lines) drops failing test names — two not-reproducible
gate failures on 2026-12-10 lost their names to it (`tasks/ROUTING-LOG.md` 2026-12-10 rows;
follow-up `ql-gate-tail-failures` raised in priority). `src/runtimes/a2a.mjs` (still
`promisify(execFile)`) and `src/orca-monitor.mjs` (still native `execFile`) are not on the helper.
The event-loop stall source itself is unmeasured (first gate after a restart or a 5 s+ block —
`tasks/ql-exec-stall.md` line 111). Saving the first named profile seeds the built-in `default`
only when the stored map is empty; a map that lost `default` another way is not reseeded.

## 2026-12-09 — AI Strategies addendum

- The strategy revision's `policy.validation.reviewerPolicy` takes precedence over the stored reviewer role when a bound project's roles resolve, in both directions.
- Saving into an existing strategy publishes the next `rev-N.json` and never overwrites an existing revision file (link-based, with a retry on a collision); only creating a strategy whose name already exists is refused.
- `GET /api/roles/document` serves the effective roles document for inspection.
- Malformed fallback entries are rejected at save time instead of being silently dropped.
- Job-scoped role reads now cover MS Decision too: both the assignment and recovery decision calls run under the job project's `ms-decision` role, with unbound projects falling back to the global role.

## 2026-12-08 — AI Strategies (versioned role configuration)

Settings now hosts named, immutable role+policy revisions (`data/strategies/<name>/rev-N.json`,
assignments in `data/strategies/index.json`) with a per-project strategy bar, stored-JSON compare,
and `/api/strategies/*` endpoints. `balanced/rev-1` is a verbatim snapshot of `data/roles.json`
(provenance warnings recorded, not a refusal); no project is bound, so behavior is unchanged until
assigned. The scheduler resolves the bound revision per job with global fallback
(`readRolesForProject`). One-time operator directive: plan `ai-strategy-model-config` r3 was
implemented by the orchestrator directly (assign gate recommended `delegate/opencode`; overruled for
this run only; standing delegation-first rule unchanged). Real finding: the saved global config no
longer matches the registries (hermes fallback `google/gemini-2.5-flash`, reviewer
`opencode-go/glm-5.3-flash`, stale native fallbacks, `agy`/`codex` readiness) — recorded as
migration warnings; reconciling them (Settings → Test all, lane re-verify) is still open. Extra
scope vs the exception record: one line in `public/index.html` (script include); `src/plan.mjs`,
`src/role-config.mjs` and `public/roles.js` were listed but needed no change. Changes are uncommitted
on `main` for operator review; `npm test` green at handover.

## 2026-12-06 — Per-project orchestrator owners

Each project now has one orchestrator owner. `data/roles.json` holds named orchestrator profiles
(agent claude, codex or agy; provider, model, fallback, and reasoning effort — accepted for claude
profiles only; codex and agy profiles refuse it), checked on save
(`src/role-validate.mjs`: runtime↔provider fit, top-tier minimum class, agent ready with the model
listed). A project picks a profile by name in `fleet.json` `policy.orchestrator`; with nothing
configured the implicit `default` profile (the orchestrator role, agent claude) applies, so the
generated block and the coordinators are unchanged. `src/orchestrator-owner.mjs` derives owner and
coordinators (`[owner agent, hermes, jev]`) at read time; no `fleet.json` is rewritten. Escalations
and supervision reports go `to` the project's owner; `decide` without `by` defaults to the owner,
and a non-owner `by` is recorded as `byMismatch`, never blocked. The generated contract block in
CLAUDE.md, AGENTS.md and GEMINI.md names the owner (GEMINI.md is written for an agy owner). Apply
carries `policy.orchestrator` and `allowOwnerLane` into `fleet.json`; a claude owner writes the
project `.claude/settings.json` (with backup), codex and agy owners pass their model as a launch
flag. API: `GET`/`POST /api/roles/orchestrator-profiles`, `POST /api/projects/<name>/orchestrator`
(`null` clears), and `/api/roles/save` preserves profiles.

Use it: create a profile in Settings → pick it on the project row → Apply → run
`node src/cli.mjs orchestrator <project>`, which prints the launch command with
`A2M_ORCHESTRATOR_AGENT` set. The owner dropdown shows "pending Apply" until Apply runs.

Open follow-ups (from T4/T5 reviews and the code): a transient model-availability flip held PPO
T6-fix (research: follow-up B); the CLI `policy` GEMINI.md creation has no test. In progress (PPO
follow-ups): `by: human` is flagged as by-mismatch; credit and auto-recovery notices still go to
claude (`src/assessment.mjs`); no CSS rule styles the owner `.pending` badge; an explicit `default`
profile shadows the implicit one; clearing an owner cleans only `fleet.json` — the project's
`.claude/settings.json` keeps the last profile's model (T4 review N1).

## 2026-11-30 — Three-state model availability (plan model-availability)

copilot's CLI publishes no model list, so every model it ran was marked unavailable and JEV rated the
lane "wrong" although `copilot --model mai-code-2` works (smoke test 2026-11-30; an unknown model exits 1).
`laneModelAvailability` (`src/capacity.mjs`) is now the one rule: advertised -> true; a list without the
model, or not ready -> false; no list -> true only with a fresh lane verification of that model, else
null (unknown, refused by assessment). Used by assessment, recommendations, the registry (JEV evidence)
and `cli workplan`. `lanesFingerprint` includes `verifiedAt`, so a re-verify refreshes the registry.
Re-verify copilot before 2026-12-12: `node src/cli.mjs lane agent2mind --lane "core implementation" --agent copilot --reverify`.

## 2026-11-28 — Neural Task Network (NTN): living force-directed orchestration graph

Fourth fleet-panel view alongside Cards, Characters and Atomic (`public/neural-view.js`,
`Neural` view button, `ARCH_UI.fleetView` persisted as `a2m-fleet-view`). The orchestrator is a
stable central neural core; Hermes, JEV and Reviewer hold separate regional anchors; execution
agents are discovered from the existing fleet cards (never hardcoded) and reposition through a
role-anchored force layout with task attraction, repulsion, collision, damping and hysteresis —
nodes glide toward active clusters and drift home when tasks complete, never teleport. Every real
effect becomes an energy packet (core + glow + comet tail + trailing particles + arrival ripple)
along a curved path recomputed each frame; live/fit/reset, play-pause, 0.25–2× speed (default
0.75×, playback only), drag+pin, labels toggle, type filter, active-only, Fleet/Active/Lifecycle
modes, task telemetry panel (unknown values read "unavailable", never invented) and a labeled
Demo mode for synthetic traffic. Stale sources freeze the last-known layout with the stale veil
and stop new packets. Verified: new `test/neural-view.test.mjs` (6), full `npm test` 1272/1272,
`git diff --check` clean. No live-browser run: no headless browser on this host.

## 2026-11-27 — ATOMIC refine: summary strip, fitted orbits, grouped toolbar

Refinement pass on the ATOMIC view (layout, readability, controls).
Map-first: the Fleet coordination panel condenses to a summary strip in ATOMIC
mode (orchestrator identity, overall state, current active task with a link
into agent → task details, one scope-preserving counts row via `execRunLine`,
single Expand control revealing the full panel on demand; strip repaints in
place on live ticks). Canvas fills the space below header + summary
(`#arch-world` flex column); entry and explicit Fit frame the whole fleet
(controller `fit()` from orbit extents + viewport framing in `fitAtomicView`),
while refreshes preserve pan/zoom. Orbits solved from available space (wide on
desktop, taller in narrow panels); per-ring label-aware angular separation
(`separateAngles` + `labelHalf`) keeps names horizontal and outward from the
nucleus (`is-above`), nucleus/roles ride above workers, idle guides dimmed.
Toolbar regrouped: View segmented switch (atom icon), Activity, Camera (−/%/+/Fit/Focus,
Focus disabled without a selection, Fit reads "Fit fleet" in ATOMIC),
Display & help menu (Motion, Readable view, Character art toggle, Details,
Tips, Reset, atomic Speed, shortcuts; Layout hidden in ATOMIC as it has no
result there), More overflow menu at ≤900px (nodes move, never clone), and
Fullscreen at the outer edge. Verified: `test/atomic-view.test.mjs` (14:
spread/fit/separation), `test/architecture-view.test.mjs` (+3 toolbar/strip/camera),
full `npm test` 1008/1008, stub-DOM probe (12 workers fit at 1120×700,
5 + "+7 idle" at 560×600 with labels in-canvas, 4 handoff dots land on moving
nodes, dedupe holds). No live-browser run: no headless browser on this host.

## 2026-11-27 — ATOMIC fleet view: orchestrator nucleus with 360° worker orbits

Third fleet-panel view alongside Cards and Characters (`public/atomic-view.js`,
`data-arch-view` switch in `public/index.html`, `ARCH_UI.fleetView` persisted
as `a2m-fleet-view`). The orchestrator is a compact nucleus (identity + status);
Hermes, JEV and Reviewer are selectable satellites with their own connection
points; workers ride 2–3 tilted elliptical orbits and revolve a full 360° at a
slow pace (80/110/140 s per ring at 1×). Selecting any node opens the existing
inspector in a floating overlay, so the map never shifts. Every recorded
send grows a luminous dot (1.5–2 s at 1×, `0.5×/1×/2×` persisted as
`a2m-atomic-speed`) along a curve recomputed each frame against the moving
endpoints, with sender brighten, receive ripple, working ring + pulse, pending
flags, per-task accents, review/escalation/failure styling and lane offsets
for simultaneous traffic. Narrow panels group excess idle agents behind a
`+N idle` node; reduced motion uses highlights only; stale sources freeze the
last-known layout. New Simulator scenario `atomic-duo`: two concurrent tasks,
both workers receive and process, one result to Hermes and the other to
Reviewer, plus an agent-to-agent handoff. Verified: new
`test/atomic-view.test.mjs` (10) + `atomic-duo` scenario test, full `npm test`
1003/1003, and a stub-DOM probe of the real controller (5 dots land on moving
nodes, dedupe, full-revolution 6.283 rad, steady selection). No live-browser
screenshot: no headless browser on this host.

## 2026-11-24 — Fleet Map: reply is a shooting star; setup is not a model call

Review of the inference shots found that requests and replies did not pair and that a local
`dependency setup` step drew a violet request to the provider. Design: `docs/geo-inference-pairing.md`.

- Phase 1 (done, built by `muse`, task `agent/muse/inference-pairing`): the provider → worker reply
  flies as a shooting star like the request (`opts.trail` on `launchTransfer`, `trailStyleFor(tr)`);
  the worker → coordinator hop stays a comet. `tool` effects carry `taskId` and `local: true` for
  dependency setup; `geoLiveEffects` ignores `local` ones (the run panel flash is unchanged).
- Phase 2 (design only): pair per model call with `model.request` / `model.reply` events. Needs a
  per-call signal the dispatcher does not emit; open question is which source first.
- Harness note: `tick()` in `test/geo-map-activity.test.mjs` runs ONE animation frame, so a test that
  jumps in time lands the shot on that frame; tick to the landing, then to the moment you inspect.
- The service's assessment supervisor did not pick up an authorized, queued job for 2+ minutes; one
  manual `createAssessor().tick()` dispatched it. Not yet investigated.

## 2026-11-23 — Fleet map: official-atmosphere alignment + speed control

The globe now follows MapLibre's official "display a globe with an atmosphere"
example: `setSky` uses the full `atmosphere-blend` ramp (`0→1, 5→1, 7→0`, was
0.85), and the static official light `[1.5, 90, 80]` is the fallback until the
Sun engine aims the halo from the UTC clock. MapLibre pinned `5.7.0 → 5.24.1`
in `public/index.html`; v6 (`6.19.0`) is ESM-only (no UMD `maplibre-gl.js`), so
the no-bundler classic-script dashboard stays on the v5 line — noted in an HTML
comment. Packet choreography: arrival ripple `950 → 900 ms` (fits the 500–900
ms ack window), plus a persisted `speed · 0.5×/1×/2×` select (`#geo-speed`,
`a2m-geo-speed`) dividing flight, stagger and node-effect durations. Selecting
an agent on the map now eases the camera to its node (900 ms, spin paused so
the focus holds); deselect leaves the camera alone. WebGL context loss freezes
the loop with a `.geo-glcontext` notice and rebuilds on restore instead of
leaving a dead globe. Verified: new `test/geo-map-atmosphere.test.mjs` (4: sky
ramp + fallback light, speed persistence + flight scaling, select focus,
context-loss/restore) and all 32 geo-map tests green. Full `npm test` has 9
pre-existing failures unrelated to this change (8 in untracked
`test/node-layout.test.mjs`, 1 provider-auth in `test/architecture-view.test.mjs`,
plus unreadable untracked `test/provider-location.test.mjs`) — all fail
identically on the base commit.

## 2026-11-23 — Goose config stays consistent on assign

`goose doctor` failed on azure_openai / gpt-6-luna: `AZURE_OPENAI_DEPLOYMENT_NAME` named
another provider's model (`glm-5.3-flash`), `AZURE_OPENAI_ENDPOINT` ended in `/openai/v1` (goose
appends `/openai/deployments/<name>/…` itself, so the path doubled and 404'd), and
`GOOSE_THINKING_EFFORT: high` is rejected by Azure together with tool calls on chat completions.

- `alignGooseConfig(raw, model)` (src/strategy.mjs) replaces `setGooseModel`. It sets the active
  provider's model and only that provider's keys: azure_openai → deployment = model, endpoint =
  resource root, effort `none`; azure_foundry → `AZURE_FOUNDRY_MODEL`, endpoint without `/openai/v1`.
  Another provider's deployment is no longer renamed because it shared the old model name.
- Apply runs it whenever goose is config-managed, so a drifted file is repaired even when the
  model did not change.
- Projects-tab assign of goose with a model also sets goose's global model (goose reads one
  config for every project, with a warning naming projects pinned elsewhere) and writes
  `~/.config/goose/config.yaml` with the project files, backed up.
- Live fix applied by hand the same day: endpoint `https://fender-2765-resource.services.ai.azure.com`,
  deployment `gpt-6-luna`, `active_provider: azure_openai`, effort `none`. `azure_foundry`
  (`glm-5.3-flash`) is still not deployed on that resource.

## 2026-11-22 — Theme-aware fleet map + adjustable background

The Fleet map basemap used to be a hardcoded dark style, so it clashed with
the light theme. `public/geo-map.js` now picks the basemap from the resolved
theme (`dark` → openfreemap dark, `light` → openfreemap bright) via
`A2MGeoMap.syncTheme()`, which `applyThemeMode` in `public/app.js` calls on
every theme/mode/preset switch; `setStyle` reloads re-apply custom sources,
layers and data through a `style.load` handler. A `bg · theme` select in the
Fleet map panel head (`#geo-bg` in `public/index.html`) forces a deep-space
background preset (abyss/midnight/nebula, persisted as `a2m-geo-bg`) that
paints the basemap `background` layer, fog, globe space color and star
intensity; `auto` trusts the style. Futuristic polish: neon under-glow layer
beneath busy arcs (`line-blur`), softened host ring, and an accent outer glow
plus glass sheen on `.geo-map-host` (all theme-token driven). Verified:
`test/geo-map-theme.test.mjs` (3, vm + FakeMap), full `npm test` 851/851, and
a live SwiftShader run showing canvas mount with zero console errors and
dark/bright basemaps under each theme. Follow-up parity fix: `setStyle`
resets the projection to Mercator and mid-swap measurements mis-fit, so the
`style.load` handler now re-asserts globe/flat, refits immediately and once
idle, and same-style `syncTheme()` repaints overlay accent colors; verified
live (dark→light→dark all render the full spinning globe) and in
`test/geo-map-theme.test.mjs`, which simulates the reset.

## 2026-11-22 — Sunrise engine: day/night terminator + solar time grid

The globe is now an astronaut's view of Earth at sunrise. `public/geo-map.js`
grew a sun engine: `subsolarPoint()` derives the subsolar point from the UTC
clock plus date (declination + equation of time), and three great-circle
overlays render it — night disc, twilight ring, and an amber sliver
straddling the morning terminator — so the boundary follows the sphere and
rotates with the surface while markers (layered above) stay distinct from the
sunlight. A `Solar time grid` layer adds a muted-cyan equator, hourly
meridians every 15° and a stronger prime meridian, with hover tooltips
(`Meridian UTC+7`, `Prime meridian`, …). Sunlight comes from `sun · live`
(real UTC clock) or `sun · preview ×360` (accelerated sweep so sunrise visibly
crosses the Earth); reduced motion freezes the sun for a still but fully lit
globe. Faint blue limb atmosphere via `setSky`, purple-tinted fog/space, neon
arc glow and HUD frame kept from the theme work. Verified: `test/geo-map-sun.test.mjs`
(4: clock accuracy, streak-free geometry, layer order, sweep + freeze),
full `npm test` 860/860, and live screenshots showing the amber band sweeping
while SE Asia markers glow through the night.

## 2026-11-21 — P-L4 lane resolution documentation

P-L1 requires explicit lane `capabilities` (an array) or `generalist: true` opt-in;
undeclared non-generalist lanes are ineligible for typed tasks. Every required
capability must match. P-L2 uses `policy.coordinators`, default
`['claude', 'hermes', 'jev']`: removing Claude permits a Claude worker lane under
the same checks; Hermes and JEV must remain excluded and can never be workers.
P-L3 reconciles a lane's pinned `model` against the live agent model and
`verifiedAt` (default freshness: 14 days). A pin change via `Apply` clears verification
and records `staleReason`; repeated Apply leaves it stale. High-impact assignments
are blocked while routine work receives an advisory, subject to other gates.
Inspect the observed model before running
`node src/cli.mjs lane <project> --lane <name> [--agent <id>] --reverify`: it backs up fleet.json
and records the ready agent's model and timestamp, updating the lane pin.

The shared contract in `src/orchestrator.mjs` owns these rules; both schema templates
in `src/context.mjs` include it and point to lane resolution. Root `AGENTS.md` and
`CLAUDE.md` were regenerated with `upsertOrchestrator()` (the existing generator's
refresh function), preserving text outside the markers. Regression coverage checks
both fresh renderers, bootstrap refresh with preserved project notes, idempotence,
and byte-for-byte root block equality with `orchestratorBlock()`.

Read-only `scanProjects()` inventory on 2026-11-21, using this account's default
`/home/orca/projects` root (linked worktrees excluded), found these lanes still
needing `capabilities` declarations or deliberate `generalist: true` opt-in in
each project's `docs/agents/fleet.json`:

| Project | Agents with undeclared lanes |
|---|---|
| sim-koreksi | codex, opencode, muse, dsh, pi, agy |
| sapa-bnn | codex, agy, dsh, pi, grok, muse, opencode, codebuddy, goose, kimi, cline, qwen |
| smartlib-basic | dsh, codex, opencode, pi, grok |
| altrovis-website | pi, opencode, agy |
| agent2mind-orca | agy, pi |
| Agent_Socialmedia | codex, agy, dsh, pi, grok, muse, opencode, codebuddy, kimi, goose, minimax-code |
| agentcv | codex, agy, dsh, pi, grok, muse, opencode, codebuddy, kimi, goose, minimax-code |
| bedool | codex, agy, dsh, pi, grok, muse, opencode |
| bestindo_app | codex, agy, dsh, pi, grok, muse, opencode |
| smartlib-mini | codex, agy, dsh, pi, grok, muse, opencode |

All seven lanes in the scanned `agent2mind` checkout and in this worktree already
have capabilities. `bestindo`, `smartlib`, and `smartlib-landing-page` have no
fleet.json; they are missing fleet configuration, not undeclared existing lanes.
This is declaration presence only, not proof of readiness or suitability. No other
project files were changed; other accounts/roots were not scanned.

P-L4 verification: `node --test test/context.test.mjs` passed **23/23**;
`npm test` passed **807/807**, zero failures/cancellations. Both ran with
`PATH=/usr/bin:/bin` and execution permissions for subprocess/HTTP fixtures;
the initial restricted run hit `spawnSync git EPERM` in an existing git fixture.
`git diff --check` passed; package.json has no lint script. Only the eight files
in the brief changed; no package-lock.json change. Skill used:
`superpowers:verification-before-completion` (installed SKILL.md), with evidence
from these commands. These are worker self-checks; independent review and final
integration remain with the lead.


## 2026-11-21 — providers-tooling-foundation and P5 documentation

The landed foundation stack comprises P1 registry domain, P1b capability freshness,
P2 pure adapters, P3 provider plan/apply/verify, P3b independent reviewer gate,
P3c evidence shortlist, P4a Providers/start overview, P4b-core tool catalog and
P4b-ui Tooling gallery, P10a pluggable assessor and P10b MAI Decision 1.1.
P9a supplies the geography source/privacy study; P9b adds the cached inline SVG
map (`1326e04` and `9abf34b` respectively). These are the completed slices of the
P1–P10b plan, not a claim that every numbered follow-up shipped: P6 target setup
and P10d Arena remain outside this task. P5 updates README/GUIDE and adds repeated
migration/registry regression coverage in `test/migration.test.mjs`, merged into
`main` on `/home/orca/projects/agent2mind` alongside the P9a/P9b/P5 briefs and
routing-log rows.

Five retrospective independent reviews are recorded in `46df2ca` and
`tasks/ROUTING-LOG.md`: P4b-core, P4b-ui, P1b, P3b and P3c, all accepted by agy
(`gemini-4-argon`) with zero blocking findings; nonblocking counts are 3, 2, 3,
3 and 2. Their recorded focused verification counts are 9/9, 38/38, 23/23,
22/22 and 29/29 respectively. Earlier full-suite evidence includes P10a 651/651
and P10b 656/656. These are historical reports, not P5 rerun counts.

The main reconciliation merge is `b5c0ce6`: its actual direction is **main into
feat/providers-tooling-foundation**, with parents `46df2ca` and `7414232`.
At P5 inspection, `/home/orca/projects/agent2mind` is on main at `9abf34b`,
the same base revision as this P5 worktree; both report package version `0.1.0`.
The Orca checkout has untracked `docs/agents/LADDER.md` and P5/P9a/P9b task briefs,
which were left in place. `/home/mlk/projects/agent2mind` separately reports
`c1266f1`; it is not revision-aligned. No other checkout, branch or running
service was changed by P5. Publishing these documentation changes to main and
refreshing the running service are integration work for the lead.

Migration coverage uses the actual exported `migrateBindings` helper (called
`migrateStrategyBindings` in the brief): legacy provider/default/fallback/model
fields migrate without mutating the input; repeated migration and registry saves
retain unique `(agent, target)` pairs and stable plans; explicit native/provider
bindings survive; two temporary checkout/target fixtures retain strategy schema 1
and registry version 1 while resolving only their own homes. These fixtures prove
target isolation, not deployment or live credential access.

P5 verification: `node --test test/migration.test.mjs` passed; direct execution
(`node test/migration.test.mjs`) reports all 4 cases passing. Full suite:
`PATH=/usr/bin:/bin npm test` passed **789/789**, zero failures/cancellations,
using system Node v22.23.4 with execution permissions for local HTTP servers.
The restricted sandbox run could not bind localhost; the first unsandboxed run
with the interactive agent PATH timed out the existing provider HTTP test
(788 pass, 1 cancelled). With the standard system PATH that test passed 41/41
and the full suite passed as above. `node --check test/migration.test.mjs` and
`git diff --check` passed; package.json defines no lint script. No production
code, generated marker blocks or package-lock.json changed. Independent P5
review/final integration remains with the lead; this worker's checks are self-review.


_2026-11-17, map toolbar icons: the four View buttons (Readable view, Fit all, Focus, Reset) now
carry 12px stroke icons in the existing `tool-icon` style plus the styled `data-tip` tooltip
instead of a native `title`, matching the Layout/Display/Presentation groups (`public/index.html`).
Icons inherit `currentColor` and tooltips use theme variables, so both themes recolor them with no
extra rules. Mirrored by hand to the Orca plugin's vendored copy (the vendor script was not
re-run). Verified: `node --test` 605/605 (1 new test in `test/architecture-view.test.mjs`)._

_2026-11-16, compact Orca command center + leadership cast: calm motion budgets (packet 1000–1500ms, sender 320ms, recipient 650ms, settle 1100ms — `public/arch-motion.js`), a native Web Animations API reaction fallback so one-shot character reactions work inside the Orca frame where the GSAP CDN is stripped, plus a reaction stop when data goes stale (`public/agent-character.js`); three original leadership portraits — tuxedo Orchestrator, professor Hermes, professor JEV — registered outside the worker archetype pool so worker identities never shift (`public/character-art.js`); an evidence-bound pose and caption engine where JEV stays on-demand-only and unknown data desaturates instead of performing work (`public/command-characters.js`); the portraits wired into the orchestrator container with `execPaintCommandCharacters` and a ~4s one-event process caption (`public/app.js`); and an Orca-only compact stylesheet scoped to `body.a2m-orca` — set by the plugin bridge, keeping task/model/state text visible and restoring the model row the character view hides (`public/compact-panel.css`, `public/index.html`). Recorded under Orchestrator exception `compact-character-command` (no lanes assigned in `docs/agents/fleet.json`; operator approved this scope and implementation in session). Verified: focused suites 71/71 (`arch-motion`, `agent-character`, `command-characters`, `architecture-view`); full `npm test` 612/612; `git diff --check` clean. Independent review remains pending — no review lane is assigned, so tests and self-review are not counted as that requirement. The Orca-side bridge flag and re-vendored panel land in the agent2mind-orca repository. Static `public/` files need a hard reload, not a service restart._

_2026-11-14, playful character choreography: the operator selected playful/game-like motion, delivered
as controlled 2.5D rather than a new 3D engine. Working robots now use multi-phase anticipation,
squash-and-stretch, overshoot and landing follow-through; five archetypes have distinct bounded
lift/tilt/squash signatures, thrusters answer the body loop, queued poses and pass/orb props have
secondary motion, and GSAP acknowledgment/success/fault/wind-down reactions use short multi-stage
timelines on the separate `.char-react` wrapper (`public/style.css`, `public/agent-character.js`).
Task-state mapping and category ownership are unchanged; no dependencies, artwork format, panel
geometry or store writes changed. Recorded under Orchestrator exception (`character-playful-motion`;
no assigned implementation or review lanes). Verified: focused tests 52/52 (2 new assertions in
`test/architecture-view.test.mjs`); all tests readable by this account 577/577; `git diff --check`
clean; headless-Chromium matrix 10/10 covering real Character demo running/non-running states,
changing transforms, all 7 activities × all 5 archetypes, unchanged geometry, 4 reactions + replay
suppression, motion-off/reduced-motion/static/offscreen pause and zero browser exceptions. Evidence:
`/tmp/a2m-playful-matrix.json` and `/tmp/a2m-playful-working.png`. Full `npm test` cannot complete
in this account because seven unrelated pre-existing test files are mode 600 owned by mlk and return
EACCES (`bind-model`, `cline-provider`, `coordinators`, `dispatch-patch`, `kimi-config`,
`picker-provider`, `plan-route`); rerun as mlk for the complete suite. **Independent review remains
pending**; self-review and browser checks are not counted as independent review. Static `public/`
files need a hard reload, not a service restart._

_2026-11-14, capability-based implementation + independent review policy: the canonical policy now
requires risk/capability classification before cost optimization, exact external-evidence provenance,
a separate eligible reviewer session/task reserved in the dependency graph, risk-scaled review depth,
evidence-based review briefs with exact base/head revisions and actual test results, bounded correction
tasks, revision-specific re-review, evidence-based disagreement resolution, and review-outcome tracking.
Updated the generated orchestrator/pointer contracts, root AGENTS/CLAUDE, scaffold and root brief
templates, Hermes runtime instruction source, README/GUIDE/HERMES, and policy/scaffold regression tests.
Recorded as `capability-review-policy` under Orchestrator exception (no assigned lanes); JEV returned
`escalate` (p=0.45) and the operator explicitly authorized proceeding. Verified: focused policy/scaffold
tests 12/12; `npm test` 602/602; `git diff --check` clean. **Independent review remains pending** —
no review lane is assigned here, so self-review and tests are not being counted as that requirement.
The backend does not automatically create reviewer sessions or review-quality metrics; this change is
the policy/template/runtime contract, not new scheduler enforcement. Hermes injector dry-run reports
10 additions / 83 already present / 0 superseded; the mlk profile has not been applied or restarted.
Other managed project copies have not been refreshed._

_2026-11-14, character working-state animations repaired + task-true motion: every working loop
was silently dropped because `--char-var-dur` carried an `s` unit inside `calc(Xs * var(...))`
(invalid CSS), so all seven working activities rendered frozen — proven in headless Chromium
(working/* matrix: zero animations before, full loops after, variant-scaled durations correct).
`--char-var-dur` is now unitless (`public/style.css`); positioned accessories were wrapped so the
animated `char-acc-*` class sits on an inner group without a `transform` attribute
(`public/character-art.js`), which keeps the doc/link/desktop/keyboard/notebook/tool props in
place (rect drift ≤2px, animation amplitude only). Added twelve task-true loops: eye blink,
beacon glow, code flicker (staggered), keyboard march (seamless dash period), screen glow,
notebook bob, doc float + line shimmer, link pulse, pass pop, tool bob, beam shimmer and
platform pulse; the paused/static/motion-off/reduced-motion kill-switches now cover the
`.char-stage:after` beam pseudo-element too. Recorded under Orchestrator exception
(`character-animation-fix`; no lanes assigned). Verified: `node --test` 601/601 (4 new
assertions in `test/architecture-view.test.mjs`); headless-Chromium CDP animation matrix +
working-state screenshots. Note: /home filled to 100% twice during this work (Docker/containerd
share the volume); only regenerable npm cache was cleared, the operator should prune Docker._

_2026-11-14, plan-first preparation and dispatch: added `src/plan.mjs` (stable plan id + integer
revision; Clarifying → Planning → Draft → Validating → Decision review → Ready → Authorized →
Executing → Verifying → Accepted, plus Needs revision/Blocked/Cancelled; Hermes validation for brief
completeness, cycles, file conflicts, fleet lanes, capacity, permissions, verification and prior
failure evidence; blocking/advisory findings; JEV assessment tracked separately; explicit
per-revision authorization; one dispatch gate; amendment isolation; failure return; cancellation;
skill-use records). `src/assessment.mjs` now calls the plan gate before Hermes dispatches and refuses
draft/stale/cancelled revisions, missing required assessments and duplicate dispatch; `src/delegation.mjs`
separates preparation (inspect/clarify/plan/define/brief, including bounded investigations with scope +
budget + deliverable) from production implementation. Added `workplan` CLI actions, plan coordination
events and `/api/plans`, plan state + revision + findings + authorization in the dashboard inspector,
and managed-section policy generation that preserves project-specific constraints. Updated the
canonical policy, the generated orchestrator/pointer contracts, the Hermes runtime instructions,
README/GUIDE, and added `test/plan.test.mjs` plus an assessment plan-gate integration test. Distributed the canonical policy and
pointer blocks to the 12 managed projects found in the scan with `policy --all --yes --refresh`
(`altrovis-website` is not on disk); Bedool-specific Flutter/Rive constraints were written into its
project-specific section and survive a refresh. The mlk Hermes profile received the plan-first runtime
rules and the old standard-flow line was superseded (600 backup); the orca profile is not readable from mlk. Verified: `npm test` 597/597._

_2026-11-14, Architecture Character view + frameless holo-workstation props: added optional 2.5D SVG
Character view for worker panels on the Architecture map (`public/agent-character.js`,
`public/character-art.js`) plus real task category mapping (`categoryFor` in `src/live-state.mjs` and
`src/runs.mjs`, threaded through `public/live-store.js`, `public/exec-model.js`, and `tasks/TEMPLATE.md`).
Each worker maps deterministically via FNV-1a (`archetypeFor`) to one of five original robot archetypes
(`orbital-drone`, `rounded-explorer`, `geometric-sentinel`, `floating-prism`, `compact-assistant`) with
both full and `-flat` overview silhouettes, provider badge from `public/logos.js` (or
`#char-badge-neutral`), per-agent (`[data-char-toggle]`) and tri-state global (`[data-char-all]`)
toggles persisted in `localStorage` (`a2m-characters/v1`), and an open frameless holo-workstation layout
with 2.5D keyboard, desktop monitor, and notebook accessories plus task-type HUD telemetry (`CODE // IMPL`,
`SCAN // RESEARCH`, `TEST // VERIFY`, `AUDIT // REVIEW`, `DOCS // SCRIBE`, `SYNC // INTEGRATE`).
CSS keyframes animate inner `.char-part-*` / `.char-acc-*` SVG groups while GSAP drives one-shot
transition reactions (`acknowledge`, `success`, `fault`, `wind-down`) on `.char-react` after a 250ms
burst debounce. Offscreen/hidden panels pause via `IntersectionObserver` + `visibilitychange`; a 2s
frame-time sampler (`perfVerdict`) degrades to `data-char-motion="static"` with `#arch-char-perf-note`
when median frame time exceeds 24ms. Added `SCENARIOS.characters` ("Character demo") and
`syntheticCharacterFleet(60)` in `public/exec-model.js`, plus captured stills and WebM in
`docs/screenshots/character-demo-*.png` and `docs/screenshots/character-demo.webm`. Recorded under
operator-authorised Orchestrator exception (`character-view`). Verified: `npm test` 575/575; headless
Chromium (`mlk-server` Linux, Node v22.x) 15/15 browser checklist pass, outer panel geometry locked at
`304×195px` in both views (`edgesEqual: true`), real 12-panel fleet median frame time `16.7ms`
(`verdict: ok`), 60-agent synthetic fleet under software headless rendering `150ms` (`verdict: reduce`,
triggers static fallback)._

_2026-11-13, Claude Code session monitor: `src/claude-hooks.mjs` ingests Claude Code hook payloads
(`POST /api/hooks/claude`), keeps one in-memory record per session (event, tool name, short target —
never prompt text, tool input or output; asserted in `test/claude-hooks.test.mjs`) and attaches the
summary to the live coordination record, so the Orchestrator panel shows each session as
working / waiting / idle / unknown / ended. `plugin/agent2mind-monitor/` holds the hook script and a
plugin manifest; `node src/cli.mjs claude-hooks` installs the hooks into a project or globally
(dry run by default, backup, idempotent, removable). Verified on Windows with the real hook script
against a running dashboard using hand-written payloads; not yet verified with a real Claude Code
session or through a plugin marketplace install, and hooks are not installed anywhere yet._

_2026-11-13, state-driven effects layer + three fixes: `public/arch-fx.js` observes `#arch-world`
and turns real changes into feedback — a value that changed gets a short highlight, an agent whose
execution state moved gets a ring and a ripple in the state's token color, packet arrivals and
settles ripple at the recipient, and an ambient field behind the map paces with the number of
working agents and freezes grey when the source is stale or disconnected. It never writes text or
state (asserted in `test/arch-fx.test.mjs`); motion off, reduced motion and a paused map get a
static mark or nothing. Packets gained a comet tail (`arch-motion.js`). Fixed: (1) `execCollab`
read an undefined `raw`, so every Hermes↔JEV exchange threw and dropped that frame's effects;
(2) the page-level status pill kept "Connecting…" after the first live snapshot; (3) `paths.mjs`
built `ROOT` from a URL pathname, which is `C:\C:\…` on Windows and made 40 test files fail to
load. Operator contract: no lanes are assigned in `docs/agents/fleet.json` and the agent2mind MCP
was unreachable, so this was a recorded Orchestrator exception with `JEV: unavailable`.
Verified: `npm test` on Windows 508 pass / 25 fail — the 25 are POSIX-only expectations (mode 600,
`/` separators, LF) that predate this change; run `npm test` on mlk-server before merging._

_2026-11-13, map hint pinned to the visible corner: the pill and corner marks were
`position:absolute` children of the scrolling `.map-viewport`, so they rode with the
content (measured in headless Chromium: 400px of scroll moved the pill 400px) and
landed on top of agent cards. They now live in a non-scrolling `.map-frame` wrapper,
measured `moved=0` for the same scroll, with fullscreen flex rules retargeted to the
frame. Covered by the viewport-overlay structural test. Verified: `npm test` 525/525._

_2026-11-13, map hint reads as themed UI: the "Drag to pan · Scroll to move …" pill
used low-contrast glass styling with no dismiss control, so its reappearance after the
6s fade looked like a rendering bug. It now uses solid theme tokens (`--surface`,
`--line-strong`, `--ink`), carries a "Tips" label and a × close button (`data-arch-hint-close`,
`pointer-events: auto` while the pill itself stays click-through), persists dismissal in
`localStorage` (`a2m-map-hint`), and restores via a "Tips" toggle (`data-arch-hint`) in the
Display toolbar group. Covered by the new `architecture-view` test. Verified: `npm test`
524/524._

_2026-11-12, Hermes fleet distribution & specialist routing: fixed six causes that made Hermes and
`recommend_model` repeatedly privilege `codex` over other registered fleet lanes. Expanded
`data/routing-policy.json` (and added `review` to `src/ladder.mjs`) so all registered workers
(`goose`, `dsh`, `opencode`, `agy`, `pi`, `grok`, `muse`, `kimi`, `codebuddy`, `qwen`, `cline`) have
matching task rules. In `src/capabilities.mjs`, profile-managed models (`flag: ""` on `dsh`) and
bound `strategy.agents[].providerModels` are now marked `verified` and `available`, negative
OpenRouter sentinel prices (`-1000000` on `openrouter/auto`) are sanitized to `null`, and `scoreRow`
prioritizes the agent's configured `currentModel` / project `fleetModel`, specialist lane fit,
untested/under-utilized lanes (`usedHere: false`), and healthy token headroom while penalizing heavy
dispatch concentration. `mcp/capabilities.mjs` (`recommend_model` and `fleet_capabilities`) now scopes
recommendations to `projectRoot` / `project` and exposes `checks.unusedAssignedLanes` and
`checks.eligibleByTask`. In `src/assessment.mjs`, `localEligibility` ranks with `lanes: fleet.lanes`
and treats lanes with an active `dispatched` task in the project as `busy: true` so parallel tasks
spread across idle workers. Updated `docs/hermes-supervisor-instructions.txt`, `src/orchestrator.mjs`,
`docs/orchestration-policy.md`, `AGENTS.md`, `CLAUDE.md`, and `src/service.mjs` (`includesHermes` /
`needsDaemonReload`). Reinstalled `/etc/systemd/system/agent2mind-restart.service`, ran
`daemon-reload`, and restarted both `agent2mind.service` and `hermes-gateway.service`. Verified:
`npm test` 523/523._

_2026-11-12, qwen provider binding: Qwen Code now has a provider adapter, so it appears in Agent
bindings (the table is built from `ADAPTERS`, not from the roster). Verified support is the
OpenAI-compatible set (`native`, `openai`, `custom-openai`, `openrouter`, `opencode-go`, `sumopod`);
Azure and Anthropic are refused because their auth paths were not tested on Qwen Code 0.26.1.
`providerEnv` maps any of those kinds to the one triple Qwen reads — `OPENAI_API_KEY`,
`OPENAI_BASE_URL`, `OPENAI_MODEL` — and there is no settings writer, so Apply writes env only and
reports `~/.qwen/settings.json` as manual. Covered by `test/qwen-provider.test.mjs`. Verified:
`npm test` 521/521. Still dispatch-unsupported (no `agent-dispatch` branch); restart the service to
load the adapter._

_2026-11-12, provider endpoint prefill: a kind with a fixed base URL (OpenAI, OpenRouter, Anthropic,
OpenCode Go, SumoPod) now writes that URL into the endpoint field on kind change and on Tab-out of
an empty field, instead of leaving a placeholder-looking default that submit rejected. Azure's
`<resource>` template and the custom-gateway example have no `endpointDefault` and stay
placeholders, so a template can never be saved as an endpoint. The default lives in
`src/provider-kinds.mjs`, reaches the client through the existing `/api/providers` `kinds` payload,
and is covered by `test/providers-go-sumopod.test.mjs` plus the form-controls assertion. Verified:
`npm test` 517/517._

_2026-11-12, Qwen Code detected: `qwen` (Qwen Code 0.26.1, installed under mlk's nvm) is now in
`DISCOVERABLE` with a `HEADLESS.qwen` contract (`qwen --approval-mode yolo "$prompt"`) and a
launcher at `.agents/bin/qwen`, so the orca service resolves it without inheriting mlk's PATH.
`data/agents.json` gained the roster row (mode-600 backup
`agents.json.agent2mind.bak.2026-11-12T06-05-29-555Z`), taking the roster from 11 to 12; after
`sudo systemctl restart agent2mind` the Fleet shows qwen **ready · dispatch unsupported**. No
dispatcher branch yet: `/usr/local/bin/agent-dispatch` has no `qwen)` case, so `dispatchable: false`
is the honest state. Discovery stayed a curated allowlist — Freebuff and MiniMax Code were removed
from it, so qwen is the only non-default CLI it can offer (and it is skipped once rostered); unknown
binaries on PATH are never probed. The separate `qwencloud` from `@qwencloud/qwencloud-cli` is
QwenCloud's account/model CLI, not a coding agent, and stays out of discovery. Verified: `npm test`
515/515; `scanAgents()` under a service-like PATH/HOME resolves
`/home/mlk/projects/agent2mind/.agents/bin/qwen` and probes `--model`/0.26.1. Not verified live as
orca: needs the restart._

_2026-11-12, dashboard admin actions: Service modal → **Hermes admin actions** (audit, preview/apply
instructions, restart gateway) run as the dashboard account — orca under systemd — so the orca
profile can be updated without a shell or sudo. Allowlisted ids only; confirm + single-use preview
token for writes; logged to `admin-actions.jsonl`. Verified: `npm test` 508/508; API guards and a
headless-Chromium render against a throwaway mlk loopback instance (read actions only). Not verified
live as orca: needs `sudo systemctl restart agent2mind` first (the running service predates the
endpoints). The mlk profile already has the instructions (applied 2026-11-12, gateway restarted, 12
agent2mind tools). Reinstall the restart trigger from the modal once to drop the stray unit lines.
Merged to `main` 2026-11-12 (`834266b`); branch deleted. Next for the operator: restart agent2mind,
hard-reload `:7317`, then Service → Hermes admin actions: Audit → Preview → Apply → Restart Hermes
gateway → Audit (expect 62/62 policy lines and assessment tools for orca)._

_2026-11-11, Hermes proactive assessment: one authorized task package now drives
ack → local eligibility → external evidence → interpretation → JEV/policy → dispatch-or-blocker →
report, persisted in `assessments.jsonl` and published as coordination events
(`src/assessment.mjs`, `src/model-evidence.mjs`, MCP `assessment_*`, `node src/cli.mjs hermes …`,
service supervisor, inspector “Latest Hermes assessment”). modelgrep no longer equates a search hit
with the requested model. Live-verified as `mlk` against sapa-bnn with `dispatch: false`: real AA
catalog (734 entries, 4 pages, free tier 100→90 calls), all three candidates `config-unverified`
(lanes declare no effort), modelgrep down (502/timeout → unavailable), real JEV **escalate** (p≈0.37)
→ held for the Orchestrator; duplicate submit returned the existing job; a second task reused the
cached catalog (quota unchanged); agent2mind (no lanes) blocked. Not live-verified: an actual
dispatch (needs an explicit go-ahead), the orca profile/gateway (unreadable from mlk), restart of a
real runner. Merged to `main` 2026-11-12 (`ae41d97`, branch deleted). Pending, in order:
(1) `sudo systemctl restart agent2mind` so the service starts the assessment supervisor;
(2) `node tools/hermes-instructions.mjs --config <profile>/config.yaml --file docs/hermes-supervisor-instructions.txt`
dry run, then `--apply` — the mlk profile has only 4 old lines (2 superseded, 62 to add); the orca
profile needs `sudo -u orca -H …` and was never audited (`sudo -u orca -H node src/cli.mjs hermes runtime`);
(3) restart each Hermes gateway (mlk's registered only 5 agent2mind tools); (4) save the AA key for
orca via the dashboard Spend → Artificial Analysis → Test & save if `hermes runtime` shows none;
(5) a first real dispatch needs an explicit go-ahead. Lanes that should match an AA entry must
declare their reasoning effort in fleet.json flags, otherwise evidence stays `config-unverified`.
Verified: `npm test` 502/502._

_2026-11-11, SumoPod endpoint: the registered `sumopod` provider had
`endpoint: https://ai.sumopod.com` (no `/v1`), so Cline's `providers.json`,
`SUMOPOD_BASE_URL` and model discovery would have called the wrong path. The registry now
canonicalizes an origin-only first-party endpoint to the kind's versioned path on write and read;
the stored entry is `https://ai.sumopod.com/v1`. Cline writes
`baseUrl: https://ai.sumopod.com/v1` with the bound model (currently
`deepseek-v4.1-flash-1017`), and discovery hits `/v1/models`. A custom host is untouched. Also
verified against the installed Cline 3.0.74: its own `cline auth -p openai-native …` writes the same
`providers.openai-native.settings` shape (`provider`, `apiKey`, `model`, `baseUrl`), checked in an
isolated `--data-dir` run so the real profile was not touched. Verified: `npm test` 478/478._

_2026-11-11, per-project concurrency: `strategy.policy.maxConcurrent` is now an optional fleet-wide
throttle and `null` means **no ceiling** (the default). The fleet/roster plus the project assignment
are the bound. Every generated `docs/agents/fleet.json` records the project's effective limit — all
assigned lanes that are ready and dispatchable, or the lower of that and a numeric throttle — plus
`policy.maxConcurrentCeiling` (`null` when there is none). The three registrations stay separate: the
fleet/roster is the registered agents and their mechanism facts, a project records which of them it
needs, and tooling (RTK, jCodeMunch, TokenEconomizer) is a third-party per-project registration that
is never an agent lane. An empty project assignment is zero lanes, not the enabled roster:
`fleetJson()`/`laneBlock()` no longer expand it, the generated table says “no lanes assigned”, and the
effective limit is `0` (never read as unlimited). agent2mind itself has no assigned lanes, so its
fleet advertises 0 with no ceiling. `fleet_capabilities` exposes both numbers per project, and the
orchestrator/Hermes instructions carry the rule. Verified: `npm test` 477/477. Remaining: restart the
service so the running dashboard loads the new generator, then **Preview plan → Apply** as `orca` to
regenerate the assigned project fleets — sapa-bnn should become 10 (all dispatchable assigned lanes)
and sim-koreksi 6. The `mlk` checkout cannot write those sibling project directories (read-only
here), so their fleets still say 3 until that Apply runs._

_2026-11-11, light-theme readability polish (dark preserved): the map keeps its layout, agent
colors, execution behavior and animations; all visual changes are light-scoped tokens or
`html[data-theme="light"]` overrides. Canvas grid reduced to a whisper (`--map-grid` .05→.022,
`--body-grid` .035→.02), agent cards are white with identity kept on the icon tile, accent strip
and dot, and inactive routes are thin dotted (assignment) / solid (result) lines without glow —
emphasis returns only on selection, focus or real execution. Essential text is larger (agent name
15px, status chip 9.5px, task/strip 12–12.5px, legend/hints 10px) and `--faint`/`--edge-label`
darkened to #46536A (7.8:1 on white). Separately fixed a real state inconsistency the polish
exposed: capacity evidence is fleet-wide (machine processes + worktrees) but rendered as
project-local task text, an indeterminate bar and permanent `is-live` route animation beside an
Idle header. Project-map cards now label the guess "· fleet-wide", fresh live data supersedes the
guess line/bar (`execCapacitySuperseded`/`execIdleLine`), and edge liveness follows the in-scope
run summary. Verified: `npm test` 474/474 (2 new regression tests), headless Chromium matrix
(idle/working/waiting/failed/history, selection + drawer open/closed, sim mid-run and end-state,
reduced motion + Motion off, 125% zoom, Readable framing with orchestrator at 36px, keyboard pan
preserved across live ticks), and a pixel diff showing dark before/after identical except sync
timestamps (332px, 0.02%). Before/after at
`docs/screenshots/light-readability-{before,after}.png` plus `-dark-` pair. Pre-existing,
untouched: Orca source reads Disconnected/stale on this host (identical on the clean tree), and
the context toolbar crowds at 125% zoom._

_2026-11-11, live execution synchronization: the Architecture view now reads one authoritative,
revisioned execution state instead of each panel polling its own guess. `src/live-state.mjs` normalizes
agent-dispatch worktrees and read-only Orca snapshots into a canonical lifecycle (`queued` →
`verifying_assignment` → `dispatching` → `running` → `waiting`/`blocked` → `verifying` →
`awaiting_review`/`awaiting_orchestrator`/`awaiting_human` → `completed`/`failed`/`cancelled`;
unknown stays unknown), with stable task/attempt/agent ids, separate availability/execution/connection
facts, attempt history, review state and counts derived from the same records. A server feed (`seq` +
`revision` + `bootId`) is exposed at `/api/live/state` (incremental `since`) and `/api/live/stream`
(SSE, snapshot-before-patch, 15 s heartbeat); the existing 3–4 s polling path is preserved only as a
compatibility fallback, otherwise incremental polling is 1.5 s active / 4 s idle / 10 s hidden with
backoff to 20 s; worker and coordination sources are read every 1 s (dispatch) or 2 s (Orca).
The dispatch feed also carries **interactive sessions** (`src/agent-sessions.mjs`): agent CLIs
(and `claude`) running in a terminal outside agent-dispatch/Orca runs, found in `/proc`, mapped to a
project by cwd, alive ≥ 10 s, `running` while their CPU rate is ≥ 4 ticks/s over 3 s (8 s grace),
else `waiting`. Running → waiting emits a `return`, so the globe shows inference and a response. A
dispatch run still marked `running` with no process in its worktree (agent-dispatch writes no pid) is
shown `waiting`, not working. The stream stays open while either the Architecture tab or the
Dashboard globe is visible. `public/live-store.js` is the single browser store: duplicate/stale seq is ignored, a
gap forces a fresh snapshot, late previous-attempt updates cannot overwrite the current attempt, and a
snapshot/reconnect produces no per-task animation backlog. The connection pill shows connected,
reconnecting, stale or disconnected plus last successful sync; stale state is retained and labelled,
working animations stop, and agent execution becomes unknown rather than idle/completed. Counts, run
line, review gate, current-task list, inspector, timeline and the source-level lifecycle labels all
read that store; a completed exit remains unaccepted until review. See `docs/LIVE-SYNC.md`.
Project sweeps are no longer a sapa-bnn-only command. `src/sweeps.mjs` + `node src/cli.mjs sweeps`
plan a named Hermes cron job per project from a readable project-local `docs/agents/SWEEP.md` (fallback
`/srv/orca/briefs/<project>/sweep.md`), print the exact create/pause commands, and create persistent
jobs only with an explicit `--apply --yes`. `docs/SWEEP-BRIEF-TEMPLATE.md` and
`docs/SWEEP-SCHEDULE.md` cover the brief, gateway-account readability, load/overlap and restart
behavior. Coordination is now separate from worker execution: `src/coordination.mjs` records
objective/acknowledgment/JEV-request-result/assignment/dispatch/result events with a stable
correlation + handoff id before any task exists. The same live feed carries them, the Hermes/JEV
panels derive **Awaiting Hermes acknowledgment / Coordinating / Checking / returned / Not observed**
from those records (never from dashboard plan/apply state or a silent Standby), and snapshots do not
replay their animations. `src/jev.mjs` publishes real checks, `bin/agent-project` publishes the
dispatch request and acknowledgment, the CLI `assign` publishes assignment decisions, and MCP exposes
`coordination_record`, `coordination_state` and `coordination_inbox`. A backend supervisor runs at
boot every 30 s, independent of browser subscriptions, and records deduplicated overdue-ack, overdue
JEV-result, overdue-dispatch-ack and open-decision notifications to the coordination log/inbox and
`/api/coordination`. `planRecovery()` now requires an explicit Orchestrator decision for reassignment,
decomposition and escalation.
Verified with `npm test` (472/472), `node tools/live-demo.mjs` over CDP (19 steps, screenshots and
`transcript.json` under `docs/screenshots/live-demo/`: objective sent → Hermes ack → JEV checking →
JEV returned, assignment verification, dispatching, running, waiting, verifying, awaiting review,
dispatch acknowledgment, task detail, result reported, backend kill/restart, reconnect, completion,
fleet and simulator), and a hard-reload-free browser run. The service needs a restart to serve the new
`/api/live/*` routes; `public/` changes are read per request._

_2026-11-10, compact coordination + docked drawer: the Orchestrator container is a ~181px
three-row summary (was 342px) with independent per-component Expand, Details actions and a
Collapse-all; selection no longer opens the drawer or moves the viewport. The inspector docks
as a real 368px column (bottom sheet on narrow screens) with summary-first collapsible
sections; it now owns the plan-model, Generator, Apply and Deploy controls. Fit-all math uses
the visible canvas rect; column re-choice happens only on project/mode/arrangement changes and
pinned-fit resizes. Also fixed a real bug: the tab-bar click handler matched `body[data-tab]`
and rebuilt the whole map on every click — now scoped to `#tabs`, with a regression test.
Verified in headless Chromium across all nine scenarios; before/after at
`docs/screenshots/arch-compact-{before,after}-{closed,open}.png` plus `-expanded`. `npm test`
passes 416/416._

_2026-11-10, project picker: replaced the native datalist input with a one-click command-style
picker — trigger button with status dot, search field, and one row per map (state dot, lanes,
dispatches, checked flag, OPEN marker), with Arrow/Enter/Esc/Home/End keyboard control, outside-
click and mutual-exclusion with the other dropdowns, and per-project viewport memory unchanged.
Verified in headless Chromium (filter, keyboard, mouse, Esc/outside dismiss, selection preserved).
Shot at `docs/screenshots/arch-project-picker.png`. `npm test` passes 410/410._

_2026-11-10, Architecture workspace redesign: the orchestration map is now the main surface —
compact header + sliding tab indicator, one project/context toolbar (searchable selector, status,
Live/Simulator, single consolidated Refresh), and a tall canvas (measured 208px from the top,
70% of a 1855×915 viewport, 100% readable zoom) with the inspector as an overlay details drawer.
New view controls: **Read** (default), **Fit all**, **Focus** (keys R/0/C, Reset = readable
default); Auto arrangement picks the widest columns fitting at full size (`chooseReadableLayout`,
tested); compact panels by default with lists in the drawer; per-project viewport+selection memory;
quiet-routes toggle as **All routes**; motion preference persists only on explicit toggle so fresh
visits honor OS reduced-motion. Verified in headless Chromium: dark/light/mobile/200%-zoom-proxy/
simulator/drawer/sheet/reduced-motion, theme switch preserves viewport+selection. Before/after at
`docs/screenshots/arch-workspace-{before,dark,light,mobile}.png`. `npm test` passes 409/409._

_2026-11-10, Orchestrator-owned recovery policy: rewrote `docs/hermes-supervisor-instructions.txt` as
the runtime rule set for the Orchestrator decision → Hermes/JEV assignment verification → dispatch →
evidence → Orchestrator acceptance flow. A confirmed failure now stops at **Awaiting Orchestrator
decision**; Hermes may recommend, but must not retry, reassign, broaden permissions or weaken
acceptance criteria on its own. Added the decision package, assignment-assessment record, HIL
escalation, resume path, truthful display states and communication rules. Updated
`docs/orchestration-policy.md`, the `src/orchestrator.mjs` contract (regenerated into root `AGENTS.md`
and `CLAUDE.md`), `src/policy.mjs`, `docs/HERMES.md`, `README.md` and `GUIDE.md`. 8 tests in
`test/orchestration-policy.test.mjs`; `npm test` passes 408/408. Backend enforcement
(`planRecovery`, the dashboard display states) remains open by design: the prompt is the runtime rule,
and the policy says so rather than claiming the backend already enforces it._

_2026-11-10, Hermes supervision prompt: added `docs/hermes-supervisor-instructions.txt` (21 runtime
behaviour rules distilled from the Orca proactive-supervision task) and
`tools/hermes-instructions.mjs`, an idempotent injector for `agent.coding_instructions`. It edits only
that YAML list, refuses an unexpected profile shape, dry-runs by default, and writes a 600 backup.
The task's backend parts (reconciliation timers, fleet validator, report delivery, UI activity states,
tests) remain implementation work; the prompt alone does not create them. 4 tests in
`test/hermes-instructions.test.mjs`. The orca profile turned out to have no `agent.coding_instructions` list, so the tool gained an opt-in `--create-key` that inserts the list inside the existing `agent:` block (it still refuses without the flag). `npm test` passes 394/394._

_2026-11-10, provider bindings now set the model: `bindProvider` wrote only `providerModels`, so a
Cline → SumoPod bind saved the provider but left `agent.model` (and therefore the card, lane and
`--model` flag) empty. It now records the bound model in `agent.model` too — OpenCode keeps its
`<provider>/<model>` form — and the current Cline binding was re-saved as
`sumopod / deepseek-v4.1-flash:netra`. A generated lane would now carry the model; however no project
assigns Cline yet, so `fleet.json` has no cline lane to show. 3 tests in `test/bind-model.test.mjs`;
`npm test` passes 389/389._

_2026-11-10, provider in the Fleet picker: the model modal now carries a **Provider** row. It lists
`native` plus only providers whose `adapters` include that agent, shows `no key` when the vault entry
is missing, and switches the model list to that provider’s models. Choosing a model under a provider
calls the existing `POST /api/providers` `{action:"bind"}` and reloads; `native` keeps the old
strategy save. No backend change — `providerState` already exposed `adapters` and
`credential.found`. 3 tests in `test/picker-provider.test.mjs`; `npm test` passes 386/386._

_2026-11-10, Cline provider binding: Cline 3.0.74 (shared `.agents/bin/cline`) was already rostered
but `dispatchable: false`. Added a cline adapter: provider kinds map to Cline ids (`openai`,
`openai-native` for OpenAI-compatible kinds, `openrouter`, `anthropic`), a binding writes
`~/.cline/data/settings/providers.json` and **preserves** the `apiKey` stored by `cline auth`,
`providerFlags` adds `-P <id>`, and `providerEnv` exports the env key Cline reads. A validated
dispatcher copy with both kimi and cline lives at `.agents/bin/agent-dispatch-cline`
(`node tools/patch-dispatcher.mjs --agent cline …`); the shared install is still the operator's sudo
step, so the roster stays `dispatchable: false` until it runs. `docs/CLINE.md` has the mapping,
auth-once commands and install sequence. 6 tests added (5 adapter + 1 patch); `npm test` passes
383/383._

_2026-11-10, OpenCode Go + SumoPod: two OpenAI-compatible provider kinds were added —
`opencode-go` and `sumopod` in `src/provider-kinds.mjs`, with default base URLs, env keys
(`OPENCODE_GO_API_KEY`, `SUMOPOD_API_KEY`), discovery URLs and Goose ids. OpenCode Go’s public
`/inference/go/v1/models` returns 31 ids; the gitignored `data/providers.json` entry carries them.
Strategy binds **goose** to `glm-5.3-flash` and the **opencode** agent to
`opencode-go/glm-5.3-flash` (sapa-bnn’s opencode lane too). SumoPod (`https://ai.sumopod.com/v1`)
starts with no models because its list needs the account key: register/sign in, save the key, then
Fetch models. `opencodeConfig` now supports both kinds (custom OpenAI-compatible block, key as
`{env:…}`), and `providerEnv` falls back to the kind base URL. **Keys are not in the repo**: save
them in the service account’s vault (orca) before Apply, or the env reference resolves empty. 5 tests
in `test/providers-go-sumopod.test.mjs`; `npm test` passes 377/377._

_2026-11-10, kimi dispatchable: the shared `/usr/local/bin/agent-dispatch` now carries the `kimi)`
branch (installed from `.agents/bin/agent-dispatch-kimi`; the old file was backed up as
`/usr/local/bin/agent-dispatch.bak.*`, `bash -n` clean, `run_agent()` + `cmd_run()` whitelist extended,
`agent-dispatch run kimi …` reaches the task-file check instead of `unknown agent`). With the branch
real, `data/agents.json` flipped kimi `dispatchable: true` (600 backup `agents.json.agent2mind.bak.*`)
and its note names the installed branch; `src/discovery.mjs`’s candidate follows. `verifyAgent`:
`dispatcher` and `dispatcher-flags` pass, `headless` passes; `model` still needs the **orca** login
(mlk’s `~/.kimi-code/config.toml` is comment-only, orca’s snapshot reports `kimi-code/k3.1-pro`).
Architecture’s amber “Waiting — Dispatcher has no branch” clears only after `agent2mind` restarts,
because `AGENTS` is loaded at import. The installed shared file is a snapshot with a PATH prepend for
`.agents/bin`; regenerate it with `tools/patch-dispatcher.mjs` when the root dispatcher changes.
`docs/KIMI.md` was rewritten for the new state. **Residual:** a generated project lane keeps the old
`dispatchable: false` until that project is applied again — `sapa-bnn`’s kimi lane still reads false in
the capability snapshot, so one Preview/Apply is needed for Hermes to see it as dispatchable. Restart
confirmed 02:20:30 WIB; snapshot 02:20:35 reports kimi `dispatchable: true`, model
`kimi-code/k3.1-pro`. `npm test` passes 372/372._

_2026-11-10, stale fleet model: sapa-bnn's `fleet.json` said codex ran `gpt-5.6-sol` while the live
config and the global strategy said `gpt-6.1-sol`. Regenerating alone would **not** have fixed it:
`data/strategy.json` carried a project override
`projects.sapa-bnn.lanes.codex.model: "gpt-5.6-sol"`, and `fleetJson()` prefers the override over the
global model. Fixed through agent2mind's own path — `assignProjectAgents(…, model: "gpt-6.1-sol")` +
`saveStrategy` (600 backup of `data/strategy.json`) — then rebuilt the plan and applied only the
`project:sapa-bnn` `fleet.json` change via `applyPlan` (one sandbox escalation, because the project is
outside this checkout). Result: codex lane `model`/`flags` = `gpt-6.1-sol`, 10 lanes, backup
`fleet.json.agent2mind.bak.2026-11-09T18-46-35-787Z` mode 600; `node src/cli.mjs plan` no longer lists
that fleet. `env.sh`, `.profile`, `.bashrc` and sapa-bnn's `CLAUDE.md`/`AGENTS.md` remain pending.
**Still stale:** `/home/mlk/projects/sim-koreksi/docs/agents/fleet.json` (codex `gpt-5.6-sol`,
generated 2026-11-07). It has no strategy override, so regeneration will fix it, but the project is
`apply: false`, so Apply skips it — tick it in Projects or regenerate it explicitly. `npm test`
passes 370/370._

_2026-11-10, kimi dispatch: “kimi can only be run by hand” compressed two machine facts into one
phrase. `data/agents.json` has kimi `dispatchable: false`; `/usr/local/bin/agent-dispatch` has no
`kimi)` branch in either the `cmd_run()` whitelist or `run_agent()`, so `agent-dispatch run kimi …`
dies `unknown agent 'kimi'`. The old capability reason `no dispatcher` and Verify's “registered
manual-only” are what the orchestrator paraphrased. Kimi 2.4.1 **does** have a headless contract
(`kimi -p/--prompt`, `--auto`; `src/headless.mjs`). The login is per account and the operator
configured **orca** with a default model on 2026-11-10; **mlk** is still comment-only, and `kimi -p`
there exits 1 *No model configured*. A dispatch must therefore run as orca. `src/scan.mjs` now reads
that account's `default_model` (`readKimiConfig`, explicit `KIMI_FLAGS --model` wins), so the service
shows the real model instead of `—`. A validated private copy exists at
`.agents/bin/agent-dispatch-kimi` — branch after `goose)`, extended whitelist, PATH prepended so
`need kimi` resolves for orca, `bash -n` clean. No lane, no `dispatchable` flip and no root install
were made. Wording is now precise — `no dispatcher branch`
(`src/capabilities.mjs`) and `no dispatcher branch; agent-dispatch cannot schedule it`
(`src/verify.mjs`, whose manual step also prints the headless command and the copy tool). New
`src/dispatch-patch.mjs` + `tools/patch-dispatcher.mjs` transform a dispatcher **copy**: insert the
kimi branch after `goose)`, extend the whitelist and its error text, optional `--path` prepend,
idempotent, fails loudly if the anchors move, refuses `/usr/local/bin/agent-dispatch`, backs up an
existing target 600. Validated against the live file: one branch line plus the whitelist, `bash -n`
clean; the root install is a printed sudo command, not executed. `docs/KIMI.md` covers the
per-account login, private copy, lane and verification; README and `docs/PROJECT-RUNTIME.md` link it.
5 tests in `test/dispatch-patch.test.mjs` + 4 in `test/kimi-config.test.mjs`; `npm test` passes
370/370._

_2026-11-10, coordinator strip: “installed Hermes, never in the fleet” was policy, not a failed
install — `EXCLUDED` (`src/agents.mjs`) plus no `hermes` entry in `DISCOVERABLE` meant neither the
roster nor **Scan & register** could ever offer a coordinator. That policy is unchanged; the Fleet
now states it instead of hiding it. `src/agents.mjs` owns one `COORDINATORS` list (Claude =
Orchestrator, Hermes = Agent Coordinator, JEV = Orchestration Partner, no CLI); `src/scan.mjs`
(`scanCoordinators`) resolves only `which(bin)` — no CLI spawn, so no side effects — and `scanAll()`
now carries `coordinators` and the `account` that proved them. The Fleet renders a read-only strip
(`#coordinators` in `public/index.html`, `renderCoordinators()` in `public/app.js`) with the path or
`not on PATH`, and `node src/cli.mjs scan` prints the same lines. It grants nothing: no lane, no model
picker, no removal, no dispatch. **Known and intended:** the operator's `hermes` is
`/home/mlk/.local/bin/hermes` with `/home/mlk` mode 750, so the `orca` service reports `not on PATH`;
the accounts have separate Hermes homes (`docs/HERMES.md`). 4 tests in `test/coordinators.test.mjs`;
`npm test` passes 361/361. Static `public/` needs a hard reload; the new `scan.coordinators` field
needs a service restart._

_2026-11-10: provider flow made to actually work (register → test → fetch models → assign); on
`main` @ `0f55b19`, `npm test` 357/357. Root causes, in the order they bit the operator:
**(1) Register never saved** — the provider form has `<input name="id">`, so `form.id` is that input
and the submit guard `e.target.id !== 'provider-form'` always returned before `preventDefault()`; the
browser GET-submitted the form, reloaded the page (looks like "the form closed"), registered nothing,
and **put the API key in the URL/browser history**. Fixed with `getAttribute('id')` + `method="post"`;
`test/provider-form.test.mjs` pins it. With no provider saved every agent's dropdown held only
`native` and the model cell stays disabled while native — that was the "pi/opencode look locked".
**(2) `/api/providers/discover` was unreachable** — the `/<id>/discover` route also matched it with an
empty id → "provider not registered"; routes now parse ids via `providerRouteId()`.
**(3) The `/responses` key-check fallback could never pass** — JSON without `content-type`, and
`max_output_tokens: 1` (minimum 16); `fetchWithAuth` now sets content-type when a body is sent.
**(4) Fetch listed the whole Azure catalog** — `/openai/v1/models` is every deployable model.
Discovery now asks `/openai/deployments?api-version=2022-12-01` first (only that api-version serves
it; keeps `status: succeeded`, deployment = id, base model = label) and labels a `/models` fallback
`source: catalog`; the toast says which. **Unverified with the real key** — after a restart the
operator still saw the full list once, cause not confirmed (stale tab or the endpoint not serving
deployments to API keys); if it says "catalog", next step is listing via Azure CLI/ARM. UI: a
type-to-filter box on the fetched list (all words must match; Select all/Clear act on visible rows),
themed Kind/Wire/binding selects (three `background:` shorthand rules were wiping the chevron, one only
in light theme), unsupported provider options greyed out per agent. pi and opencode gained an
`azure-foundry` adapter in a parallel session (`piModels` → `~/.pi/agent/models.json`,
`opencodeConfig` → `opencode.json`); committed with this work, tests pass, **not line-reviewed and
never Applied live**. `data/strategy.json`: goose model `gpt-5.6-sol`.
**Landmines:** two dashboards run from this checkout — `:7317` systemd as **orca** and a manual
`:7318` as **mlk** (`serve.sh`, started 2026-11-09 20:40, still on pre-fix `src/`). They **share
`data/providers.json` but not the key vault** (`~/.config/agent2mind/providers/` per account), so do
register/key/test/assign on one instance; removing a provider on one deletes that account's key and
rewrites the shared registry (the 2026-11-09 backups flip present/empty 8×). A service restart does not
refresh an open tab — hard-reload. The server does not log provider calls. **Open:** operator to
hard-reload `:7317`, re-register, assign goose/pi/opencode, then run Apply; regenerate Azure Key 1 on
`fender-2765-resource` (it was in the URL several times) and clear dashboard history entries; restart
or stop `:7318`; confirm the deployments-only list with the real key._

_2026-11-09: provider registry + credential vault + per-agent bindings (Phase 1–3). Providers are
now data (`data/providers.json`, gitignored, no secret) with kind/endpoint/API version/models; the
secret lives in `~/.config/agent2mind/providers/<id>.key` (600) and every response carries only a mask
plus a SHA-256 fingerprint. New `src/provider-kinds.mjs`, `provider-vault.mjs`, `provider-adapters.mjs`
and `provider-registry.mjs` add a read-only validation probe (Azure Foundry `/deployments`, Azure
OpenAI `/models`, OpenRouter `/key`, OpenAI/Anthropic `/models`), Codex profile generation, Goose
`config.yaml` merge, Pi settings and env references. `strategy` agents now carry
`provider`/`providerFallback`/`providerModels`; `Apply` writes `~/.codex/<provider>.config.toml` for
Codex (base config stays primary) and `~/.config/goose/config.yaml` for Goose, while `env.sh`,
`~/.profile` and `~/.bashrc` reference the 600 file instead of copying the key. Fleet lanes carry the binding; `bin/agent-project
--provider/--fallback` resolves it at dispatch time and injects the provider env, so Codex fallback is
a dispatch policy, not native auto-failover. `capacity`/`scan` now read Goose's config, so the dashboard
stops reporting `provider: vendor`/`model: null` for a configured Goose. New `/api/providers*` routes
and the Fleet **Providers & credentials** modal cover register → test → save → bind; unsupported pairs
are refused by the adapter table (agy/grok/muse/dsh/codebuddy have none). The registration form prefills
id/label from the kind, auto-suffixes a duplicate id (`azure-foundry-1`) and label, and selects the
template on tab; **Test key & fetch models** validates the key and lists the resource's deployments or
models read-only (`src/provider-discovery.mjs`, `/api/providers/discover`), so the operator selects
instead of typing. Binding model cells are populated from the selected provider's models. Azure
Foundry resource endpoints (`.../openai/v1`) are normalized for Goose (strip `/openai/v1`) and Codex
(use/append it); probes try `api-key` then Bearer, matching the OpenAI SDK sample. Project endpoints
keep `/deployments?api-version=v1`; resource endpoints fall back to `/openai/v1/models` and tell the
operator to type custom deployment names such as `gpt-6-luna` when no list is exposed. No live provider,
key or agent config was written by this change. `npm test` passes 354/354 (18 provider + 5 discovery + 5 service tests). README/GUIDE/
HANDOFF updated; the service needs a restart to serve the new routes. Service control is also in the
header: a theme-aware **Restart service** pop-up shows `agent2mind.service` status and, after a one-time
root-owned path unit (`agent2mind-restart.path` watching `~/.config/agent2mind/restart-request`), offers
**Restart agent2mind** from the page. The dashboard only writes the 600 trigger file; the path unit runs
`systemctl restart agent2mind.service` as root and clears the trigger first, so no arbitrary command
crosses the privilege boundary. The copyable setup runs as a sudo-capable host user (for example `mlk`); orca still has no sudo and a
plain sudo button cannot work under `NoNewPrivileges=yes`. Still open: cross-account provider-key copy
(fingerprints are shown on both sides), browser verification of both pop-ups in dark/light/system
themes, and the actual Azure registration/Apply. Both pop-ups ignore backdrop/Escape; the provider form
closes only on Register/Close/Cancel, keeps its fields on a failed key test, and offers a retry as
"Save key"._

_2026-11-08 (10): goose gets the same config authority as codex, and env.sh stopped eating
operator variables. goose runs an Azure Foundry deployment here (`active_provider: azure_foundry`,
`providers.azure_foundry.model: gpt-5.6-sol`) with a second `azure` provider (`gpt-6.1-sol`) standing
by as the fallback to switch to while a subscription resets; agent2mind reported goose's model as a
blank `—` because it only read `_FLAGS`. `src/scan.mjs` now parses the YAML subset
(`readGooseConfig`: `active_provider`, `providers.<name>.model`, `AZURE_*_MODEL` /
`*_DEPLOYMENT_NAME`, `AZURE_OPENAI_ENDPOINT`) and exposes `aiProvider`, `configFile`,
`configManaged`, `providerFallbacks` (the other configured providers) and `providerUrl`. A custom
provider makes the YAML model authoritative (`gooseModelInConfig`); first-party providers (openai,
anthropic, google, xai, ollama, openrouter) still take a `--model` choice. `src/strategy.mjs` drops
`--model` from `GOOSE_FLAGS` in that case and, on Apply, rewrites only the active provider's
`model:` plus any scalar that already named the old model — fallback providers, extensions and every
other key stay byte-identical, with the usual 600 backup. Live: `scan` reports `goose gpt-5.6-sol`
from `~/.config/goose/config.yaml`. Separately, `envFileContent` used to regenerate `env.sh` from
scratch, which would have deleted the operator's `AZURE_OPENAI_API_KEY` (the variable codex's
`env_key` names) on the next Apply; it now keeps every export it does not own under a **Preserved**
comment, is idempotent, and still rewrites/replaces the `*_FLAGS` variables it does own. 6 new tests
in `test/goose-config.test.mjs`, 3 in `test/env-preserve.test.mjs`; `npm test` passes 318/318._

_2026-11-08 (9): grok's non-interactive path is now a curated contract, and the three similarly
named things are recorded apart (verified against `grok help` on 1.0.77): `-p/--single` is the
one-shot prompt that prints the answer and exits — what `agent-dispatch` already runs
(`grok ${GROK_FLAGS:---always-approve} -p "$prompt" </dev/null`); `grok agent …` is the **ACP
server** with no interactive UI (`stdio`, `serve`, `headless` over the WebSocket relay) — it speaks a
protocol and takes no prompt; `--agent <NAME>` only selects an agent profile and leaves the TUI
interactive. `src/headless.mjs` now carries the grok contract (`-p`, `--single`, `--output-format`,
command `grok --always-approve -p "$prompt"`, pointing at the local
`~/.grok/docs/user-guide/14-headless-mode.md`), so `verify` reports `pass headless command` instead
of `skip — no curated headless contract`, and a build without `--single` fails the check instead of
passing silently. Live `verifyAgent(grok)`: binary, CLI startup, model flag, headless, model,
dispatcher and dispatcher-flags all pass; only `WARN Orca deploy` (no Orca agent id) remains.
Two new tests in `test/verify.test.mjs`; `npm test` passes 309/309._

_2026-11-08 (8): codex model authority moved to `~/.codex/config.toml`. codex here runs through an
Azure Foundry deployment (`model_provider = "azure"`, `base_url` on `mlk-gateway.azure-api.net`,
`env_key`), where the `model` is the deployment name the endpoint serves — but agent2mind read the
model from `CODEX_FLAGS` in `~/.config/agent2mind/env.sh` (`--model gpt-5.6-sol`) and reported that,
so the dashboard was wrong and a dispatch would have overridden the working deployment name.
`src/scan.mjs` now parses the file (`readCodexConfig`): the active provider's own
`[model_providers.<name>]` block wins, the Azure endpoint in the same file is used only when that
block is missing, and `AZURE_OPENAI_ENDPOINT` (or `CODEX_AZURE_BASE_URL`) is the last fallback; a
custom provider makes the config model authoritative (`codexModelInConfig`), and the deployment name
is added to `advertised` so `verify` does not read it as an unadvertised model. `src/strategy.mjs`
stops exporting `--model` for such a codex (`compose`), and `Apply` edits only the `model = "…"`
assignment — provider blocks, hooks and trust state stay byte-identical, with the usual 600 backup.
`data/strategy.json` now records `gpt-6.1-sol`. Live: `scan` reports codex `gpt-6.1-sol`
(`~/.codex/config.toml`), `verifyAgent` all pass (`model`, `dispatcher flags`, Orca id), and
`plan` no longer proposes a config change — only the env.sh rewrite that removes `--model`.
**Not yet applied:** until `node src/cli.mjs apply --yes` runs in the coordinator shell (this sandbox
cannot write `~/.config/agent2mind/env.sh`), dispatches still pass `--model gpt-5.6-sol`.
11 new tests in `test/codex-config.test.mjs`; `npm test` passes 307/307. Codex's reset time is now
visible instead of only collected: the agent inspector shows `reset` (absolute moment plus the
remaining wait, `not exposed` when the CLI publishes none) and `used %` whenever the codex
app-server answers, and the Fleet card tags `resets …` while headroom is low or exhausted. The
scan field is `aiProvider`, not `provider`, because the Architecture view uses `provider` as the
agent's identity (logo, accent) and must keep showing codex._

_2026-11-08 (7): goose — quota, not damage, plus a dispatcher plumbing gap. Live probes show the
Azure Foundry deployment (`azure_foundry`, `gpt-5.6-sol`) rate-limited goose 4× today
(`rate_limit_exceeded`, 48–63 s runs, latest 18:18 WIB) and then recovered: a ~16k-token and a
~36k-token `goose run` both answered normally, exit 0. The panel reported goose as dispatchable with
no model because goose reads provider/model from `~/.config/goose` — accurate — but two source notes
were stale: `src/discovery.mjs` still said "agent-dispatch has no goose branch" and marked goose
non-dispatchable, while `/usr/local/bin/agent-dispatch:76` has `goose) need goose; goose run -t
"$prompt"`. That branch never reads `GOOSE_FLAGS`, so a model chosen in agent2mind cannot reach goose;
Verify now reports it as an amber `dispatcher-flags` warning with a copyable `sudoedit` step instead of
passing silently. Discovery defaults corrected, README/GUIDE updated, two regression tests added.
`npm test` passes 296/296; the four `EACCES` failures (`test/activity`, `jev`, `readable`, `strategy`)
and `docs/CONTEXTS.md` were mode 600 owned by `nobody` and are fixed with `sudo chmod 664`._

_2026-11-08 (6): Grok's “MCP error at startup” traced to a stale per-account config, not to
agent2mind. `/home/mlk/.grok/config.toml` still declared `[mcp_servers.jcodemunch]` with
`command = "/home/mlk/.local/bin/jcodemunch-mcp"`; Grok treats `$PWD/.grok/config.toml` as *project*
scope, so any grok started by the `orca` account with cwd `/home/mlk` tried to spawn a binary under
`/home/mlk/.local` (mode `700 nobody`) and logged `mcp_server_failed jcodemunch … Permission denied
(os error 13)`. That block is removed, so from `/home/mlk` grok now resolves the user config
`~/.grok/config.toml` → `/home/orca/.local/bin/jcodemunch-mcp`, and `grok mcp list` from a project
directory resolves the same binary. Do not re-add the `/home/mlk` path unless `orca` is granted
`rx` on `/home/mlk/.local` and `/home/mlk/.local/bin` (`setfacl -m u:orca:rx …`); the mlk-owned
binary is correct for a grok run *as mlk*, not for the service account. The hosted OAuth servers
remain unauthenticated on purpose: `supabase` (`/home/mlk/.mcp.json`) and `notion` report
`auth_required`, and neither account has a `~/.grok/mcp_credentials.json`, so one interactive login
(browser OAuth, per `~/.grok/docs/user-guide/07-mcp-servers.md`) or `grok mcp disable <name>` is the
only remaining step. Fleet state was never affected: `scan`/`verifyAgent`/capabilities all report
grok ready, `grok-4.7`, score 100, MCP registration “already registered”, with `WARN Orca deploy`
(no Orca agent id) as its only non-pass check. `npm test` passes 294/294._

_2026-11-08 (5): delegation-first orchestration. The Orchestrator now coordinates and integrates by
default; direct implementation is a bounded, recorded exception. Three layers carry the rule: the
canonical `docs/orchestration-policy.md` (delegation, exception record, takeover ownership, integration,
configuration, decision records), the shared orchestrator block in `src/orchestrator.mjs` (injected into
root `AGENTS.md` / `CLAUDE.md` by `policy`/`apply`, regenerated here), and the backend
`src/delegation.mjs` gate. Settings live in `strategy.policy.delegation` (`data/strategy.json`, defaults
in `DELEGATION_DEFAULTS`): delegation-first, exception-only direct execution, recovery-attempt and
direct time/cost limits, required review and integration concurrency. `recommend_model` now returns
`delegation.decision` (`delegate`/`queue`/`blocked`/`orchestrator-exception`) so Hermes queues busy
lanes instead of taking work; `node src/cli.mjs assign <project> --task <task.json>` evaluates a task
and appends the concise decision to `~/.config/agent2mind/assignments.jsonl` (600,
`AGENT2MIND_ASSIGNMENT_LOG` override), mirrored to `data/assignments.jsonl` (644, gitignored,
`AGENT2MIND_SHARED_ASSIGNMENT_LOG` override) so the service-account dashboard can read the
coordinator's records without a shared home directory. The gate refuses shared permission/environment blockers,
preserves worker changes across ownership transfer, stops recovery on cancellation/budget exhaustion,
and refuses merge without checks, reviews, combined verification and authorization. An accepted
exception records its gate `condition`; `assign --complete <task-id>` closes it and returns the
Orchestrator to coordination. The Architecture view now shows the **“Orchestrator implementing —
exception”** banner (reason + task id) while the latest exception record is current and unclosed, and
`integrationRecord()` records merge/publish gates. 25 new tests cover those scenarios; `npm test`
passes 294/294. Uncommitted. `node src/cli.mjs policy --all --yes` updated the root instruction
blocks in 11 fleet checkouts (22 files), and the new opt-in `--refresh` regenerated the 11
`docs/orchestration-policy.md` copies from the canonical text (all with 600 backups). Existing policy
copies stay create-only unless `--refresh` is passed, so human edits are never silently replaced._

_2026-11-08 (4): persistent orchestration policy placed in every fleet project. The canonical
`docs/orchestration-policy.md` now covers assignment, completion, blockers, retries, failure
classification/reassignment, stopping conditions and the “where lasting rules live” table. Root
`AGENTS.md` and `CLAUDE.md` in every fleet project carry the table/pointer (orchestrator block where
present, a marker-delimited policy section otherwise); `bootstrap` and `new` generate the policy for
future projects, and `node src/cli.mjs policy <project>|--all [--yes]` places only those files. 12
projects updated (agent2mind plus 11 fleet checkouts); `sim-koreksi-old` is intentionally outside the
fleet. `npm test` passes 269/269. Uncommitted._

_2026-11-08 (3): live execution map readability pass. Headers now derive from current-run data
(`panelExecStatus` in `public/app.js`): active work always wins over the scan guess, so “Idle”
headers above “Working” strips are gone; availability is a secondary note for missing/unready
agents only; history reads “Last result · … · 2h ago” (`EM.timeAgo`); unreachable backends read
“State unknown”. Orchestrator container is a quiet single border; JEV shows role/boundary plus
the latest real exchange (`EM.latestCollabEvent`) or a clean standby. Cards keep stable order,
footer active counts, and larger task text. Inactive edges are thinner; hover/focus emphasizes a
component’s own paths and dims the rest. Gate metrics carry scope labels (all-time vs this
project), separate returned runs from accept approvals, and flag failures strongly. New
Active-only filter (with “Showing N of M” notice) and Hide-inactive-connections toggle are pure
view concerns. `npm test` passes 263/263. Uncommitted._

_2026-11-08 (2): shared agent identity registry. `public/agent-identity.js` assigns every agent
a stable slot from a curated 14-entry palette (10 established hues + leaf/orchid/clay/steel) by
persistent agent ID, persisted in versioned localStorage; newcomers take the CIELAB-farthest free
slot from displayed agents, Hermes/JEV stay reserved, and past exhaustion slots reuse with marker
shapes (dot/ring/square/diamond). Per-agent CSS rules are deleted — the registry writes
`--identity-accent` inline per panel (repainted on theme switch), and rails, icon rings, the
working timeline and packets follow the tokens with no per-agent rendering branches. Status
labels/icons untouched. `test/agent-identity.test.mjs` (12 tests) covers conformance, stability,
persistence and exhaustion; `npm test` passes 254/254. Uncommitted._

_2026-11-08: orchestration console identity + motion refinement. Hermes is violet
(`#B69AFF`/`#7040BE`), JEV is teal (`#48DDC5`/`#087F72`), the Orchestrator frame is a quiet blue
(`#79AFFF`/`#345FC5`, no outer glow), and every worker panel carries its own accent
(`--identity-accent/tint/border/glow` in `public/style.css`, exact values locked in
`test/theme.test.mjs`). Each working panel runs one managed GSAP timeline (`panelFx*` in
`public/app.js`): icon orbit ~3.2s, perimeter sweep ~4.2s on a clipped SVG overlay, badge pulse
~2.1s, with phase offsets and calm density past four workers; output updates patch the last line
in place so phases never restart. Panels follow active runs (`EM.agentRunSummary`), show
“2 active · 1 waiting” summaries and label stale completed previews as recent results. Packets
travel in the sender accent with recipient-colored acks; inactive edges stay thin and static.
Selection is a crisp cyan outline. `npm test` passes 242/242. Uncommitted; verify Live +
Simulator in both themes, motion on/off, then commit._

_2026-11-07: failure provenance — the Orchestrator's `N failed` is now a button opening a
**Failures** inspector scoped to the current source (agent-dispatch project or selected Orca run):
agent, task/worktree, reason, exit code and time, each row opens that agent. The agent inspector adds
**Recorded on this project** from every routing row (`src/activity.mjs` now returns per-agent
dispatches, failed vs returned results, failure classes and last date), with fewer than three records
marked *untested*; the UI falls back to the recent activity rows and says so until the service is
restarted. `npm test` passes 209/209. Uncommitted; restart `agent2mind.service` for the full history,
then verify a live failure, an Orca failure and the simulator, both themes._

_2026-11-07: the Architecture execution mode is now the **Simulator** (previously labelled
“Simulation”): the radio, status badge, simulator banner and screen title share one noun, while the
copy still says what is scripted. It has a shareable address — `#architecture/simulator` (short
`#simulator`); `#architecture` stays Live, mode switches use `replaceState`, and a down Live view
offers **Try the simulator**. `public/arch-model.js` parses the hash (unit-tested). `npm test` passes
208/208. Uncommitted; verify both modes and the disconnected banner in a browser._

_2026-11-07: Architecture motion pass — directional sender → packet → recipient sequences
(`public/arch-motion.js`, GSAP core only, no plugins) for Orchestrator → Hermes/JEV (header dispatch
anchor), Hermes ↔ JEV (parallel upper/lower paths), Hermes → workers and worker → gate results, with
compact labels and trail packets capped at 2 per edge / 12 total. Unified `data-activity` signatures
(idle/queued/working/waiting/cancelling/completed/failed/cancelled/unknown) with phase-offset orbits,
static reduced-motion highlights, and disconnected backends showing “State unknown” instead of endless
orbits. Simulation scenarios now open with Orchestrator dispatch and keep one idle panel (sim-e) beside
working agents. `npm test` passes 205/205. Uncommitted; verify in Live + Simulation, both themes, motion
on/off, then commit._

_Last updated 2026-11-06 20:35. State: the Architecture tab is a functional command center —
vector logo, per-project maps, a shared Orchestrator container with **Hermes (Agent Coordinator)** and
**JEV (Orchestration Partner)**, real-data agent panels, contextual inspector, activity timeline,
pan/zoom/fit/reset, responsive bottom-sheet details and a reduced-motion path — plus **Live /
Simulation** execution views and a **Layout** menu (below), merged and pushed to `origin/main` 2026-11-06. `npm test` passes
179/179 (map layout chooser, live execution + simulation model, architecture view-model, hierarchy guardrail, theme/token contrast, Codex EPIPE and
TokenEconomizer detection/planning tests). The open items below are the remainder; read this first,
then `GUIDE.md`._

_2026-11-06: project tooling now also covers **TokenEconomizer**. `src/tokeneconomizer.mjs` checks the
clone and each agent's real registration (`~/.claude/plugins/installed_plugins.json`,
`~/.codex/config.toml`, `~/.pi/agent/settings.json`, and the opencode/Hermes link paths), plans only the
missing ones, and applies them from `tooling --yes` / the dashboard. `findTooling` now prefers the
installed `jcodemunch-mcp` shim over `uvx` (the uv cache is read-only for the service). agent2mind itself
is RTK + jCodeMunch ready (`RTK.md`, `.codex/hooks.json`, policies, `@RTK.md`) and indexed by jCodeMunch
(**1,863 symbols / 77 files**). TokenEconomizer is registered for claude, codex, pi, opencode and
hermes; `te status` identifies this repo for every host._

_2026-11-06 evening: Architecture gained **Live / Simulation** execution views. Live reads either
agent-dispatch worktrees (`src/runs.mjs`, `/api/runs`) or Orca orchestration read-only
(`src/orca-monitor.mjs`, `/api/runs?source=orca`); the shared event model and deterministic
simulation are `public/exec-model.js`. `bin/serve.sh` now forwards `AGENT2MIND_CONTEXT` and
`ORCA_PANE_KEY`. **Verified as orca (Orca 1.4.250):** runtime reachable; `run-list` → `result.runs[]
{id, objective, legacy}`; `task-list --run` / `gate-list --run` → `result.tasks` / `result.gates` with no
sender terminal (without `--run` they fail `no_active_sender_terminal`; the monitor always passes `--run`
and never `--from`); `worker-list` → `result.workers`. **Still unverified:** task/worker/gate *row*
fields — every list was empty (only `run_legacy_local`). Re-check after the first real
`orchestration worker-start`: capture `task-list --run <id>`, `worker-list --run <id>` and
`gate-list --run <id>` as orca (`sudo -u orca -H bash -lc 'orca-ide orchestration … --json'`) and
compare with `normalizeTask/Worker/Gate` in `src/orca-monitor.mjs`. Live as `mlk` shows **limited** /
**Orca unavailable** by design; only the orca service sees every run._

_2026-11-06 20:00: the map toolbar has a **Layout** menu (per-browser `localStorage`): Arrangement
**Auto** (measures 2–6 columns via `chooseLayout` in `public/arch-model.js`) / Grid / Wide / Column,
Detail **Compact**, Connections **Clear**. Edge strokes scale by `1/zoom` (cap 2×), hover lights a
panel's two edges, re-arrangement glides (WAAPI FLIP, instant with reduced motion). 1920×1080 fleet
map: Grid 64% → Auto 77% → Auto+Compact 97%. All Architecture selects share `.a2m-select`
(derived from the Hermes plan-model combo box). Merged as `44c0c37`, pushed. The running
`agent2mind.service` (as orca, since 19:45) already has this server code; `public/` is read per
request, so UI changes need no restart, `src/` changes do. Apply backups (`*.agent2mind.bak.*`) and
`.harnesskit/` are now gitignored._

_2026-11-06 20:30: the project rail above the map gives its first and last cards 22px of room (14px
on small screens) past the 18px edge fade, and each edge fades only while more projects are hidden
beyond it (`archRailEdges` sets `data-at-start` / `data-at-end`). The open project scrolls clear of
the fade. Pushed as `964fa58`._

_2026-11-07: capability snapshots now carry each project's `fleet.json` lanes, and
`fleet_capabilities` takes `projectRoot` to read that checkout's `fleet.json` at call time; a
name-only `project` is the legacy snapshot fallback and says `assignmentSource: "snapshot"`. Every
MCP result carries a `context` block (`cwd`, `uid`, `projectRoot`, `fleetPath`, `assignmentSource`,
`keyReadable`), and a missing JEV key now names `uid`/`keyPath`/`readError` instead of a bare
`no_api_key`. The orchestrator contract says an empty `lanes` array means "no lane assigned here",
not "cannot dispatch", and that `onlyCoordinatorDispatches` describes who sends work. Both `mlk` and
`orca` can read `/etc/jev/api-key`; no per-user copy or `JEV_KEY_FILE` is needed. Full strategy:
`docs/CONTEXTS.md`. Restart `agent2mind.service` once to regenerate the snapshot, then start a new
Claude/Orca session to load the new MCP schema and contract._

`node src/cli.mjs tooling --yes` now also prints an **MCP: jcodemunch** plan and registers the server
once for every MCP-capable agent CLI installed for the running account (`claude`, `codex`, `agy`,
`pi`, `grok`, `opencode`, `hermes`, `muse`); `--no-mcp` keeps a run project-files-only. The dashboard's **Tooling → Apply** runs the same MCP registration for the service account (`orca`).
Run the CLI as `mlk` for the TUI and as `orca` for Orca — the registrations are per Unix account. Kimi/DSH/Freebuff have
no stdio MCP client and are skipped; Muse is registered in `~/.config/muse/settings.json` under
`mcpServers` (a legacy `mcp_servers` key is folded in). TokenEconomizer remains the per-agent plugin layer
(Claude/Codex/Pi/OpenCode/Hermes); it is not a universal layer, so RTK + jCodeMunch + dispatch-level
budgeting carry the agents without a plugin. See `docs/TOKEN-STRATEGY.md`.
A clean machine starts with `docs/TOOLING-INSTALL.md` or `./bin/install-tooling.sh`
(dry run by default; `--yes` runs the vendors’ installers), then `tooling --all --yes
--accept-third-party`. The third-party popup/CLI gate shows credits, GitHub sources, licences and
commercial terms; jCodeMunch is non-commercial-only without a paid licence. See
`docs/THIRD-PARTY.md`.

_2026-11-07, fleet evidence:_ `fleet_capabilities` now returns fleet lanes that are absent from the
machine scan (`goose`, `minimax-code`, `cline`, `freebuff` in sapa-bnn) as `known:false`/`scanMissing:true`,
plus per-project `checks` (`missingFromScan`, `assignedNotDispatchable`, `assignedWithoutModel`,
`assignedWithoutAvailableModel`, `dispatchableNotAssigned`, `modelMismatches`). The Live map no
longer truncates fleet lanes at 9; the Simulator tab remains a scripted scenario, not the project
fleet. Session logs now contribute `observedModel`/`observedAt` (Codex/Pi/Claude shapes), and
`report_capability` wraps a worker's modelgrep/Context7 finding and has JEV validate it before it
reaches the orchestrator (`validated` only on accept; escalate/no_api_key is `unverified`).

_2026-11-07, project runtime:_ `bin/agent-project` reads a project's `docs/agents/fleet.json`,
selects a lane, validates registered/ready/dispatchable/model-advertised, exports that lane's
`<AGENT>_FLAGS`, and calls `agent-dispatch`; `node src/cli.mjs lane <project> --json` exposes the
same checks. Generated fleets now carry `runtime.defaultLane`. Raw `agent-dispatch` still uses the
environment; this is the explicit reference layer. See `docs/PROJECT-RUNTIME.md`.

_2026-11-07, project assignment:_ the Projects toolbar assigns/removes an agent (and optional model
override) on every checked project via `POST /api/projects/agents`; it refuses unregistered,
unready, non-dispatchable, or unadvertised-model agents, while still allowing removal of a
project-only reference such as `goose`. It writes `strategy.json`; Preview/Apply then writes
`fleet.json` and the lane docs.

_2026-11-08, private dispatcher:_ `bin/agent-project` and `node src/cli.mjs lane` accept
`--dispatcher <path>`; `$AGENT2MIND_DISPATCH` and fleet `runtime.dispatcher` are also honoured
(since 2026-11-28 a fleet `runtime.dispatcher` must be operator-allowed: see `docs/PROJECT-RUNTIME.md`).
The chosen file must contain an actual `<agent>)` branch, so a private copy can run Goose while the
root-owned shared dispatcher stays untouched. A private branch does not bypass registration or
`ready`; register Goose through Fleet first. A headless agent (Goose) may leave its lane model empty
when the private branch is present: the model is owned by the agent config and the wrapper reports a
warning, not a failure. Fleet still shows such an agent amber — "private dispatcher required" —
because Fleet cannot prove a project-private dispatcher globally. OpenCode's `openrouter/...` model
is unadvertised; the available alternatives are listed in the validation error
(`opencode/nemotron-3.5-lightning-free` is currently available).

_Artificial Analysis:_ the `mlk` Hermes profile has `artificial-analysis` configured and
`AA_API_KEY` in `/home/mlk/.hermes/.env`; the endpoint initializes and the log shows 15 tools
registered. There is **no AA tool-call evidence** in the logs/sessions yet, and the coding
instructions did not mention it — add the line in `docs/HERMES.md` so Hermes prefers AA over Context7
for model evidence. The `orca` Hermes profile is separate and needs its own `AA_API_KEY`.

_2026-10-28: `orca-serve` upgraded 1.4.235 → 1.4.243 and CodeBuddy Code installed as orca. See
`docs/CODEBUDDY.md`; it joined the roster on 2026-10-30._

_2026-11-04: `docs/LLM-WIKI.md` adopted the LLM Wiki pattern and key map; generated `CLAUDE.md` /
`AGENTS.md` now carry the same `schema` / `index` / `log` / `glossary` keys. This repo also carries
its own root `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, `tasks/ROUTING-LOG.md` and
`docs/agents/fleet.json` so an LLM working on agent2mind starts from the same map. `ladder --write`
refuses to write another project's evidence, bootstrap no longer leaves a fresh project with a
missing-LADDER lint failure, and `new` now generates its schema docs from a repo scan. Projects →
**Rescan checked docs** previews/applies the docs-only refresh for ticked projects (600 backups; no
setup hooks or brief templates). Fleet → **Scan & register** discovers curated installed CLIs missing
from the roster; new cards carry **scanned · new** and stay amber **needs setup** until a default model
and verified flag exist, while **dispatch unsupported** stays out of plans and the ladder._

## What this project is

The master strategy + dashboard for the coding-agent fleet on `mlk-server`. It observes every agent,
explains why it fails, sets model/flags in one place, and writes that decision back to the files the
dispatcher reads. Built after the sim-koreksi fleet review, which found the fleet's problem was never a
missing model — it was that the decision lived in a PNG, a bash script and one person's memory.

Repo: `github.com/mindtalk69/agent2mind` (private). Zero dependencies; Node ≥ 20; GSAP + Anime.js from
CDN with a CSS fallback when offline.

## Run it

```bash
cd ~/projects/agent2mind
./bin/serve.sh                 # loopback instance → http://127.0.0.1:7317 (no token)
```

The long-running instance is the systemd unit:

```bash
systemctl status agent2mind
# User=orca · HOST=100.91.241.104 · PORT=7317 · A2M_TOKEN from /etc/agent2mind.env
```

**It must run as `orca`** — every agent config (`~/.pi`, `~/.profile`, `~/.bashrc`, the installed CLIs)
lives in orca's home, which is `750 orca:orca`. As `mlk` it renders but every agent reads "not on PATH".

There are two valid network shapes. **Do not mix them** — that is what broke 8444 on 2026-10-26:

| shape | process | Serve target | auth |
|---|---|---|---|
| loopback | `./bin/serve.sh` | `http://127.0.0.1:7317` | no token; the tunnel/Serve is the boundary |
| tailnet (current unit) | `agent2mind.service` | `http://100.91.241.104:7317` | token required |

The unit is currently **PID 2531493** (checked 2026-11-04 23:00). It has not been restarted for the
uncommitted remediation; restart after committing. Tailscale Serve points at the tailnet listener:

```bash
sudo tailscale serve --bg --https=8444 http://100.91.241.104:7317
```

`8444` returns **401 without the token** — that is healthy, not a fault. The manual loopback instance is
gone; do not start a second one just to make Serve work.

`docs/REMOTE.md` has the full matrix. The auth code checks the token **before** the peer address, so a
token-set server requires a token even from loopback.

Auth: the token is `A2M_TOKEN` in `/etc/agent2mind.env` (600, root). Read it with
`sudo sed -n 's/^A2M_TOKEN=//p' /etc/agent2mind.env`, then open `?token=…` once to set the `a2m`
cookie. Rotate with `sudo sh -c 'umask 077; printf "A2M_TOKEN=%s\n" "$(openssl rand -hex 24)" > /etc/agent2mind.env'`
and restart. “wrong or missing token” on the login page means exactly that; the server is healthy.

_Applied 2026-10-26 16:48: `env.sh`, `.profile`, `.bashrc`, sim-koreksi's `fleet.json` and the global
`CLAUDE.md` were written with **`muse-wonder-1.0`**, and the 16:48 export shows it. `plan` should now
report **0 files** (the 16:16 run was 0 before the id change; the one "privileged item" is the
dispatcher-hardening proposal, not a pending strategy change)._

_Cleaned 2026-10-26 16:52: the hand-written Lanes table was removed from `~/.claude/CLAUDE.md` by
`tools/prune-claude-lanes.sh` (backup `~/.claude/CLAUDE.md.agent2mind.bak.20261026-165228`); the
generated `agent2mind:lanes` block remains._

`npm test` runs the 147-test `node:test` suite: redaction, timestamp normalization, backup mode, the
probe path guard, strategy validation, ladder scoring/ordering, context scan/lint + doc generation,
architecture state derivation, hierarchy guardrails, theme token/contrast checks, TokenEconomizer
detection/planning, and the background Codex probe's stdin-error handling. Zero dependencies, same as
the app.

### Flutter hooks

2026-10-26: `bedool` and `bestindo_app` bootstrapped. `.agent-setup.sh` is `100755` with
`flutter pub get`, committed as `09d5662` and `4854530`; Flutter resolves at
`/home/orca/flutter/bin/flutter`. The other generated files (`tasks/`, `docs/agents/fleet.json`,
`AGENTS.md`, `CLAUDE.md`) were left uncommitted — review and commit them if the worker should see the
lane table.

### Tooling defaults — RTK + jCodeMunch

`node src/cli.mjs tooling <project>|--all [--yes]` — dry run by default. It runs the tools' own
initializers rather than copied templates:

```bash
rtk init --codex
jcodemunch-mcp init --client none --claude-md project --policy --yes --no-backup
```

That writes `RTK.md`, `.codex/hooks.json`, `@RTK.md`, and the Code Exploration Policy into
`AGENTS.md`/`CLAUDE.md`; the two agent files are backed up mode 600 first. The sequence is idempotent.
`uvx` requires its sibling `uv`; the shared `.agents/bin` carries both so the orca service can run
jCodeMunch. Re-apply now reports the real command exits and opens a result panel instead of claiming
success after a failed tool command. Verified in a temp project with a writable HOME: both commands
exit 0 and the four project checks are ready.
jCodeMunch still converges its user-level enforcement hooks in `~/.claude/settings.json`, so the MCP
server remains global. Fixture test passed; **pilot `agentcv` applied 2026-10-26 17:42** —
`rtk=yes`, `codex-hook=yes`, `agents-policy=yes`, `claude-policy=yes`; backups in the project.
**`tooling --all --yes` then applied all 11 projects at 17:46**; every `after` line is
`rtk=yes codex-hook=yes agents-policy=yes claude-policy=yes`, including the eight where the older
jCodeMunch had to add the AGENTS policy. The changes are **uncommitted in each project** — worktrees only
see committed files, so the hooks/policies are inert until each repo commits. Backups
(`*.agent2mind.bak.*`) are untracked and mode 600. jCodeMunch's audit flags the project `CLAUDE.md` policy
as **~1.9k tokens duplicating the global policy** (21 lines), the global Claude settings as 4,448 tokens,
a `table acceptance` scope leak in the global config, and the project lane tables as 31–33 duplicated
lines. `toolingApply` now trims the project `CLAUDE.md` policy to a pointer after init (AGENTS keeps the
full worker-facing text); re-running `tooling --all --yes` applies that to existing projects, with a 600
backup. The operator ran `tools/commit-tooling.sh` on 2026-10-26 to review/commit the rollout
(sim-koreksi skipped by default). `sim-koreksi` dry run: `AGENTS.md` policy already present, only
`CLAUDE.md` would change.

Global cleanup: `tools/clean-global-claude.sh` removes the duplicated `brief; exit 0 = accept...` line
and fixes “one worktree per writing lane” → per task. `tools/clean-global-settings.mjs --drop-caveman`
removes 10 stale Caveman hooks (Orca/RTK/jCodeMunch hooks stay). The audit's `table acceptance` scope
leak is a **false positive**: line 40 is “an executable acceptance check (a test to make pass…)”, not a
database reference; it is left alone.

#### TokenEconomizer (2026-11-06)

- `src/tokeneconomizer.mjs` — clone discovery (`TOKENECONOMIZER_DIR`, `$HOME/TokenEconomizer`,
  `$HOME/projects/TokenEconomizer`), registration detection per agent, a no-write plan, and apply.
- `tooling --yes` registers every available agent: `claude plugin marketplace add` + install,
  `codex plugin marketplace add` + add, `pi install git:github.com/microsoft/TokenEconomizer`, and
  opencode/Hermes symlinks into the clone. Hermes also needs `hermes plugins enable tokeneconomizer`;
  the planner runs it when the config does not list the plugin (a link alone still shows "not
  enabled"). A stale clone without `plugin/hermes` is reported as a skip, never linked dangling.
- Clone `~/TokenEconomizer` is at `a71684c`; installed for claude/codex/pi/opencode/hermes.
  `~/.tokeneconomizer/repos/agent2mind-…` has per-host state after `te status` (all five hosts open the
  same repo).
- jCodeMunch: the `~/.local/bin/jcodemunch-mcp` shim was missing while the hooks and MCP config pointed
  at it; it is restored to the uv tool (1.108.419), `codex mcp add jcodemunch` registered the Codex
  server, and the repo is indexed. The project `CLAUDE.md` policy is the intentional pointer, so
  jCodeMunch's "policy differs" notice is expected; do not run `claude-md --refresh` unless you mean to
  replace it.

### Smoke test — opencode

2026-10-26 17:10, disposable repo, after `source ~/.config/agent2mind/env.sh`:

```bash
agent-dispatch run opencode agent/opencode/smoke tasks/agent-opencode-smoke.md --timeout 8m --bg
```

State `done`, exit 0, one commit, `SMOKE.md` content exact, 23 seconds. The log shows
`build · nvidia/nemotron-3-ultra-550b-a55b:free`; the `openrouter/` prefix is accepted. This proves the
model and the OpenRouter key end to end.

## Secrets

- **DeepSeek** — migrated 2026-10-26 from plaintext in `~/.profile` to
  `~/.config/agent2mind/deepseek.key` (mode 600). `.profile` now reads
  `export DEEPSEEK_API_KEY="$(cat "$HOME/.config/agent2mind/deepseek.key" 2>/dev/null)"`.
  Apply backups (`.profile.agent2mind.bak.*`) were sanitized. The migration is repeatable:
  `tools/migrate-deepseek-key.sh` (run as orca; idempotent; never prints the key).
- **Rotate the DeepSeek key.** It sat in plaintext and was echoed by plan diffs before the redaction
  fix; moving it does not un-expose it.
- **OpenRouter** — `~/.config/agent2mind/openrouter.key` (600), referenced from `env.sh` with a fallback
  to pi's auth file. Never copied.
- **Artificial Analysis** — dashboard **Spend → Artificial Analysis → Test & save** or
  `node src/cli.mjs key aa set` (stdin). Stored in `~/.config/agent2mind/aa.key` (600), tested against
  the AA MCP endpoint before saving, and synced into that account's `~/.hermes/.env` as `AA_API_KEY`.
  The dashboard runs as `orca`; use the CLI as `mlk` for the TUI profile. Restart Hermes after a change.
- **API** — `redactPlan()` masks `sk-…` values and `*_KEY/TOKEN/SECRET/PASSWORD=` assignments before
  `/api/state`, `/api/plan` and `/api/apply` return a plan. Apply writes the unredacted plan; only the
  browser-facing copy is masked.

## Architecture

| file | role |
|---|---|
| `src/server.mjs` | HTTP, token auth, routes, caches, static, plan redaction |
| `src/agents.mjs` | roster; reads `data/agents.json` (data, not code) |
| `src/scan.mjs` | machine state: PATH, catalog, provider models, flags, projects, `probeBin` |
| `src/providers.mjs` | paid-provider catalogs: codex/grok caches, agy, muse |
| `src/planner.mjs` | project controller: Claude CLI, OpenRouter free fallback, heuristic; fallback models |
| `src/routing.mjs` | deterministic routing gate: coordinators, readiness, models, task type, auto-dispatch policy |
| `src/codebase.mjs` | bounded whole-repo digest for the Generator (inventory, manifests, README, top source) |
| `src/orca-deploy.mjs` | create Orca workers for a plan (codex/agy/muse/opencode) |
| `src/agy.mjs` | live `agy models` discovery (account-aware) with fallback |
| `src/health.mjs` | ROUTING-LOG parsing, 8-class failure taxonomy, spend, gate stats |
| `src/strategy.mjs` | strategy, plan, apply, export, `laneBlock`, drift normalization, `redactPlan` |
| `src/scaffold.mjs` | new-project scaffolder + existing-project bootstrap |
| `src/tooling.mjs` | RTK + jCodeMunch install/status, project CLAUDE pointer trim |
| `src/mcp-register.mjs` | per-account jCodeMunch MCP registration for claude/codex/agy/pi/grok/opencode/hermes/muse (Muse uses `~/.config/muse/settings.json`) |
| `src/third-party.mjs` | credits, sources, licences and consent manifest for external tools |
| `src/activity.mjs` | per-project live activity: recent routing rows, git state, tooling |
| `src/runs.mjs` | live execution adapter: agent-dispatch worktree status/log, runtime context (Orca vs standalone, service user) |
| `src/orca-monitor.mjs` | read-only Orca orchestration observer (never `check`, never mutates) |
| `src/openrouter.mjs` | catalog, credits, prices, key handling |
| `src/discovery.mjs` | curated known-agent CLI discovery; returns installed-but-unregistered candidates |
| `src/dispatch-patch.mjs` | idempotent transform that adds a `kimi)` branch to a dispatcher copy; never writes the root file |
| `src/context.mjs` | project scan + `CLAUDE.md`/`AGENTS.md`/`CONTEXT.md` generators + doc lint (LLM-wiki schema/glossary) |
| `src/orchestrator.mjs` | Claude + JEV + Hermes orchestrator contract; inserted into both project docs on Apply |
| `src/ladder.mjs` | dispatch ladder: routing-log evidence → ordered rungs + `LADDER.md` (LLM-wiki index) |
| `src/stack.mjs` | the one stack detector shared by scan and context |
| `src/docs.mjs` | the one project-document presence map (`claude/agents/context/log/ladder/fleet/decisions`) |
| `src/backup.mjs` | one 600-mode backup helper for scaffold and `ladder --write` |
| `src/orca-sync.mjs` | “Sync With Orca”: bin symlinks and the orca account’s agent2mind MCP registration |
| `src/capabilities.mjs` | live agent×model matrix, task recommendations for Hermes |
| `src/jev.mjs` | TypeSafe/JEV probability check for a routing decision |
| `mcp/capabilities.mjs` | stdio MCP tools: capabilities, recommend, JEV check |
| `src/cli.mjs` | `scan · plan · apply · export · ladder · context · new · bootstrap · tooling · key · stacks` |
| `tools/migrate-deepseek-key.sh` | one-shot key migration; run as orca |
| `tools/prune-claude-lanes.sh` | replace the stale hand-written Lanes table with a pointer; run as orca |
| `tools/commit-tooling.sh` | review/commit the RTK + jCodeMunch files; run as orca |
| `tools/clean-global-claude.sh` | remove the duplicate brief line, fix worktree wording |
| `tools/clean-global-settings.mjs` | drop stale Caveman hooks; dry-run unless `--apply` |
| `tools/patch-dispatcher.mjs` | write a private dispatcher copy with a kimi) branch; `--check`; refuses the root file |
| `tools/stage-global-cleanup.sh` | copy the global config into `.cleanup/` for inspection |
| `public/exec-model.js` | execution event model: dedupe, late events, live adapters, deterministic simulation |
| `public/` | dashboard: Fleet/Projects/Tooling/Architecture tabs, picker, diagrams |
| `public/arch-model.js` | pure architecture command-center view model (states, blockers, tasks, edges) |
| `test/theme.test.mjs` | semantic theme tokens, exact dark/light palette, WCAG AA contrast, icon-control wiring |
| `test/architecture-hierarchy.test.mjs` | shared container, Hermes dispatch origin, JEV boundary, no assign-as-orchestrator action |
| `docs/ARCHITECTURE-COMMAND-CENTER.md` | design system, state precedence, motion, accessibility and verification |
| `docs/LLM-WIKI.md` | LLM-wiki pattern digest, key map and log-entry pattern adopted 2026-11-04 |

Routes: `/api/state`, `/api/strategy`, `/api/plan`, `/api/apply`, `/api/export`,
`/api/openrouter/{refresh,key}`, `/api/agents`, `/api/agents/probe`, `/api/agents/discover`,
`/api/capabilities`,
`/api/scaffold`, `/api/bootstrap`,
`/api/tooling`, `/api/projects/{name}/context`, `/api/projects/rescan`,
`/api/projects/{name}/activity`, `/api/projects/{name}/architect`, `/api/projects/{name}/deploy`,
`/api/routing/check`.

### Provider models (paid plans)

`scanAgents` merges the signed-in provider catalog into each agent's model list, so the dashboard picker
shows the plan's models rather than an empty list:

- `codex`: visible slugs from `~/.codex/models_cache.json` (fallback `gpt-6.1-sol`).
- `agy`: `agy models` run as the server user (orca), cached 10 min, with the static 1.1.18 list as
  fallback; `--model` is verified. The agy base flags keep `--dangerously-skip-permissions` because the
  dispatcher wraps agy in `script` and the generic default parser cannot see it.
- `grok`: visible API models from `~/.grok/models_cache.json` (fallback `grok-4.6`, `grok-4.5`).
- `muse`: known catalog ids (`muse-wonder-1.0`, `muse-spark-1.3`, `muse-spark-1.2`); no list subcommand.
- `dsh`: built-in DeepSeek account catalog `deepseek-v4-pro` / `deepseek-flash`; there is no `models`
  subcommand and **no `--model` flag**. Do not put `--model` in `DSH_FLAGS`; use `--profile headless` and
  select the model in the dsh profile itself.
  subcommand, and the account plugin refreshes the catalog at runtime.
- `pi` / `opencode`: unchanged; their free/OpenRouter routes are not the vendor plans.
- An empty strategy model is filled from the scan's provider default on load. Claude is the coordinator,
  not a dispatch lane, so it has no roster model entry.

The provider discovery changes `scan.mjs`, so restart the service after deploying it.

The dashboard is split into **Fleet**, **Projects**, **Tooling** and **Architecture** tabs
(`#fleet`, `#projects`, `#tooling`, `#architecture`; direct links work). The **Architecture** tab is a
command center built from the live scan, not a static diagram:

- **Header and project rail** — the global header carries the vector logo (`public/logo.svg`), the
  workspace/host, an overall run status and Refresh/Export. The rail stores one map per project plus
  the Fleet overview; each tab shows lane count, dispatch count and whether the project is checked.
  Selecting a rail map is **inspection-only** now: it does not silently check the project in Projects.
- **Orchestrator container** — one shared violet parent, not a third agent or model. Inside it,
  **Hermes** is the Agent Coordinator and the visible assignment/dispatch point, while **JEV** is the
  separately selectable Orchestration Partner. The container carries the shared objective, execution
  stage rail, availability, combined activity summary and Inspect action. Selecting any of the
  container, Hermes or JEV opens its own inspector.
- **Hermes** — managed task lanes, assigned agents and models, plan or saved-map order, returns, and
  the real Generate layout / Generator / Apply / Deploy controls. The plan-model selector sits here
  but is explicitly planning-only and does not replace Hermes or JEV; deploy remains a real,
  operator-triggered Orca action. The dispatch pipeline originates from Hermes and carries an
  `assignment · Hermes` label.
- **JEV** — independent routing check, on demand only. The view shows no invented approval or live
  activity, has no direct JEV→agent edge, and its bidirectional Hermes link stays static until a real
  exchange exists. The review-gate counts remain separate gate-push evidence.
- **Agent model panels** — one panel per registered agent or project lane, with the existing provider
  marks from `public/logos.js`, role, model, current task, state (`idle / queued / running / waiting /
  completed / failed`), measured progress when available (otherwise an explicit indeterminate
  marker), metrics and the latest real result. Selection uses cyan while execution state keeps its
  mint/amber/coral/violet meaning; selecting an agent also outlines its path through Hermes.
- **Inspector and activity** — the contextual inspector covers the container, Hermes, JEV, an agent,
  a task, a connection or the review gate. The expandable activity timeline shows real session control
  actions and recorded project/gate history. Selecting an agent highlights its Hermes assignment and
  result-return edges and gently dims unrelated branches.
- **Map controls** — drag to pan, wheel or `+`/`-` to zoom, `0` fit, `1` reset, arrow keys pan, and
  Tab/Enter selects panels or connections. A debounced resize switches between the 1000 px canvas and
  a stacked vertical flow; on mobile the inspector opens as a bottom sheet on demand.
- **Themes** — the three-icon header control offers Dark (default), Light and System. The choice persists in
  `localStorage`; System follows `prefers-color-scheme` live. Both themes use the same semantic
  background/surface/text/border/selection/orchestrator/success/warning/error tokens plus separate
  foreground/subtle-background/border triples for every execution state. Light mode keeps model brand
  marks on a dark neutral tile and the original logo on a contrasting light container. Theme switches
  are CSS-only, so pan/zoom, selection, progress and orchestrator state are untouched. Contrast
  checks are in `test/theme.test.mjs`; the theme tween is skipped under reduced motion.

The view model, tokens, state precedence and verification are documented in
[`docs/ARCHITECTURE-COMMAND-CENTER.md`](ARCHITECTURE-COMMAND-CENTER.md); the pure view model is
`public/arch-model.js` (unit-tested in `test/architecture-model.test.mjs`). It derives states only from real local evidence: scan readiness,
strategy enablement, dispatcher support, `capabilities` capacity/headroom, routing-log health,
project `fleet.json` lanes and `/api/projects/{name}/activity`. There is no invented percentage,
message or task. `running` requires either a provider-reported active run or an in-flight deploy
request; completion settles only after a real deploy response. Dispatch/return pulses are emitted only
while a real `/deploy` request is in flight; a layout request animates the orchestrator core instead.
The activity poll runs every 12 s while the tab is visible and stops when the tab is hidden or the
page is offscreen.

The shared container is a presentation hierarchy over the existing engine: the generated project docs still
carry the Claude/JEV/Hermes backend contract, while the Architecture view makes Hermes the visible
coordination and operator-triggered dispatch point. JEV has no live dashboard event stream, so it stays
Standby rather than showing an invented approval.

Project selection no longer auto-checks a project. **Generate layout** works on any project;
**Generator** and **Deploy to Orca** require the project checkbox in Projects; **Apply** runs the
deterministic routing gate and writes lanes/fallbacks/effort to the strategy and
`docs/agents/fleet.json` (with 600 backups). A rejected plan cannot be applied or deployed. **Deploy to
Orca** still creates supervised Orca workers via `orca orchestration worker-start` for codex,
agy→antigravity, muse and opencode; other agents are reported skipped, and a failed dispatch offers an
explicit **Retry deploy**. **Projects** keeps its per-repo **map** button; that modal still reads the
saved manifest, labels a strategy fallback, and polls the live activity strip while open.

Motion is CSS transform/opacity plus SVG; no new runtime dependency and no 3D/WebGL. The architecture
honors `prefers-reduced-motion`, has a manual Motion toggle, pauses loops when offscreen, and uses
static fallbacks for running, indeterminate progress and the logo halo. The existing GSAP/Anime CDN
scripts remain for the Fleet charts' optional polish.

The **Project tooling** panel reads `p.tooling` from `/api/state` and POSTs
`{ project, apply: true }` to `/api/tooling`; the server runs as orca, so the button really installs RTK
and jCodeMunch and trims the project `CLAUDE.md` to a pointer. It needs a service restart
to load the route.

## Decisions and why (do not silently reverse these)

| decision | reason |
|---|---|
| `env.sh` is the apply target, not the dispatcher | `agent-dispatch` reads `${VAR:-default}`, so an exported var wins; the dispatcher is owned by another user and unwritable |
| `baseFlags` is **derived** from the working flags minus the model token | dropping it once lost muse's `--disable-sandbox` and silently broke its shell |
| a model name must be one token | `"Muse Wonder"` leaked "Wonder" into `baseFlags` and composed `--model Muse Wonder`; `saveStrategy` now rejects whitespace in ids and newlines in flags. The native id is **`muse-wonder-1.0`** (from `muse exec "…" --model muse-wonder-1.0`); `Muse` was a truncation. Applied 16:48 |
| generated timestamps are ignored when diffing | `env.sh` and `fleet.json` carry a new timestamp each build; without normalization every preview shows drift and every Apply rewrites unchanged files |
| API plan copies are redacted | plan diffs echo whole dotfiles, so a secret anywhere in `~/.profile` was served by `/api/state`; the raw plan now never leaves the server except through apply |
| Serve targets the address the unit binds | a `127.0.0.1` target needs a loopback-bound process; the unit binds the tailnet IP |
| architecture art is the first flat SVG, not Three.js | no CDN/WebGL dependency, works offline and on mobile; cyan/violet/green/amber/coral separate the stages |
| one worktree per **task**, not per lane | the tooling already does this; two tasks in a lane would share a checkout |
| lanes are per project, and a lane needs ~3 logged dispatches | `grok` was a declared lane for days with zero dispatches; a hypothesis is not a lane |
| briefs are tracked in git | the gate scores a diff against the brief, so the brief must outlive the machine (sim-koreksi's `tasks/*` gitignore is the counter-example) |
| sim-koreksi docs ship on their own branch | its 22 local agent commits are unreviewed and did not pass the gate; a docs-only PR publishes the review without putting that history on `main` |
| money is never invented | tokens are parsed from real session logs; dollars appear only when a model has a listed price |
| OpenRouter offered only where it can work | `pi` native, `opencode` supported; `codex` needs a provider block; `agy`/`grok`/`muse`/`dsh` are vendor-locked |
| Hermes recommended inside a deterministic envelope; it did not dispatch (superseded 2026-11-10) | `data/routing-policy.json` filters coordinators, readiness, models, task type and max agents; the 2026-11-10 policy now makes Hermes the assignment verifier and dispatcher within Orchestrator-approved scope, while the Orchestrator keeps the decision and final acceptance. The UI still labels the Deploy control operator-triggered, not autonomous. |
| Generator is a separate deep path; deployment needs the Projects checkbox | the Generator reads a bounded repo digest; Generate layout stays metadata-only. Deploy runs an explicit, confirmed Orca worker-start per supported agent (codex/agy/muse/opencode); grok/pi/dsh are skipped, not silently remapped. |
| project controller = Opus 5.5 (Fable fallback) → OpenRouter free → heuristic | Claude CLI runs as the service user with `--model opus`; Fable is tried if Opus fails. `openrouter/free` reuses the existing key; the heuristic is the last resort. Plans carry primary + same-provider fallbacks; Apply writes fleet.json (Orca picks it up next dispatch). |
| model lists/defaults come from paid vendor catalogs | codex/grok caches, live `agy models`, muse ids, dsh account catalog; paid plan models are preferred over free OpenRouter ids |
| the key is referenced, never copied | `env.sh` does `$(cat ~/.config/agent2mind/openrouter.key || jq -r .openrouter.key ~/.pi/agent/auth.json)`; DeepSeek now follows the same pattern |
| bootstrap never runs `git init/add/push` | it lands in working trees with uncommitted work; it creates what is missing, appends lane tables between markers, and replaces only the derived LADDER (with a 600 backup) |
| reviewer role picks the gate's reviewers (primary + fallbacks, model/provider match); the audit reports pool, role and match in `## Reviewers` | the `hy3` role matched no lane and silently fell back to lane order with nothing reported |
| `muse` loses review capability after 5 JEV holds; `pi` covers gate reviews | a JEV-held muse review was cancelled at decision, stalling gates |
| `codebuddy` on `kimi-k3.1-pro` | Tencent hy models return 400 |
| `copilot` on the router pin `fusion` (`routerModels` in `data/agents.json`) | the Copilot-managed router picks the real model per run, so pin-vs-used comparison failed every run |
| advisory reviews are never held; failures recorded `unavailable`; only gate-created local reviews count | advisory reviews were cancelled at decision on JEV holds, and any package could mark itself advisory to skip JEV |
| gate questions routed by diff type | asking `access` of a docs diff produced 0.02 → escalate, which made escalate meaningless |
| JEV `escalate` or unavailable is advisory for routine and moderate impact (2026-12-06; quality-ladder Q1, merge `0b9faf8`) | 61% of 563 holds were JEV routing escalations — about who does the work, not the code; high impact still holds (`config.assessor.advisoryRoutine`, `via: 'policy-advisory-routine'`) |
| the reviewer writes only the review task's `.verdict.json`; the gate renders the report (2026-12-06; quality-ladder Q2, merge `4a7d39b`) | "report/verdict inconsistent" holds came from the old two-file reviews; old reviews are still checked with `consistent()` |

## Machine facts

- The agent shell is **bwrap-sandboxed**: PID 1 is `bwrap`, its own PID namespace, no sudo
  (`NoNewPrivs: 1`), and `/home/orca` is unreadable. `systemctl` still reads host state, but you cannot
  signal or edit host services from it. Writes to orca's configs go through the dashboard API, which
  runs as orca.
- `orca` uid 999; **no sudo** (`no new privileges`). Install/write outside orca's home is `mlk`'s job.
- Git metadata is split by ownership: `.git/objects` is mlk-owned; objects written by earlier orca
  sessions live in `.git/objects-orca` and are read through `.git/objects/info/alternates`. The old
  reflog is `.git/logs-orca`. Do not delete either — deleting them loses history. New commits write to
  the normal store.
- `/home/orca` is `750` — inside the sandbox it appears as `nobody:nogroup` because orca's uid is
  unmapped. Code in `/home/mlk/projects/agent2mind` is mlk-owned with an ACL giving `orca` rwX, so both
  can work; `chmod`/`chown` from orca will fail (expected).
- `codebuddy` (Tencent CodeBuddy Code) has been installed as orca since 2026-10-28 →
  `/home/orca/.local/bin/codebuddy`, and Orca v1.4.243 lists it as a native agent. It joined the
  agent2mind roster on 2026-10-30 (`review & second opinion`, 0 dispatches, model flag unverified).
  Paths and the PATH/fallback reasoning: `docs/CODEBUDDY.md`.
- Shared CLI installs live in `/home/mlk/projects/agent2mind/.agents` (symlinked into `.agents/bin`),
  because the agent shell cannot write `/home/orca/.local` and `/home` is nearly full. The repo ACL
  gives orca rwx, and `scan.which()` searches `.agents/bin`. Installed 2026-10-30: `kimi` 2.4.1
  (`.agents/kimi-code`, auth via `kimi login`) and `mmx` 1.0.28 (`.agents/npm`, auth via
  `mmx auth login`). Neither is in `agent-dispatch` yet; kimi is a dashed inactive node until it gets
  a branch.
- Cline 3.0.74 is installed in the shared repo tree at `.agents/cline`, symlinked as
  `.agents/bin/cline`; authenticate with `cline auth` as the account that will run it. Cline has a
  headless path (`cline --yolo --json`), but no Orca agent id and no `agent-dispatch` branch yet.
- MiniMax Code 0.7.2 is installed as **mlk** at `/home/mlk/.minimax-code/bin/mcode` (default model
  `minimax/MiniMax-M3.1-Flash`). The orca service cannot use that copy: reinstall as orca, then
  `scan.which()` picks up `~/.minimax-code/bin`. No `agent-dispatch` branch yet.
- Ports 443 and 8443 are Caddy/ruang-koreksi. **7317** is ours; **8444** is Tailscale Serve.
- Tailnet: `mlk-server` = `100.91.241.104` = `mlk-server.tailabef2d.ts.net`; LAN `192.168.18.88`.
  `mlk-ai-desktop` (Windows) is the active desktop; the iMac is usually offline.
- `agent-dispatch` = `/usr/local/bin/agent-dispatch`, owned by `nobody:nogroup` (unmapped root) — propose
  patches, never edit.
- Jev: the gate in use is `/usr/local/bin/gate-push` (logs to `/var/log/jev/gate.jsonl`); `jev-gate` is a
  newer variant nothing calls. A patched gate lives in `sim-koreksi/docs/agents/gate-push`.
- Reviewer role, 2026-12-05 (operator, `data/roles.json`): primary `opencode-go/glm-5.3-flash`,
  fallbacks `azure/grok-4.7` (pi lane) then `kimi-k3.1-pro` (codebuddy lane). The gate's first
  reviewer and replacements follow it, matched on lane model and provider; the fleet audit reports
  the pool, role and match in its `## Reviewers` section.
- `pi` (`azure/grok-4.7`) is the reviewer role's first fallback after the primary
  `opencode-go/glm-5.3-flash`, before `kimi-k3.1-pro`; `muse`
  has no review capability (removed after 5 JEV holds as gate reviewer, operator 2026-12-05).
- `codebuddy` is pinned to `kimi-k3.1-pro` (Tencent hy models return 400), verified.
- `copilot` runs the router pin `fusion` (`routerModels: ["fusion","auto"]` in `data/agents.json`):
  lane re-verify accepts any later copilot run whatever model the router picked, and the audit
  reports `router-pin` info instead of `pin-used-drift`.
- Advisory reviewer `adk-pilot` runs on Azure OpenAI `gpt-6.1-sol` (fallback `gpt-6-astra`), under
  evaluation until 2026-12-19 or 10 gates (`tasks/reviews/adk-pilot-evaluation-2026-12.md`).
  Advisory reviews never block or hold a gate: JEV `unsure` or `unavailable` → the advisory
  review proceeds; JEV `objects` or a dispatch failure → recorded `unavailable`; an advisory review
  that fails after it ran (AR4) → recorded `unavailable`, and only gate-created local reviews count
  as advisory.

## Landmines already hit (cheap to avoid now)

- **The dashboard has had two instances at once** (systemd on the tailnet + a manual loopback one).
  Restarting "the dashboard" via a request kills whichever instance answered. Check `ss -lptn` and kill
  by port/pid from the host; do not assume `systemctl` owns the loopback listener.
- **`POST /api/agents/probe` was a privileged exec surface.** `probeBin` resolves the `bin` argument with
  `which()`, which `path.join`s every PATH dir; `../../../../home/mlk/...` therefore executed a repo
  script as orca. It was used once to migrate the DeepSeek key. `which()` now rejects anything that is
  not a bare command name, and `addAgent` validates the same shape; a unit started before that commit
  still has the old behaviour until restarted.
- **Tailscale Serve target must match the bind address.** `127.0.0.1` + `HOST=100.91.241.104` = 502.
- Apply writes `.agent2mind.bak.*` copies next to the target. Those can contain secrets; the DeepSeek
  migration sanitized the old ones, and new backups are written mode 600. Any future secret migration
  must do the same.
- **My `/tmp` is a private tmpfs**, wiped between tool calls — never hand the user a `/tmp` path.
- `pkill -f "node src/server.mjs"` matches its own shell; kill by port (`ss -lptn 'sport = :7317'`).
- In `String.replace`, a replacement containing `$'` expands to the suffix — it duplicated `app.js` once.
  Use a function replacer.
- Top-level `return` in an ESM module is a syntax error (the `key set` path).
- A datalist of hundreds of models is unusable → modal picker with search/filter/sort.
- `gate-push` wants `Files:` at **column 0** and stops at the first line not starting with `-`; a comment
  between the label and the bullets silently empties the scope list.
- OpenRouter requires the key to afford the requested `max_tokens`; a 402 can happen with credit left.
- **Bootstrap never commits.** `.agent-setup.sh` is created in the main checkout, but `agent-dispatch`
  builds each worktree from the base branch; an uncommitted hook is invisible to the worker.
  `git ls-files -s .agent-setup.sh` must show `100755` before the hook counts.
- **`agent-dispatch` does not source `env.sh`.** A manual run must `source ~/.config/agent2mind/env.sh`
  first; otherwise `OPENCODE_FLAGS` falls back to the dispatcher's stale
  `opencode/deepseek-v4.1-flash-free` default and the OpenRouter key may not be exported. The 2026-10-26
  opencode smoke was run with the source.
- **A shell loop over `/home/orca` as `mlk` silently does nothing** — the glob is unreadable and
  `[ -d ]` skips every iteration. A heredoc with an indented `EOF` also hangs in PS2. Use
  `tools/commit-tooling.sh` with `sudo -H -u orca` instead of ad-hoc loops.
- **A new `src/`, `data/`, `public/` or `tools/` file with mode 600 puts the orca service into a
  restart loop** (`EACCES: open …/src/activity.mjs`), which looks like “the server is not loaded”.
  Run `chmod 644`; `test/readable.test.mjs` now guards the whole tree.
- Seeding rule bug (fixed): projects with zero history were marked `apply: true`.

## Open items

1. **`sim-koreksi` tooling commit** — the helper skips it by default. If you did not pass
   `--include-sim-koreksi`, its `RTK.md`/`.codex`/policy changes are still uncommitted, alongside the
   22 unpushed agent commits. Decide whether to commit there, move them to a branch, or leave them.
2. **Apply the pointer trim + clean global config.** Run `sudo -H -u orca node src/cli.mjs tooling
   --all --yes` (trims each project `CLAUDE.md` to a pointer), then `tools/commit-tooling.sh --commit`
   (sim skipped). Separately, stage `~/.claude/settings.json` and `~/.claude/CLAUDE.md` to `.cleanup/`
   for inspection: the audit reports 4,448 tokens of settings bloat and a `table acceptance` scope
   leak in the global CLAUDE.md. Edit with backups only after reading them.
3. **Rotate the DeepSeek key** (it was exposed in plan diffs before the migration).
4. **`smartlib-basic` bootstrap** — the 16:43 export shows its setup hook as present
   (`Missing —`), but that only checks the main checkout. Confirm it is **committed**
   (`git ls-files -s .agent-setup.sh` → `100755`) and the lane table is present; if not, run
   `node src/cli.mjs bootstrap smartlib-basic --yes` and commit the hook. Its 24 dispatches ran with
   *no* Python deps installed.
5. **sim-koreksi docs** — PR **#58** is open from `docs/fleet-review` (commit `6283b35`) against
   `origin/main` (`22ae551`): four docs, no agent commits, mergeable. Review/merge when ready. The 22
   local agent commits stay local, or go to a private `wip/` branch after a secret scan — never straight
   to `main`. The PR body flags that `agent-dispatch.patch`'s opencode fallback predates the current
   OpenRouter model and should be updated before applying.
6. `codex` on OpenRouter — **deliberately deferred.** Recipe (from
   <https://openrouter.ai/docs/cookbook/coding-agents/codex-cli>): `model_provider = "openrouter"`,
   `model = "openai/gpt-6.1-sol"`, and a `[model_providers.openrouter]` block with
   `base_url = "https://openrouter.ai/api/v1"` plus command-based auth reading
   `~/.config/agent2mind/openrouter.key` (command auth, not `env_key`, so Codex fetches the catalog).
   The model id would change from `gpt-6.1-sol`, and agent2mind has no apply target for
   `~/.codex/config.toml`. Only worth it for OpenRouter routing/failover/spend visibility; codex is
   already native and working on `gpt-6.1-sol`.
7. **Live activity + project controller** — restart `agent2mind` to load `/api/projects/{name}/activity`,
   `/architect` and `/deploy`. Check the project in Projects, open Architecture, choose the plan model,
   then **Generate layout** (metadata) or **Generator** (reads the codebase). Apply writes strategy
   lanes + `fleet.json`; Deploy to Orca creates workers. Claude CLI → `openrouter/free` → heuristic;
   Orca agents map codex, agy→antigravity, muse, opencode; grok/pi/dsh are skipped. Phase 2 (live
   worker/task state) is deferred.
8. **JEV live activity** — the dashboard exposes JEV's defined on-demand role but no live JEV event
   stream. The panel stays **Standby** and has no direct agent edges. If a real JEV log/event source is
   added later, wire it into `deriveJev()` and only then animate the Hermes–JEV link; never synthesize
   approvals or probability.
9. **Provider model discovery** — the same restart loads codex/grok caches and live `agy models`; hard
   refresh and check the agy dropdown. `agy` now defaults to the first paid-plan model and keeps
   `--dangerously-skip-permissions` when the model is applied.
10. **Next build: CSRF / DNS-rebinding guard (all POSTs).** Without `A2M_TOKEN`, `authorized()` only
    checks for a loopback peer, and the operator's own browser is a loopback peer. So any web page they
    open can send a `text/plain` POST, which needs no CORS preflight, to `127.0.0.1:7317/api/admin/run`
    or any other write route. `body()` parses it without checking content-type. `Host` is never
    validated, so DNS rebinding also works. Fix in one place at the top of the handler for
    POST/PUT/DELETE: (a) `Host` must be `127.0.0.1|localhost|[::1]:PORT` or the configured `HOST`;
    (b) a present `Origin` must match it; (c) require `content-type: application/json`. Return 403 and
    add a regression test (foreign `Origin` → 403, `text/plain` → 403, same-origin JSON → 200).
    `public/app.js` already sends JSON. Pair it with a `SameSite=Strict` check on the `a2m` cookie.
    The admin actions themselves need no change: fixed allowlist, no sudo, no browser-supplied args.
    If an "install CLI" action is ever added, make it an allowlist of exact `pkg@version` entries.
11. **Version / build badge** — the header chip beside "Fleet command" shows `v<version> · <sha>`, and
    hovering it shows branch, commit time, start time and Node version. The footer shows the full
    label. Both turn amber with "restart" when the checkout HEAD moved past the commit the service
    started from. Served by `GET /api/version` (`src/build-info.mjs`). Git runs with
    `-c safe.directory=<root>` because orca serves mlk's checkout. Packaged installs without `.git`
    can set `A2M_BUILD`.

## Next session, first three commands

```bash
cd ~/projects/agent2mind
systemctl status agent2mind --no-pager
curl -s -o /dev/null -w '%{http_code}\n' https://mlk-server.tailabef2d.ts.net:8444/   # 401 is healthy
```

Then, as orca — from mlk that means `sudo -u orca node ...`:

```bash
cd ~/projects/agent2mind
sudo -u orca node src/cli.mjs plan                    # expect "0 file(s) would change"
sudo -u orca node src/cli.mjs bootstrap smartlib-basic  # dry run, then --yes
```

The dashboard should show **0 pending changes**; if it still shows timestamp-only diffs, the unit is
running the pre-15:44 code. `npm test` runs the 147-test `node:test` suite.

### Adding an agent later

When a new CLI is installed but not yet enabled, keep the diagram honest:

1. Add it to `data/agents.json` (and the `DEFAULT_AGENTS` fallback in `src/agents.mjs`) only when it
   should join the roster; until then list it in `INACTIVE_AGENTS` in `public/app.js` so it appears as
   a dashed inactive node.
2. Add its provider id to `AGENT_LOGO` in `public/app.js` and its path to `public/logos.js`. Unknown
   ids already fall back to a 20 px initial badge, so the diagram does not break.
3. Add a model source in `src/providers.mjs` if the vendor exposes a catalog; otherwise keep the
   strategy model empty and show the active default when discovery is available.
4. Re-run `test/readable.test.mjs` (the service runs as orca and cannot read 600 files).

CodeBuddy Code was the live example: installed and authenticated as orca on 2026-10-28 while absent
from `data/agents.json`; the owner added it to the roster on 2026-10-30, still with 0 dispatches.
`docs/CODEBUDDY.md` records what is done and what remains.

_2026-11-24, Settings → AI Models & Agent Roles: centralized role-model page under the Settings tab —
five global roles (Orchestrator, Assistant/Hermes, JEV Decision, MS Decision, Reviewer) with
provider/primary/fallback/reasoning/temperature/token/timeout/retries, a real connection test,
Save/Apply/Restore, reviewer policies (Disabled/Advisory/Automatic/Mandatory with high-impact forced
review), and model-usage + fallback logging to <state>/model-usage.jsonl. Modules src/role-config.mjs,
src/role-apply.mjs, src/role-validate.mjs, src/role-runtime.mjs; endpoints /api/roles*; public/roles.js.
JEV and MS Decision models stay pinned at runtime (jev-latest, microsoft-decision-1.1) — recorded but not
yet wired into the assessor. Full suite 936 pass / 0 fail._

_2026-11-25, five named provider catalog kinds (plan provider-catalog-five rev 3 / PC1): `qwen`, `zai`,
`kimi`, `deepseek` and `tencent-hunyuan` join `PROVIDER_KINDS` as registration choices only — nothing is
auto-registered or authenticated. All are API-key (Bearer) over OpenAI-compatible `/models`
(`src/provider-discovery.mjs` + `probeUrl` in `src/provider-vault.mjs`): Z.ai `https://api.z.ai/api/paas/v4`
(GLM Coding Plan is `…/api/coding/paas/v4` — explicit endpoint override, plans stay separate), Kimi
`https://api.moonshot.ai/v1` (Moonshot API platform, not the Kimi Code subscription), DeepSeek
`https://api.deepseek.com`, Tencent Hunyuan `https://api.hunyuan.cloud.tencent.com/v1` (docs say new model
purchases/capabilities are moving to TokenHub; the classic Hunyuan API is kept, TokenHub not implemented).
Qwen/Model Studio (`DASHSCOPE_API_KEY`) has no default endpoint: the base is workspace- and region-specific
(`https://{WorkspaceId}.<region>.maas.aliyuncs.com/compatible-mode/v1`) and the key must match the region, so
`validateProvider` requires an explicit endpoint for kind `qwen` and rejects the `{WorkspaceId}` template —
note `new URL` parses brace templates, so the generic URL check alone cannot catch it; that kind-specific
rule is the one edit outside the brief's Files list (src/provider-registry.mjs, flagged to the lead).
Adapter support was NOT broadened: no new kind is in any `ADAPTERS.supports` list, so registration support
does not imply worker binding compatibility; the letter-icon fallback is kept (no artwork added).
Tests: `test/providers-five.test.mjs` (10) proves URLs, Bearer headers, 401/403 failure, overrides, model
parsing, kind exposure via `providerState().kinds` and unchanged binding support with no real network.
Open item for the lead: `test/architecture-view.test.mjs:755` asserts every `PROVIDER_KINDS` entry renders
an `/icons/providers/<kind>.svg` in the register picker, which fails for the five new kinds because the
brief forbids artwork and keeps the letter-icon fallback (they pass on the base commit). Resolving it
needs a Files extension — either narrow that assertion to allow the letter tile when no icon file exists,
or add neutral monogram SVGs. Full suite at this diff: 946 tests, 943 pass, 1 new fail (the icon assertion
above), plus the two pre-existing host issues reproduced at the base itself:
`test/assessment.test.mjs:486` classifier (auth vs task, fails at base in this environment) and the
`architecture-view.test.mjs:432` 60s authorization timeout (flips between failed and cancelled under load)._

_2026-11-25, roles R2 (plan roles-provider-selection rev 1): `/api/roles` now passes each registered
provider's `models` through exactly as `providers.json` holds them (object or string rows; a row
without models reads as `[]`). `POST /api/roles/apply` no longer forwards blindly: `RV.validateRoleAssignment`
(new in `src/role-validate.mjs`) rejects unknown roles, unregistered providers, empty/whitespace models
and models absent from a provider that lists any — 400 with one distinct error per cause, fails closed.
On success the route returns the readback `{ok, roleId, provider, model, before}`: `before` is the
previously applied model for the file-backed roles (orchestrator/hermes, from `RA.readRole`;
`writeClaudeModel`'s own before wins when present) and, for the runtime roles (jev-decision,
ms-decision, reviewer) which have no file target, apply now records `{provider, model}` into
`roles.json` via `RC.saveRoles` with `before` the previously recorded model. Apply writes target the
agent home (`AGENT2MIND_AGENT_HOME`/HOME from `src/paths.mjs`), not the raw process HOME. `/api/roles/save`
still goes through `RC.saveRoles` (normalization + backups unchanged); restore/backups untouched.
New `test/roles-routes.test.mjs` (8) covers 401s, the four 400 causes plus two more, the GET models
passthrough, listed/deployment model successes with readback, and the runtime-record path.
Scoped run: 22/22 (5 role files). Full suite at this diff: 954 tests, 953 pass, 0 fail, 1 cancelled —
the cancelled one is the known `architecture-view.test.mjs:432` 60s timeout, reproduced identically
at base (b1a1b26) with this diff stashed._

_2026-11-25, sixth provider catalog kind `gemini` (plan gemini-provider rev 1 / G1): Google Gemini
(AI Studio) joins `PROVIDER_KINDS` as a registration choice only — nothing is auto-registered or
authenticated. API-key (Bearer) over the OpenAI-compatible layer
`https://generativelanguage.googleapis.com/v1beta/openai` (`src/provider-discovery.mjs` +
`probeUrl` in `src/provider-vault.mjs`, `GET <base>/models`); `canonicalEndpoint` fills the kind
path from an origin-only endpoint while explicit operator endpoints win. Model ids pass through
exactly as returned, keeping the `models/` prefix; the key comes from Google AI Studio and only
`GEMINI_API_KEY` is read (the older `GOOGLE_API_KEY` alias is not). Vertex AI is a
different auth surface (OAuth service account) and is out of scope. Adapter support NOT broadened;
letter-icon fallback kept, no artwork. Tests: `test/providers-gemini.test.mjs` (10) mirrors the
five-kind coverage with no real network._


_2026-11-28, T31:_ `agent-dispatch` sources `~/.config/agent2mind/env.sh` on every run (line 28). Plain
`export X="value"` there replaced the per-project lane flags that `bin/agent-project` passes, so copilot ran
Auto (GPT-6-Luna/Terra) instead of mai-code-2, codex gpt-6.1 instead of 6.2, agy Flash instead of Hydrogen.
`env.sh` now writes `export X="${X-value}"`; `readEnvFlags` unwraps it. Copilot's own session log
(`~/.copilot/session-state/*/events.jsonl`, `session.shutdown`) records the model actually used.

_2026-11-29, env.sh guard (orchestrator security exception, 5 rounds; codebuddy, kimi, opencode, dsh):_ `env.sh`,
`~/.profile` and `~/.bashrc` are sourced as shell code, and agent values were written into them unescaped. Save now
rejects `$`, a backtick, `"`, `\` or `}` in model, model flag, effort and flags (`shellUnsafe` in `src/strategy.mjs`);
a hand-edited value like that is left out with a comment. Provider exports (`src/provider-registry.mjs` `envLine`)
escape every catalog value; the only command substitution is the vault key reference, recognised by a random
per-call marker (a catalog value cannot forge it); export names are re-checked; values with CR/LF are dropped.
Open notes: glob characters in flags are still allowed (`[` is legal in model ids); duplicate error text for a newline.

_2026-11-29, T32 (add an agent without a root edit):_ `node tools/patch-dispatcher.mjs --agent generic --out <copy>`
writes a dispatcher copy with one generic fallback: an agent without its own branch runs `A2M_RUN_<ID>` from env.sh
(word-split, `set -f`, never eval'd; `run_template` exported to the child shell). agent2mind writes `A2M_RUN_<ID>`
for agents with a headless `run` contract and no built-in branch (kilocode: `kilocode run --auto`). `dispatchable`
now comes from the real dispatcher: built-in branch, or generic branch + template + a passing live test
(`POST /api/agents/<id>/verify {live:true}`); an unreadable dispatcher keeps the registry value. Not yet done: the
operator installs the generic copy once with sudo; the Fleet Test button (UI) follows. Until then kilocode shows
`dispatchable: false`, which is the truth.

_2026-11-30 correction: the provider is **Tencent** (kind `tencent`, label "Tencent (CodeBuddy)"; the operator's
plan is CodeBuddy Pro at codebuddy.ai/profile/plans-usage, recorded in `data/capacity.json`); `workbuddy` and `codebuddy`
load as aliases. codebuddy quota errors classify as credits (`quota_balance_exhausted`, 20097) or rate_limit
(`frequency limit`) in `src/delegation.mjs`. Plan `tasks/tencent-provider.plan.json`. The T33 note below is history._

_2026-11-29, T33 (WorkBuddy):_ codebuddy is the CLI/agent; its provider is WorkBuddy (Tencent). The provider kind is
now `workbuddy` (`KIND_ALIASES` reads an old `kind: codebuddy` entry as `workbuddy`, same id/key/binding); env names
stay `CODEBUDDY_API_KEY` / `CODEBUDDY_BASE_URL`, the endpoint is optional. codebuddy stays on its **native** login
(operator). agent2mind never probes or lists models with a WorkBuddy/Token Plan key: Tencent's Token Plan terms allow
the key only inside supported AI tools, not automated or non-interactive calls; the provider form shows that warning.
codebuddy takes `--model`; its ids come from `codebuddy --help` ("Currently supported: (...)"); reviews run on hy3.

## Next session: per-role configuration (written 2026-11-29 for a fresh session)

**Start here.** The operator wants more configuration per role in Settings - orchestrator, assistant (Hermes),
decision (JEV + MS Decision), reviewer - starting with **effort** and **fallback model per role** (operator
2026-11-29). This is PRD T20 (role check), T22 (role profiles) and T21 (model-neutral orchestrator); read those rows
in `docs/prd/2026-11-27-autonomous-loop.md` first, then this section.

**What is live now (main, pushed):**
- Settings tab: role cards + the operator's table design (Role | Provider/Model | Action; icon toggle; live edited
  values; footer reports only real test state). Files: `public/roles.js` (CSS inline at the top), `public/index.html`.
- Role data: `data/roles.json` (`AGENT2MIND_ROLES` overrides), schema and defaults in `src/role-config.mjs`:
  `ROLES = orchestrator, hermes, jev-decision, ms-decision, reviewer`; each role has `provider, model, fallback[],
  reasoningEffort, temperature, maxTokens, timeoutMs, retries` (+ `reviewerPolicy` for reviewer). `roleConfig()`
  merges saved over defaults; `saveRoles()` backs up.
- Validation/test: `src/role-validate.mjs` (connection + model availability through the provider registry, no new
  network code). Apply: `src/role-apply.mjs`. Runtime log: `src/role-runtime.mjs` (configured vs actual model,
  fallback transitions, one JSON line per use).
- API: `/api/roles` (+ `/api/roles/apply`, backups/restore) in `src/server.mjs`.

**Done 2026-11-30 (plan `role-effort-fallback` r8, branch `claude/role-effort-fallback`):** effort + fallback
per role are applied for real - see GUIDE 4.11 for the per-role table. Modules: `src/role-capabilities.mjs`
(what each runtime supports, from R0 evidence `tasks/role-effort-fallback.R0.md`), `src/role-validate.mjs`
`validateEffortAndFallback`, `src/role-apply.mjs` `writeClaudeRole` / `writeHermesModel`, `src/mai-decision.mjs`
deployment fallback, `src/review-gate.mjs` reviewer fallback, Settings effort select + fallback picker in
`public/roles.js`. Reviews: codebuddy accept, dsh reject -> fixed -> accept (`tasks/reviews/role-effort-fallback-*`).
Not live until merged, services restarted and Hermes Apply clicked (operator setup: openrouter
google/gemini-3.1-flash-lite; fallbacks google/gemini-2.5-flash, deepseek deepseek-v4-pro, openrouter z-ai/glm-5.1).
Follow-ups F1-F7 in the plan file (F1: compact JEV request, head-to-head 2026-11-30). Done 2026-12-06 (PPO T0–T7):
named profiles and per-project apply — see "2026-12-06 — Per-project orchestrator owners" above.

**The gap as it was (2026-11-29, historical):**
- Both fields already exist in the schema and can be typed as free text under "Advanced settings" in
  `public/roles.js` (~lines 267-370: `data-f=fallback` comma list, `data-f=reasoning` text).
- Nothing applies them: `src/role-apply.mjs` does not read `reasoningEffort` or `fallback`; `role-runtime.mjs`
  only logs a fallback transition. So today they are stored but have no effect.
- Needed: (1) per role, an effort **select** offered only when the role's runtime/model supports it (values from
  the provider/model, never invented: e.g. Claude Code effort for the orchestrator, `reasoning_effort` for
  OpenAI-style APIs; none for a model without it) and a fallback **model picker** from the provider catalog (not
  free text), ordered, max a few entries; (2) apply them for real per runtime: orchestrator via
  `~/.claude/settings.json` / project `.claude/settings.json` (done 2026-12-06, PPO T4), Hermes and JEV/MS Decision per
  call (find where `roleConfig(..., 'hermes' | 'jev-decision' | 'ms-decision')` is consumed - `src/assessment.mjs`,
  `src/jev.mjs`, decision callers) and try the fallback list on a provider failure, logging through
  `role-runtime.mjs`; reviewer: map to the dispatched reviewer agent's flags; (3) T20 role check validates the
  effort value and that each fallback is available before Apply; (4) tests per role.

**Rules that must keep holding:**
- Test / Test all never save or apply. Incident 2026-11-27: the Settings tab wrote `gpt-6.1-sol` into
  `~/.claude/settings.json` (restored to `claude-opus-5-5` 2026-11-28). Claude Code runs Anthropic models only.
- Every write is backed up (`.agent2mind.bak.<ts>`, mode 600); provider keys stay in the 600 vault; `env.sh`,
  `~/.profile`, `~/.bashrc` are shell code - values pass `shellUnsafe` (`src/strategy.mjs`).
- Plans skill-first; Hermes + JEV check; reviewer first, orchestrator validates; security/config work is done by the
  orchestrator with two independent reviewers; merge/push needs the operator's approval.

**Also live from this session (2026-11-29):** env.sh shell guard; T32 generic dispatcher (installed by the operator;
kilocode dispatchable through `A2M_RUN_KILOCODE`, live test passed); T33 WorkBuddy provider (codebuddy stays
native, hy3 for reviews; never probe a WorkBuddy key - Tencent Token Plan terms); cli-models cache keyed by parse
mode; Fleet live Test button (if merged - check `tasks/ROUTING-LOG.md`).

**Open follow-ups (small):** a failed Apply counts as "tested" in the Settings footer; glob characters allowed in
flags; `patch-dispatcher --check` keys only on the helper; a failed (not completed) review job has no stale check;
probeBin concatenates stderr, so a CLI warning could seed modelFlag; a full Apply would rewrite three bedool files
(unrelated drift, not applied). Backlog: T16 a2m-priv, T7 (needs D2), T13e.
