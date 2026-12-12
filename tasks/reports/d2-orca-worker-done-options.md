# PRD D2 Research: Consuming Orca `worker_done` Without Consuming the Coordinator's Inbox

Date: 2026-12-13  
Target decision: `docs/prd/2026-11-27-autonomous-loop.md` **D2** (unblocks **T7**, Orca runtime adapter)  
Environment inspected: Orca CLI `orca-ide` `1.4.304` (`runtime.reachable: true`), `agent2mind` branch `agent/agy/d2-orca-worker-done-options-r6fa747ff39a20640`

## Problem Statement and T7 Contract

- **Why D2 exists** (**verified** — `docs/prd/2026-11-27-autonomous-loop.md:95,231-232`): T7 requires an Orca runtime adapter (`worker-start` + `worker_done`), blocked on D2: how `agent2mind` observes that an Orca worker finished without consuming the coordinator's inbox.
- **Why `orchestration check` cannot be used on the coordinator mailbox** (**verified** — `orca-ide orchestration check --help`; `orca-ide skills get orchestration`):
  - `orca-ide orchestration check --help` states:
    - `default: return the bound Run's oldest unread FIFO batch and mark it handled.`
    - `A consuming check marks the batch it returns as handled, so the next check returns newer mail; no --ack is needed... Consuming checks belong to the agent itself. A script that only watches the inbox must use --peek (including --peek --wait) and must never --ack, or it takes mail the agent never sees.`
  - `orca-ide skills get orchestration` states:
    - `Never: Poll or run watch scripts: a script's plain check takes your mail, so it is hidden from you and Orca has nothing to wake you with. Orca wakes you.`
- **Contract T7 must satisfy** (**verified** — `src/runtime-adapter.mjs:9-16`, `src/runtimes/agent-dispatch.mjs:45-53`, `src/runtimes/a2a.mjs:526-581`, `src/assessment.mjs:1175-1202,2281-2380`):
  - `registerAdapter({ id, dispatch, status, cancel })` requires string `id` and function properties `dispatch`, `status`, `cancel` (`src/runtime-adapter.mjs:10-13`).
  - `dispatch({ task, lane, job, exec })` returns `{ ok: true, ref, branch, detail }` or `{ ok: false, error, detail }` (`src/assessment.mjs:1828-1836`).
  - `status({ task, ref, branch })` is polled asynchronously in `assessor.tick()` (`src/assessment.mjs:1190-1202,2281-2380`). Terminal states recognized by `tick()` are `'done'`, `'failed'`, `'setup-failed'`, and `'timeout'` (`src/assessment.mjs:2332`); `'cancelled'` is mapped by `readStatus` to `{ state: 'failed', exit: 1, commits: 0, ... }` (`src/assessment.mjs:1194-1196`), and `'question'` triggers `recordRuntimeQuestion` (`src/assessment.mjs:2338-2342`).
  - **Note for T7 implementation** (**verified** — `src/assessment.mjs:2286,2349-2360`): `assessment.mjs` currently sets `const remote = runtime && runtime !== 'agent-dispatch'` and runs `materializeArtifacts(...)` whenever `remote && status.state === 'done'`. For an Orca adapter whose workers commit directly to a local worktree branch (rather than returning `artifacts[]` over HTTP), T7 will also need `assessment.mjs` to distinguish in-repo worktree runtimes from artifact-materializing remote runtimes (or pass commits/artifacts accordingly).
  - `cancel({ task, lane, ref })` maps to `orca-ide orchestration worker-stop --dispatch <dispatch_id> --json` (**verified** — `orca-ide orchestration worker-stop --help`: `Fence one Dispatch and stop its supervised agent terminal and its helpers`).
- **Existing read-only Orca integration in `agent2mind`** (**verified** — `src/orca-monitor.mjs:7-157`, `src/live-state.mjs:344-428,686`, `src/server.mjs:418-465,1228-1237`):
  - `src/orca-monitor.mjs:13` enforces `READ_ONLY = new Set(['status', 'run-list', 'task-list', 'worker-list', 'worker-show', 'worker-read', 'gate-list'])`, explicitly rejecting `check`, `send`, `reply`, `worker-stop`, `worker-release`, `worker-start`, `task-update`, `reset`, and `run-create` (`test/orca-monitor.test.mjs:15-21`).
  - `resolveOrcaBin` prefers `ORCA_CLI_COMMAND`, then `orca-ide`, and rejects `/usr/bin/orca` (GNOME screen reader) (`src/orca-monitor.mjs:18-26`).
  - `orcaSnapshot` already runs `status`, `run-list`, `task-list --run <id> --brief`, `worker-list --run <id> --include-remote --limit 100`, and `gate-list --run <id>` in parallel without `--from` (`src/orca-monitor.mjs:104-135`), and `normalizeOrcaTask` maps Orca task + worker + gate state into `completed`, `failed`, `cancelled`, `running`, `waiting`, `awaiting_human`, etc. (`src/live-state.mjs:344-389`).

---

## Live Read-Only Verification Baseline (Orca `1.4.304`)

All CLI checks below were run read-only outside an Orca terminal (`ORCA_TERMINAL_HANDLE` unset) as the `orca` user:

| Command | Excerpt / Result | Status |
|---|---|---|
| `orca-ide --version` | `1.4.304` | **verified** |
| `orca-ide status --json` | `"ok":true,"result":{"app":{"running":true,...},"runtime":{"state":"ready","reachable":true,"appVersion":"1.4.304","capabilities":[..."orchestration.worker-auto-release.v1","orchestration.worker-turn-stop-reports.v1","orchestration.worker-start-implicit-run.v1",...]}}` | **verified** |
| `orca-ide orchestration run-list --limit 5 --json` | `{"ok":true,"result":{"runs":[{"id":"run_legacy_local","objective":"Legacy orchestration state (inspect only)","legacy":true}]}}` | **verified** |
| `orca-ide orchestration task-list --run run_legacy_local --json` | `{"ok":true,"result":{"tasks":[],"runId":"run_legacy_local","legacyReadOnly":true}}` | **verified** |
| `orca-ide orchestration worker-list --run run_legacy_local --include-remote --limit 5 --json` | `{"ok":true,"result":{"workers":[],"scope":{"run":"run_legacy_local","source":"flag"}}}` | **verified** |
| `orca-ide orchestration gate-list --run run_legacy_local --json` | `{"ok":true,"result":{"gates":[],"runId":"run_legacy_local"}}` | **verified** |
| `orca-ide orchestration inbox --terminal run:run_legacy_local --limit 5 --json` | `{"ok":true,"result":{"messages":[]}}` | **verified** |
| `orca-ide worktree ps --limit 3 --json` | `"ok":true,"result":{"worktrees":[...,"agents":[{"address":"term_...","state":"done","programStatus":{"state":"done",...}}],"terminalVerdict":"live",...],"totalCount":45}` | **verified** |

> Note (**verified** — `docs/HANDOFF.md:1141-1148`; `src/orca-monitor.mjs:46-48`): Because this host currently holds only `run_legacy_local` with empty `tasks`/`workers`, exact JSON field names inside non-legacy `task-list`, `worker-list`, `worker-show`, and `inbox` rows have not been captured from a live `worker-start` run yet (`src/orca-monitor.mjs` accepts plausible aliases via `pick()`).

---

## Options for D2

### Option 1: Non-Consuming Run/Task/Worker State Polling (`worker-show` + `task-list` / `worker-list`, optional `inbox` enrichment)

**Mechanism**
- When T7 dispatches via `orca-ide orchestration worker-start`, it persists `{ runId, taskId, dispatchId }` in `job.steps.dispatch.ref`.
- On each `status({ task, ref, branch })` poll, `agent2mind` queries Orca's durable Task and Dispatch projections rather than popping the coordinator's FIFO inbox:
  - `worker_done` settles both the Dispatch and its Task (`succeeded` → `completed`, `failed` → `failed`) (**verified** — `orca-ide skills get orchestration --reference references/worker-teardown.md`: "`worker_done` settles the Dispatch and its Task: `succeeded` completes both, `failed` fails both.").
  - If a terminal worker exits without sending `worker_done`, Orca fails the Dispatch and returns the Task to `ready` (or `failed` after three consecutive start failures trip `circuit_broken`) (**verified** — `worker-teardown.md`: "If a terminal worker exits without reporting, Orca fails the Dispatch (the Task ordinarily returns to `ready`, or becomes `failed` at the circuit breaker) and mails the coordinator"). Therefore `task-list` alone cannot distinguish an unstarted `ready` task from a crashed worker; pairing with `worker-show --dispatch <dispatch_id>` (or `worker-list --run <run_id> --include-remote`) is required to observe `liveness` (`live` | `exited` | `unverifiable`), `observation.agentWait`, and Dispatch failure.
  - When a Task settles or additional report text/metadata (`files-modified`, `report-path`, body) is needed, `agent2mind` can read `task-list --run <run_id> --full --json` (which adds `spec` and `result`), `worker-read --dispatch <dispatch_id> --json`, or `inbox --terminal run:<run_id> --full --limit <n> --json` (which reads coordinator mail without marking anything read).

**Exact commands and files**
- Commands:
  - `orca-ide orchestration worker-show --dispatch <dispatch_id> --json`
  - `orca-ide orchestration task-list --run <run_id> --full --json`
  - `orca-ide orchestration worker-list --run <run_id> --include-remote --limit 100 --json` (batch alternative when polling multiple workers in one Run)
  - Optional enrichment: `orca-ide orchestration inbox --terminal run:<run_id> --full --limit 50 --json` and `orca-ide orchestration worker-read --dispatch <dispatch_id> --json`
- Files:
  - Reuses `src/orca-monitor.mjs` (`resolveOrcaBin`, `orcaExec`, `READ_ONLY`—adding `'inbox'` if used) and `src/live-state.mjs` (`normalizeOrcaTask` / `normalizeWorker` patterns).
  - New adapter in `src/runtimes/orca.mjs` registered in `src/runtime-adapter.mjs`.

**Delivery guarantees (loss / duplication)**
- **Coordinator inbox**: Zero interference and zero loss—`orchestration check` is never executed (`src/orca-monitor.mjs:8-13`), and `task-list`, `worker-show`, `worker-list`, and `inbox` do not alter unread/handled state (**verified** — `check --help`, `inbox --help`, `src/orca-monitor.mjs:7-13`).
- **Adapter observations**:
  - **Loss**: Very low. Orca persists Task and Dispatch records after worker close and after automatic release (`worker-teardown.md`: "Records persist after close"; `worker-read --help`: "Output stays readable after the terminal is released, including an automatic release after worker_done"). Only an external `orchestration reset` or manual `task-update --status ready` between poll ticks could hide an intermediate `failed` state (**inferred** from `task-update --help` and `recovery-and-cleanup.md`).
  - **Duplication**: Repeated polls see the same settled state until `agent2mind` moves the job out of `dispatched`; `store.claimCompletion` in `src/assessment.mjs:714-741` already deduplicates via `job.state === 'dispatched'` + `claim.until` lease.

**Latency**
- **Polling bound**: Up to `ASSESSMENT_DEFAULTS.tickMs` = `30000` ms (`src/assessment.mjs:80`), or faster if another event wakes `startAssessmentSupervisor` (**verified** — `src/assessment.mjs:2814-2894`). Each CLI call has an `8000` ms timeout in `orcaExec` (`src/orca-monitor.mjs:28`) and spawns an `orca-ide` process (**verified**). If faster hand-on than 30 s is needed for active Orca runs (PRD R6 targets `< 10 s`), `startAssessmentSupervisor` could poll active Orca runs on a shorter cadence (like `orcaPollMs = 3000` ms in `src/live-state.mjs:686` / `2000` ms in `src/server.mjs:460`) (**inferred**).

**Failure modes**
1. **Reading `task-list` without `worker-show`/`worker-list`**: A silent exit resets the Task to `ready` and only emits an `escalation` / `exited` Dispatch; checking only `task-list` would miss the crash until the 3-attempt circuit breaker fires (**verified** — `worker-teardown.md`).
2. **Unverified non-legacy row schema**: Exact keys for Task `status`/`result` and `worker-show` fields on a live `worker-start` run are not part of the `agent-context` schema (`src/orca-monitor.mjs:46-48`; `docs/HANDOFF.md:1144-1146`) (**verified**).
3. **Missing scope flags**: Omitting `--run` on `task-list` fails headless with `no_active_sender_terminal` (`docs/HANDOFF.md:1143`, `test/orca-monitor.test.mjs:70`) (**verified**).
4. **Per-user Orca reachability / transient restarts**: `agent2mind.service` must run as the Unix user owning `orca-serve` (`src/orca-monitor.mjs:10-11`). Transient `runtime_unavailable` during Orca restart triggers up to `STATUS_ERROR_LIMIT = 5` poll errors (`src/assessment.mjs:69,724`) before failing the job (**verified**).
5. **Follow-ups / retries on the same Task**: A retry (`worker-start --retry-of`) or follow-up (`send --to dispatch:<id>`) changes the active Dispatch or reopens the Task, so `status()` must check both `dispatchId` (`worker-show`) and `taskId` (`task-list`) (**inferred** from `worker-start --help` and `send --help`).

---

### Option 2: Non-Consuming Inbox Watch / Read (`orchestration check --peek` / `--peek --wait` or `orchestration inbox`)

**Mechanism**
- Read the coordinator's Run mailbox directly without marking messages handled:
  - **Sub-option 2a (`check --peek` / `check --peek --wait`)**: `orca-ide orchestration check --help` explicitly provides `--peek` (`return only unread messages without marking them read`) and documents watch-script usage: `"A script that only watches the inbox must use --peek (including --peek --wait) and must never --ack, or it takes mail the agent never sees."` `"Several --wait calls may wait on one inbox; waiting reserves nothing, listeners woken by the same arrival get the same Delivery"`.
  - **Sub-option 2b (`inbox`)**: `orca-ide orchestration inbox --terminal run:<run_id> --full --limit <n> --json` lists recent messages (both unread and already-handled) in the coordinator mailbox without modifying read state (**verified** — `inbox --help`; tested headless with `run_legacy_local`).

**Exact commands and files**
- Commands:
  - `orca-ide orchestration check --run <run_id> --peek --types worker_done,escalation --json` (or with `--wait --timeout-ms <n>`, filtering `_keepalive` lines on stderr every 15 s)
  - Or `orca-ide orchestration inbox --terminal run:<run_id> --full --limit 50 --json`
- Files:
  - `src/orca-monitor.mjs:13` currently forbids `check`; using Sub-option 2a requires relaxing `READ_ONLY` with strict argument validation (`--peek` mandatory, `--ack` forbidden), whereas `inbox` can be added as a read-only verb.
  - `src/runtimes/orca.mjs` (new), maintaining a seen-message cursor/set in memory or `jobs.jsonl`.

**Delivery guarantees (loss / duplication)**
- **Coordinator inbox**: Preserved—neither `check --peek` nor `inbox` marks messages handled (**verified** — `check --help`, `inbox --help`).
- **Adapter observations**:
  - **Loss (`--peek`)**: **Can lose deliveries.** Because `--peek` returns *only unread* messages (`check --help`), if the coordinator (Claude chat or coordinator `check`) consumes `worker_done` before `agent2mind`'s poll—or during the gap between `--peek --wait` reconnects—that message becomes handled and never appears in `--peek` (**inferred** directly from `check --help`: `"--peek: return only unread messages"` and `"A consuming check marks the batch it returns as handled"`).
  - **Loss (`inbox` / `--all`)**: Does not lose messages to coordinator reads because handled mail remains visible, unless high message volume pushes `worker_done` past `--limit` (**verified** — `inbox --help`, `check --help`: `"Lost track? ... orchestration inbox --terminal run:<run_id> --limit 50 shows mail check already handled"`).
  - **Duplication**: High—every poll before the coordinator consumes (for `--peek`) or every poll in the window (for `inbox`) returns the same message, requiring client-side deduplication by message/dispatch id.

**Latency**
- `check --peek --wait`: Sub-second on arrival while the long-poll connection is open (**verified** — `check --help`: `--wait` blocks until matching message arrives).
- Periodic `check --peek` or `inbox` in `tick()`: Up to `30000` ms (`ASSESSMENT_DEFAULTS.tickMs`, `src/assessment.mjs:80`).

**Failure modes**
1. **Coordinator-consumption race on `--peek`**: Fast coordinator wakes make `worker_done` invisible to `--peek`.
2. **Accidental inbox theft**: Any bug omitting `--peek` (or passing `--ack`) silently consumes coordinator mail; this is why `src/orca-monitor.mjs:8-13` bans `check` outright.
3. **Headless `check` terminal check**: `inbox --terminal run:<id>` succeeded without `ORCA_TERMINAL_HANDLE` in testing (`run_legacy_local`), whereas whether `check --run <id> --peek` succeeds without an active sender terminal could not be verified under the read-only constraint (`check` was not executed) (**inferred** risk from `task-list` `no_active_sender_terminal`).
4. **Truncation without `--full` / `--limit` overflow**: `inbox` truncates bodies to 200 chars and strips non-id payload fields unless `--full` is passed (**verified** — `inbox --help`).
5. **Incomplete lifecycle visibility**: `worker_done` mail does not surface `observation.agentWait` (a worker parked on a human prompt) or `unverifiable` liveness; `worker-show` / `worker-list` is still needed (`worker-show --help`).

---

### Option 3: Separate `agent2mind`-Owned Orca Run Inbox (`run-create` + `check --run <a2m_run_id>`)

**Mechanism**
- `agent2mind` creates and owns its own Orca Run (`orca-ide orchestration run-create --objective ...`) or relies on `worker-start --spec` creating an implicit Run (`orchestration.worker-start-implicit-run.v1`), instead of dispatching into an interactive Claude coordinator's Run.
- Workers dispatched by `agent2mind` default their `worker_done` recipient to their own Dispatch's Run mailbox (`send --help`: `"omit --to to use the Dispatch's Run mailbox"`).
- Because `agent2mind` owns that Run, `agent2mind` calls consuming `orchestration check --run <a2m_run_id>` (or `check --wait --types worker_done,escalation`) without touching the Claude coordinator's Run inbox, and propagates completion through `agent2mind`'s own `supervision.report` / `worker.done` events (`src/assessment.mjs:2377-2379`).

**Exact commands and files**
- Commands:
  - `orca-ide orchestration run-create --objective <text> --json`
  - `orca-ide orchestration worker-start --run <a2m_run_id> ... --json`
  - `orca-ide orchestration check --run <a2m_run_id> [--wait] [--types worker_done,escalation] [--retry-request <id>] --json`
  - Crash recovery fallback: `orca-ide orchestration inbox --terminal run:<a2m_run_id> --full --limit 50 --json`
- Files:
  - `src/runtimes/orca.mjs` (new), `src/orca-monitor.mjs` (would have to permit `check` only on `agent2mind`-owned Run IDs), `src/assessment.mjs`.

**Delivery guarantees (loss / duplication)**
- **Coordinator inbox**: Completely isolated—coordinator's own Run inbox receives nothing from `agent2mind`'s workers and is never polled.
- **Adapter inbox**:
  - **Loss**: Consuming `check` marks the returned FIFO batch handled immediately (`check --help`). If `agent2mind` crashes after `check` returns and before `store.claimCompletion` flushes `jobs.jsonl`, the batch is marked handled and will not reappear on the next `check` unless `--retry-request <id>` was persisted beforehand or `inbox --terminal run:<a2m_run_id>` is queried (**verified** — `check --help`: `"If a check response was lost, rerun it with the --retry-request it printed to get the same batch. To find mail after losing context, run orca-ide orchestration inbox --terminal <mailbox>"`).
  - **Duplication**: None on normal `check` calls; `--retry-request` replays the same batch deterministically.

**Latency**
- With a dedicated `check --wait --types worker_done,escalation` background listener: sub-second arrival wake-up (`check --help`: `_keepalive` stderr line every 15 s).
- With `check` inside `tick()`: up to `30000` ms (`ASSESSMENT_DEFAULTS.tickMs`).

**Failure modes**
1. **Headless caller identity (`no_active_sender_terminal`)**: `agent2mind.service` runs outside any Orca terminal (`ORCA_TERMINAL_HANDLE` unset). Both `run-create` and `check` document `--from <handle> (optional; defaults to the current chat session or ORCA_TERMINAL_HANDLE)`, and `task-list` without `--run` is proven to fail with `no_active_sender_terminal` (`test/orca-monitor.test.mjs:70`, `docs/HANDOFF.md:1143`). Whether `run-create` or `check --run` succeeds headless without a real terminal handle is **unverified** (mutations and `check` were prohibited) and a primary compatibility risk (**inferred**).
2. **Breaks shared-Run coordination with Claude in Orca**: If an operator or Claude session in Orca is coordinating the Run (e.g., inspecting `worker-list` in its bound Run, receiving Orca wakes, or answering worker `ask` questions), isolating workers in a separate `agent2mind` Run hides worker mail and `ask` questions from the Claude coordinator in Orca (**verified** — `orchestration` skill: workers `ask` and `worker_done` go to their Run's coordinator).
3. **Unfiltered FIFO batch consumption**: `--types` does not filter returned rows on a consuming `check` (`check --help`: `"a returned Delivery is always the whole FIFO batch, so it is never filtered by type"`), so `agent2mind` consumes and must handle `question`, `status`, and `escalation` mail queued before/with `worker_done`.
4. **Weakens `src/orca-monitor.mjs` safety invariant**: Allowing `check` anywhere in `agent2mind` reintroduces the risk of accidentally consuming a coordinator Run if a wrong `runId` is passed.

---

### Option 4: Worktree Completion File (`.agent-status` + `fs.watch`, reusing `src/completion.mjs`)

**Mechanism**
- Instruct Orca workers (via the `worker-start --spec` prompt) to write `.agent-status` (`state=done exit=0 commits=N finished=<iso>`) and `.agent.log` inside their git worktree, reusing `readRunStatus(projectRoot, branch)` (`src/completion.mjs:36-52`) and `startAssessmentSupervisor`'s `fs.watch` (`debounceMs = 250`, `src/assessment.mjs:2762-2852`) without querying Orca's inbox or task state.

**Exact commands and files**
- Commands: `orca-ide orchestration worker-start --worktree new-top-level --repo ... --agent ... --spec ...`
- Files: `src/completion.mjs:7-52`, `src/assessment.mjs:2762-2852`, `src/runtimes/agent-dispatch.mjs:49`.

**Delivery guarantees (loss / duplication)**
- **Coordinator inbox**: Untouched.
- **Adapter observations**: **High loss risk.** Orca itself does not write `.agent-status` (`agent-dispatch` does). An Orca worker running from a prompt can invoke `orca orchestration send --type worker_done` and exit without creating or updating `.agent-status`, or crash/get stopped via `worker-stop`, leaving `agent2mind` stuck in `dispatched` indefinitely (**inferred** from `src/completion.mjs:34-46` and `orca-ide orchestration worker-start --help`).

**Latency**
- ~`250` ms locally (`fs.watch` debounce in `startAssessmentSupervisor`, `src/assessment.mjs:2799`), with a `30000` ms polling fallback; unavailable (`N/A`) for remote `--on <server>` workers.

**Failure modes**
1. **Relies on LLM prompt compliance** to write valid `state=... exit=... commits=...` syntax (`src/completion.mjs:7-16`).
2. **Incompatible with non-worktree / remote Orca workers**: `worker-start --help` notes `"Not every worker has a terminal"` (chat-based workers) and supports remote `--on <server>` execution; neither guarantees a local git worktree readable by `agent2mind` (**verified** — `worker-start --help`).
3. **Collision on reused worktrees**: Reusing `--worktree current` or `--terminal` can leave a stale `.agent-status` from a prior run, causing false completion (**inferred** from `src/completion.mjs:46` and `worker-start --help`).
4. **Silent exits and `worker-stop` / `worker-abandon`**: Process exits or stops never update `.agent-status`.

---

## Comparison Summary

| Option | Touches Coordinator Inbox? | Delivery Loss Risk | Duplication Risk | Latency | Headless `agent2mind.service` Fit |
|---|---|---|---|---|---|
| **1. `worker-show`/`worker-list` + `task-list` (+ optional `inbox`)** | No (read-only) | Very low (durable Orca state; catches silent exits) | Low (idempotent; deduped by `claimCompletion`) | ≤ 30 s (`tickMs`), or ~2–3 s if fast-polled | **Verified** headless for `run-list`, `task-list --run`, `worker-list --run`, `gate-list --run`, `inbox --terminal` |
| **2. `check --peek` or `inbox`** | No (read-only) | **High** for `--peek` (coordinator race); low for `inbox` (limit window) | High (repeats until handled / within `--limit`) | Sub-second (`--peek --wait`) or ≤ 30 s | `inbox` **verified** headless; `check --peek` unverified headless & misses `agentWait` |
| **3. Separate `a2m` Run + `check`** | No (separate Run) | Low-moderate (crash between `check` and store write; `--retry-request` mitigates) | None (FIFO pop) | Sub-second (`--wait`) or ≤ 30 s | **Unverified** (`run-create`/`check` may hit `no_active_sender_terminal`); breaks shared Run with Claude |
| **4. Worktree `.agent-status` file** | No | **High** (LLM compliance, crashes, chat/remote workers) | Low (unless reused worktree) | ~250 ms local; N/A remote | Local worktree only; breaks Orca remote/chat abstraction |

---

## Recommendation

**Adopt Option 1: Non-consuming Run/Task/Worker state polling (`worker-show` / `worker-list` + `task-list --run <id> --full`, with `inbox --terminal run:<id> --full` for optional `worker_done` body/payload enrichment).**

### Evidence for Option 1

1. **Zero inbox interference by construction** (**verified** — `src/orca-monitor.mjs:7-13`, `test/orca-monitor.test.mjs:15-21`): `orcaExec` already enforces a `READ_ONLY` allowlist that refuses `check`, `send`, `reply`, `worker-start`, `worker-stop`, `worker-release`, `task-update`, `reset`, and `run-create`. Adding `'inbox'` keeps `check` permanently banned, guaranteeing `agent2mind` can never steal coordinator mail.
2. **Verified headless execution without a sender terminal** (**verified** — live CLI runs on `orca-ide 1.4.304` and `docs/HANDOFF.md:1141-1144`): `run-list`, `task-list --run`, `worker-list --run`, `gate-list --run`, and `inbox --terminal run:<id>` all return valid JSON without `ORCA_TERMINAL_HANDLE` or `--from`.
3. **Covers failure modes that inbox-only `worker_done` misses** (**verified** — `worker-teardown.md`, `worker-show --help`, `src/live-state.mjs:360-366`):
   - Workers that exit without sending `worker_done` return their Task to `ready` and set Dispatch `liveness` (`exited` / `unverifiable`), which `worker-show` / `worker-list` exposes.
   - Workers parked on a human permission prompt expose `observation.agentWait`, which `src/assessment.mjs:2338-2342` can map to `state: 'question'` / `needs-clarification`.
4. **Works uniformly across local terminals, chat workers, and `--on <server>` remote workers** (**verified** — `worker-start --help`: `"Drive every worker the same way whichever way it was started: the same orchestration verbs, the same handle"` and `worker-list --include-remote`).
5. **Clean fit with `src/runtime-adapter.mjs` and `src/assessment.mjs`** (**verified** — `src/runtime-adapter.mjs:9-16`, `src/assessment.mjs:1190-1202,2281-2380`): Maps directly to `dispatch()` (`worker-start` returning `{ ok: true, ref: { runId, taskId, dispatchId }, branch }`), `status()` (`worker-show` + `task-list`, normalizing `completed`/`failed`/`running`/`question`), and `cancel()` (`worker-stop --dispatch`).

### Pre-T7 Follow-Ups Before Coding the Adapter

1. **Capture one live non-legacy fixture** (**verified gap** — `docs/HANDOFF.md:1144-1148`): Run one real `worker-start` and record `task-list --run <id> --full --json`, `worker-show --dispatch <id> --json`, `worker-list --run <id> --json`, and `inbox --terminal run:<id> --full --json` to lock down exact row field names in `src/orca-monitor.mjs` / `src/runtimes/orca.mjs` (also verify whether headless `worker-start` needs `--from` or works without one like `src/orca-deploy.mjs:24-36`).
2. **Resolve local-branch vs artifact completion in `src/assessment.mjs:2286,2349`** (**verified**): Decide whether Orca worktree workers report `commits` on a local git branch (skipping `materializeArtifacts`) or return patch artifacts when running remotely (`--on <server>`).
