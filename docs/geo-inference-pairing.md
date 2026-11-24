# Fleet Map — request / reply pairing for inference shots

Status: phase 1 is being implemented (task `agent/muse/inference-pairing`); phase 2 is a design only.
Decision 2026-11-24: do both — pair per task now, plug in per model call when a real signal exists.

## What the map draws today

| real event | map |
|---|---|
| dispatch acknowledged | hermes → worker (comet), then worker → provider (★ star, the request) |
| `tool.started` | another worker → provider ★ (one-way) |
| `tool.ended` | nothing |
| result reported | provider → worker (small comet), then worker → hermes |

Problems seen in review:

1. Requests and replies do not pair. A task sends a request when it starts and gets one reply when it
   finishes; nothing in between reads as a reply.
2. Only the request is a shooting star. The reply is a compact comet, so the two directions look
   different.
3. The only `tool.started` that real runs emit is `dependency setup` (`src/live-state.mjs`,
   `public/exec-model.js` `snapshotEvents`). That is a local install, not a model call, yet it draws a
   violet request to the provider. This shows traffic that did not happen.

The map's footer says "no traffic or model-location inference". The shots are an illustration of
dashboard events, not a packet capture, so a shot may only be drawn for an event the dashboard received.

## Phase 1 — pair per task (this task)

Rule: the map draws exactly the events it was given; nothing local is shown as a model call.

1. **Reply is a star.** In `public/geo-map.js`, `launchTransfer` takes `opts.trail` (`'star' | 'comet'`)
   and stores it on the transfer. `trailStyleFor` reads the transfer (`tr.trail`, falling back to the
   stage: `inference` → star, everything else → comet). The provider → worker leg in the `response`
   branch passes `trail: 'star'`; the worker → coordinator hop stays a comet. The drain list and
   `drawShot` use the same lookup.
2. **No false request.** Effects of kind `tool` carry `local: true` when they describe local work
   (`dependency setup`) and `taskId` always. `app.js` `geoLiveEffects` ignores a `tool` effect with
   `local` for the map (the run panel flash is unchanged).

Unchanged on purpose: breathing glow, `queueBehindInflight`, same-route aggregation, speed control.

## Phase 2 — pair per model call (design, not built)

Goal: every request out is answered by a reply back, as the model call really happened.

### Signals that could drive it (none is available today)

| source | what it gives | cost |
|---|---|---|
| dispatcher/worker logs (`agent-dispatch log`, codex rollouts, claude stream-json) | one entry per model turn | a tailer per agent format; formats differ |
| local gateway (`127.0.0.1:<port>`, already shown in "Observed" evidence) | real HTTP request and response with timing for gateway-routed agents (opencode, qwen) | read-only log or counter; only gateway agents |
| `observe_endpoints` connection counts | new outbound connections only | coarse; no reply |

Nothing in the repo reads these per call. Phase 2 starts with a spike: pick one agent (codex) and one
signal, and report what a real run emits.

### Event vocabulary

New live events (types in `public/exec-model.js`, `public/live-store.js`, effects in both):

- `model.request { taskId, agent, callId, at }` → effect `request`
- `model.reply { taskId, agent, callId, at, finish? }` → effect `reply`

`callId` pairs them. `tool.started` / `tool.ended` keep meaning "a tool ran locally" and never draw a
provider shot.

Map events (`handleEvent` in `public/geo-map.js`):

- `inference` — worker → provider ★ (exists). Landing starts the breathing glow for `callId`.
- `reply` (new) — provider → worker ★. Clears that call's glow, spawns the arrival ripple, and does
  **not** hop to the coordinator or complete the task; completion stays the existing `response`.

### Honesty rules

- A reply is drawn only when a `model.reply` arrived. An unpaired request keeps its glow until
  `BREATH_MAX_MS` and is never answered by a made-up reply.
- If no per-call signal exists for an agent, that agent stays on phase 1 (one pair per task).
- The footer text changes to say pairs are drawn only where the dispatcher or gateway reports them.

### Tests to write with phase 2

- request then reply with the same `callId` draws out and back; glow on between them, off after.
- two overlapping calls (different `callId`) glow independently.
- a reply with no request, and a request with no reply, draw only what was received.
- an agent without a per-call signal still gets exactly one pair per task.

### Open questions

1. Which signal first: codex rollout logs, or the gateway counters?
2. Should the speed control scale the processing hold between request and reply? (Now it scales flights
   only; the simulation replays keep their 1× step times at 0.5×.)
3. Do streaming replies (many `output` chunks) get one reply shot or one per chunk? Proposal: one,
   at the first chunk.
