# Two contexts, one contract: Claude Code TUI and Orca

This is the operator/agent strategy for running agent2mind under **Claude Code in a TUI** and under
**Orca**, without the same project producing two different answers.

## Why this exists

On 2026-11-07 the orchestrator said *“fleet.json has codex, pi, grok and opencode as not
dispatching”* while the live capability matrix called them ready and dispatchable. Both were
reading real files. They were reading **different copies of the same project**:

| evidence | Claude Code TUI | Orca |
|---|---|---|
| account | `mlk` | `orca` |
| workspace | `/home/mlk/projects/<project>` | `/home/orca/projects/<project>` |
| `sapa-bnn` fleet | 8 lanes, older file | 13 lanes, `"dispatches": false` for those four |
| MCP config | `~/.claude` / project `.mcp.json` | Orca registry / project `.mcp.json` |
| JEV key | `/etc/jev/api-key` via mlk ACL | same file, orca needs read access |
| capability snapshot | service-written `data/capabilities.json` | the same snapshot |

`"dispatches": false` meant “this project has never used that agent”, not “the agent cannot be
dispatched”. The snapshot also described the service’s scan root, not the caller’s checkout. The
result was a semantic contradiction manufactured by **scope and provenance**, not by a broken agent.

## The four axes

Every answer must be attributable on all four:

1. **Account** — which Unix user runs the client and therefore the MCP server (`mlk`, `orca`).
2. **Workspace** — which checkout is the working directory (absolute path, git HEAD).
3. **Artifacts** — which service code, snapshot, and MCP process version answered.
4. **Credentials** — which JEV key path is readable by that account.

## Who owns which fact

| fact | owner | where it lives |
|---|---|---|
| readiness, dispatcher support, model availability, capacity | agent2mind service, machine-wide | `data/capabilities.json` snapshot |
| assigned lanes, models, flags, `usedHere` | the project checkout | `<workspace>/docs/agents/fleet.json` |
| orchestrator contract | the project checkout | `<workspace>/AGENTS.md` and `CLAUDE.md`, generated from `src/orchestrator.mjs` |
| JEV key | the host | `/etc/jev/api-key` (or `TYPESAFE_API_KEY` for one process) |
| tool schema | the MCP process the client launched | `mcp/capabilities.mjs` at process start |

**Rule: machine facts are global; project facts are local; credentials are host-level; the contract
is checked in.** The service scan must never answer “what is assigned in *my* checkout?”.

## Supported contexts

### 1. Claude Code TUI (account `mlk`)

- cwd: `/home/mlk/projects/<project>`
- MCP registration: `~/.claude` or the project `.mcp.json`; tool names `mcp__agent2mind__*`
- `fleet_capabilities` with `projectRoot: "<cwd>"` reads that checkout’s fleet; expect
  `context.assignmentSource: "local"`
- JEV: `/etc/jev/api-key` is readable by `mlk`
- After changing the contract or MCP code: **start a new session**

### 2. Orca (account `orca`)

- cwd: `/home/orca/projects/<project>`
- MCP registration: Orca’s registry or the project `.mcp.json`; same four tools
- `fleet_capabilities` with `projectRoot: "<cwd>"` reads Orca’s checkout; expect
  `context.assignmentSource: "local"`
- JEV: `/etc/jev/api-key` must be readable by `orca` (verified with
  `sudo -u orca test -r /etc/jev/api-key`)
- The service runs as `orca`; its `WorkingDirectory` is the code checkout and its project scan is
  `/home/orca/projects`. Treat that scan as machine/project inventory, not as the caller’s checkout.
- After changing the contract or MCP code: **start a new session**

## What agent2mind now enforces

1. **Local-first assignment.** `fleet_capabilities` accepts `projectRoot`; when omitted it uses the
   MCP server’s `cwd` if that is a project. It reads `<root>/docs/agents/fleet.json` at call time.
2. **Provenance on every result.** `context` carries `mcpVersion`, `cwd`, `uid`, `projectRoot`,
   `fleetPath`, `assignmentSource`, `snapshotGeneratedAt`, `snapshotAgeSeconds`, `keyPath`,
   `keyReadable`, `keySource`.
3. **Snapshot fallback is explicit.** `project: "<name>"` still works for compatibility, but returns
   `assignmentSource: "snapshot"` and a warning; the contract says not to route on it.
4. **JEV failure is diagnosable.** A missing key returns `uid`, `keyPath`, `readError` and a hint
   naming the exact account/path, instead of a generic `no_api_key`.
5. **Fleet fields say what they mean.** Generated lanes carry `ready`, `dispatchable`, `usedHere`
   (history). Legacy `dispatches` is read as `usedHere`.

## Workspace policy — the one human decision

**Option A (recommended): one canonical checkout per project, shared by both accounts.**

- Create a shared group (for example `agent2mind`) containing `mlk` and `orca`.
- `chgrp -R agent2mind <project>; chmod -R g+ws <project>` and set default ACLs so new files stay
  group-writable.
- Point Orca at that folder (import existing folder, not a fresh clone) and use the same path from
  the TUI.
- Then there is one fleet, one contract, one git HEAD — the class of bug disappears.

**Option B: two checkouts, context-aware.**

- Keep Orca’s copy and the TUI copy, but treat exactly one as writable/canonical.
- Sync by git, never hand-edit both.
- Always call `fleet_capabilities` with the absolute `projectRoot`; check
  `context.assignmentSource == "local"` and `context.projectRoot`.
- The snapshot’s project lanes are advisory inventory only.

Do not run a mixed model where both copies are edited and the service scan is trusted for routing.

## Failure playbook

| symptom | check | fix |
|---|---|---|
| “fleet says not dispatching” | `context.assignmentSource`, `usedHere`, `dispatchable` | pass `projectRoot`; read `usedHere` as history |
| “unknown project” | `context.projects`, `context.cwd` | pass `projectRoot`, or regenerate the snapshot |
| JEV `no_api_key` | `context.uid`, `context.keyPath`, `context.keyReadable` | grant that uid read on the key, or set `TYPESAFE_API_KEY` for that process only |
| contract seems stale | `AGENTS.md` block vs `orchestratorBlock()` | refresh the checkout; start a new session |
| two copies disagree | `git rev-parse`, `realpath`, fleet `updated` | switch to Option A, or sync and use the canonical copy |
| tool lacks `projectRoot` | tool schema in the session | old MCP process; start a new session |

## Verification

```bash
# In the project you are about to route in:
node --test                                  # repo suite
node -e 'console.log(process.cwd())'         # must be the project root
git rev-parse --short HEAD
stat -c '%U:%G %a' docs/agents/fleet.json

# JEV access for the account that runs the MCP:
sudo -u orca test -r /etc/jev/api-key && echo "orca can read the JEV key"
```

Then call `fleet_capabilities` with `projectRoot` and require:

```json
"context": {
  "assignmentSource": "local",
  "projectRoot": "<the path you passed>",
  "fleetPath": "<projectRoot>/docs/agents/fleet.json"
}
```

If `assignmentSource` is `snapshot`, stop: the lanes came from the service’s scan, not your checkout.

## Boundaries

- agent2mind can make the caller’s context explicit and fail loudly; it cannot choose which checkout
  you should be editing.
- The dashboard still scans one root (the service’s `PROJECT_ROOTS`). That is inventory; it is not
  proof of what a TUI/Orca session sees.
- MCP tool schemas and `AGENTS.md` are loaded at session start. Code changes require a new session;
  there is no hot reload.

## Change log

- **2026-11-07** — local-first `fleet_capabilities` with `projectRoot`/cwd, `context` provenance on
  every result, explicit snapshot fallback warning, JEV `uid`/`keyPath` diagnostics, and the
  `usedHere`/`dispatchable` fleet fields. See commit `210ebf1` and its follow-up.
