# Live execution synchronization

The Architecture dashboard is one view of one authoritative execution state. This document is the
contract for that state: where it comes from, how updates are ordered, what each lifecycle stage
means, and how to verify it end to end.

## One state, several readers

`src/live-state.mjs` (server) and `public/live-store.js` (browser) define the same schema and the same
lifecycle vocabulary. `test/live-store.test.mjs` fails if the two vocabularies drift.

```text
agent-dispatch worktree status/log ─┐
                                    ├─ src/live-state.mjs ── /api/live/state ── public/live-store.js ── every view
Orca task/worker/gate snapshot ─────┘        (SSE) /api/live/stream ──────┘
```

* The server keeps one feed per source (`dispatch`, or a selected Orca run). A feed holds the current
  task records, agent availability, review state, counts and a bounded ordered message ring.
* Every authoritative change gets a monotonically increasing `seq` and a `revision` that only grows
  when state changes. A snapshot has a `bootId`; a new server process gets a new `bootId`.
* The browser applies updates only through `LIVE_STATE`. Panels, task lists, counters, review gate,
  inspector, timeline and animation hints all read the records the store just accepted.
* Simulation is a separate store (`EXEC_MODEL`) with `source: "simulation"`. The live store rejects
  simulated messages and simulated task ids never enter live counts.

Transport is not the state. SSE is preferred because it carries a meaningful change in well under a
second. The existing polling path is preserved and now reads the same endpoint incrementally:

| path | interval | notes |
|---|---|---|
| SSE | push, normally < 1 s | server reads the source every 1.5 s (dispatch) or 3 s (Orca); a reconnect starts with a fresh snapshot |
| stream reconciliation | every 10 s | reads `?since=<seq>` from the same feed and requests a snapshot on a gap |
| polling fallback | 2 s active / 5 s idle / 10 s hidden | exponential backoff to 20 s after failures; used when `EventSource` is unavailable or the endpoint is absent |
| legacy `/api/runs` | 3–4 s | only when `/api/live/state` returns 404, so an older server keeps working |
| heartbeat | 15 s | proves connectivity and confirms the client's revision; it is **not** evidence that a task is progressing |

The stale threshold is 30 s. The connection pill shows `Connected` with the last successful
synchronization time, `Reconnecting…`, `Stale`, or `Disconnected · stale`. A stale/disconnected state
retains the last known records, labels them, stops working animations, and marks agent execution
`unknown` instead of converting it to idle or completed.

## Lifecycle vocabulary

`queued`, `verifying_assignment`, `dispatching`, `running`, `waiting`, `blocked`, `verifying`,
`awaiting_review`, `awaiting_orchestrator`, `awaiting_human`, `cancelling`, `completed`, `failed`,
`cancelled`, `unknown`.

Important edges:

* `running` requires the source to report an agent process/worker as live. A dispatch request is at
  most `dispatching`. A `setup` phase is dispatch preparation, not agent execution.
* A zero exit is `completed`, never `accepted`. `verification` and `review` are separate fields.
  `accepted` stays false unless a source explicitly records acceptance.
* `failed` keeps the attempt in `attempts[]` and puts the result in
  `review.state = "awaiting_orchestrator"`. Hermes may recommend, but the Orchestrator decides.
* `verifying_assignment`, verification and review states do **not** start a working animation.
* Unknown source states remain `unknown`; they are never coerced to `queued`, `running` or `idle`.
* Attempt identity is stable (`attemptId`). A late update for a previous attempt is counted and
  ignored; it cannot overwrite the current attempt. Attempt history is bounded at 20 per task.

Agent availability (machine scan), agent execution (task records), agent connection (source
connectivity) and historical failure are separate fields. A failed attempt from yesterday does not
make a currently ready agent look failed.

## Counts and scopes

`countsFromTasks` / `LIVE.countsFor` always derive from the task records used by the task views.
`scope` is the selected project (or the selected Orca run) and `fleet` is every live task. A project
view shows both when they differ (`N active fleet-wide`). The Orchestrator counts line, run line,
review-gate pending count, orchestrator inspector and current-task list all use these records. The
gate's historical accept/escalate counts remain all-time routing evidence and are labelled as such.

## Reconnect, gaps and restarts

* An SSE connection receives a snapshot before any patch. There is no snapshot/subscription race:
  the feed does not start polling a new subscriber until the snapshot has been sent.
* A patch whose `seq` is not `store.seq + 1` sets `needsResync`; the client fetches
  `/api/live/state` and replaces state from a snapshot. Duplicate and older `seq` values are ignored.
* A reconnect receives a fresh snapshot, not the decorative backlog. Snapshot application never emits
  per-task animation effects. The timeline gets one `state.sync` row with the restored task count and
  an honest count of updates that were not replayed.
* A backend restart changes `bootId`. The client archives records absent from the new snapshot,
  replaces the task set and clears sequence state before marking the source connected again.
* A heartbeat with a newer revision than the client requests a snapshot; a heartbeat alone never
  advances a task.

## UI preservation and actions

* Only affected cards/strips are patched. The map viewport, arrangement, selection, expanded
  sections, drawer state, inspector scroll and output scroll are preserved.
* Output auto-follows only when the user is already at the bottom. Scrolled-up output shows a
  `New output — follow` control instead of forcing the view down.
* The selected execution task and the open inspector update in place. Keyboard focus is restored
  after an inspector refresh.
* Live dispatch/cancel/retry are not exposed as actions because the source is read-only. The inspector
  says so and distinguishes a requested cancellation (`cancelling`) from a confirmed one. Plan,
  Apply and Deploy keep their request → pending → acknowledged/failed states.
* Live/simulation is labelled in the header, the simulator controls and the map overlay. Simulation
  events never enter live records.

## Verification

```bash
npm test
node --check src/live-state.mjs
node --check public/live-store.js
node --check public/app.js
node tools/live-demo.mjs        # headless Chromium + disposable fixture
```

`test/live-state.test.mjs` covers normalization, lifecycle edges, attempts, counts, availability and
feed ordering/recovery. `test/live-store.test.mjs` covers the browser store: duplicate/stale/gap
handling, late attempts, reconnects, heartbeats, bounded buffers, output and live/sim isolation.
`test/live-sync.test.mjs` runs complete transitions through feed → client → derived views.

`tools/live-demo.mjs` creates `.harnesskit/live-demo`, starts a private dashboard on port 7417, drives
headless Chromium over CDP, changes only `.agent-status` files and writes screenshots plus
`transcript.json` to `docs/screenshots/live-demo/`. It covers assignment verification → dispatching →
running → waiting → verifying → awaiting review → completed, opens the task inspector, kills and
restarts the backend, verifies `Disconnected · stale`, restores state, switches to fleet scope and
finally proves the simulator is separately labelled. No page reload is used after the initial
navigation. Override the browser with `CHROME_BIN` and the port with `--port`.
