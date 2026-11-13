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
| SSE | push, normally < 1 s | server reads worker/coordination sources every 1 s (dispatch) or 2 s (Orca); a reconnect starts with a fresh snapshot |
| stream reconciliation | every 10 s | reads `?since=<seq>` from the same feed and requests a snapshot on a gap |
| polling fallback | 1.5 s active / 4 s idle / 10 s hidden | exponential backoff to 20 s after failures; used when `EventSource` is unavailable or the endpoint is absent |
| legacy `/api/runs` | 3–4 s | only when `/api/live/state` returns 404, so an older server keeps working |
| heartbeat | 15 s | proves connectivity and confirms the client's revision; it is **not** evidence that a task is progressing |

The stale threshold is 30 s. The connection pill shows `Connected` with the last successful
synchronization time, `Reconnecting…`, `Stale`, or `Disconnected · stale`. A stale/disconnected state
retains the last known records, labels them, stops working animations, and marks agent execution
`unknown` instead of converting it to idle or completed.

## Coordination records

Worker execution is not coordination. An objective can be sent, acknowledged and checked before a
task row exists, and a CLI conversation can happen without any dashboard control. `src/coordination.mjs`
records those edges in an append-only JSONL log; the live feed merges that log with worker tasks.

```text
objective.submitted ─▶ hermes.acknowledged ─▶ jev.check.requested
                                                     │
                       dispatch.requested ◀── assignment.authorized
                              │                      ├─ jev.check.completed
                              │                      └─ jev.check.failed
                       dispatch.acknowledged ─▶ result.reported
```

* **Identity before tasks.** Every objective gets a `correlationId` and a derived `handoffId`
  (`project/objective/correlation`). Later events may carry only the correlation id; they inherit the
  original handoff identity. `taskId`/`attemptId` are added when they exist.
* **Sent ≠ received.** `objective.submitted` alone renders **Awaiting Hermes acknowledgment**. A
  Hermes acknowledgment advances it; a dispatch request without an acknowledgment renders
  **Awaiting dispatch acknowledgment**; only an acknowledgment renders **Dispatched**.
* **JEV is observed, not assumed.** `jev.check.requested` renders **Checking**;
  `jev.check.completed` renders **JEV returned: accept/escalate** with the recorded probability;
  `jev.check.failed` renders the error. With no record, JEV shows **Not observed**, never Standby.
* **Missing instrumentation is visible.** Hermes with no exchange shows **Not observed**, and dashboard
  plan/apply/deploy activity is explicitly not presented as Hermes activity.
* **Same stream, same order.** Coordination changes travel in the same snapshot/patch as worker tasks
  (`coordination` field, `seq`/`revision`/`bootId`). A snapshot marks coordination history as seen and
  emits no animation. A patch emits only the effects for newly received events: Hermes ack →
  Orchestrator→Hermes pulse; JEV request/result → Hermes↔JEV packets; dispatch acknowledgment →
  assignment packet; result report → result edge. Objective submission and “not observed” never
  animate.
* **Sources.** `src/jev.mjs` records every real check (requested/completed/failed), including the MCP
  `jev_check_decision` path. `bin/agent-project` records the real dispatch request and the
  dispatcher's acknowledgment/failure. `node src/cli.mjs assign` records assignment
  authorized/rejected; `node src/cli.mjs coordinate --type …` and the MCP `coordination_record` tool
  record objective/ack/handoff/result/decision events from the Orchestrator/Hermes.
  `coordination_state` and `coordination_inbox` read them back without a browser.
* **Supervision is not a dashboard subscription.** The server starts
  `startCoordinationSupervisor()` at boot. Every 30 s it appends one deduplicated notification per
  stale condition: objective without Hermes acknowledgment (2 min), JEV request without result
  (2 min), dispatch request without acknowledgment (2 min), failure without an Orchestrator decision
  (5 min). Notifications are persisted in the coordination log and
  `AGENT2MIND_COORDINATION_INBOX`, and exposed at `GET /api/coordination` and
  `GET /api/coordination/inbox`; they do not stop when the browser closes. A follow-up needs a human,
  Hermes or the Orchestrator to consume the inbox and record the decision.
* **Files.** Primary `$AGENT2MIND_STATE/coordination.jsonl` (600) and the shared mirror
  `data/coordination.jsonl` (644, gitignored) let a coordinator account and the orca service see the
  same records. The service keeps its own supervisor reports; it may not be able to append to the
  coordinator-owned mirror.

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

## Visual feedback is a reader of the same state

`public/arch-fx.js` adds no state and no transport. It observes the map the store just painted and
compares one settled paint with the next, once per frame, whether the change arrived as a full
repaint or an in-place patch:

| what really changed | what you see |
|---|---|
| a chip, task line, model, count or gate number | a short highlight on that value |
| an agent's `data-exec-state` | a ring on the panel and a ripple in that state's token color |
| a packet arrived / a task settled | a ripple at the recipient |
| number of working agents | the pace of the ambient field |
| source stale, disconnected or unavailable | the field stops and turns grey — never "calm" |

A different scope (project, source, simulator) is a new picture, not news, and highlights nothing.
The layer never writes text or a state attribute, so it cannot show a value the backend did not
report. Motion off, reduced motion and a paused map get a static outline or nothing.

## Claude Code sessions

Claude Code is observed through its own hooks, not inferred. `plugin/agent2mind-monitor/scripts/hook.mjs`
posts each hook payload to `POST /api/hooks/claude`; `src/claude-hooks.mjs` reduces it to one record
per session and the server attaches the summary to the coordination record as `coordination.claude`.
It therefore shares the snapshot/patch ordering of everything else, and the endpoint refreshes every
subscribed feed so a hook event reaches the map without waiting for the next poll.

* **Stored:** event name, session id, project folder name, tool name, a short target (file basename
  or the first word of a shell command), counters. **Never stored:** prompt text, tool input, tool
  output, transcript paths.
* **States:** `working` (prompt submitted / tool running), `waiting` (notification), `idle` (turn
  finished), `ended`, and `unknown` when a working session sends nothing for 15 minutes.
* **No hooks, no claim.** Until the first event the map says **Claude Code · not observed**.
* **Memory only.** A restart forgets sessions; the next event from a running session recreates it.
* **Install:** `node src/cli.mjs claude-hooks [--global | --project <dir>] [--remove] [--yes]`
  (dry run by default, existing settings backed up, other hooks kept). `GET /api/claude/sessions`
  reads the same summary without a browser.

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
`test/coordination.test.mjs` covers handoff identity, sent/acknowledged stages, JEV results, project
scoping, supervisor dedupe/inbox, pre-task browser events and the recovery-decision requirement.

`tools/live-demo.mjs` creates `.harnesskit/live-demo`, starts a private dashboard on port 7417, drives
headless Chromium over CDP, changes only `.agent-status` files and writes screenshots plus
`transcript.json` to `docs/screenshots/live-demo/`. It covers objective sent → Hermes acknowledgment → JEV checking → JEV returned, then assignment
verification → dispatching → running → waiting → verifying → awaiting review → completed, dispatch
acknowledgment, result reported, the task inspector, a backend kill/restart, `Disconnected · stale`,
state restoration, fleet scope and the separately labelled simulator. No page reload is used after the initial
navigation. Override the browser with `CHROME_BIN` and the port with `--port`.
