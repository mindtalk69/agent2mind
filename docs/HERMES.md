# Hermes capability routing and MCP

Hermes should decide **which agent + model** takes a task from the current capability matrix, not from a
remembered model list. The matrix is rebuilt from live scan/strategy/health/catalog state whenever the
dashboard state refreshes and by the server's 60-second capability timer.

## What Context7 does — and does not do

Context7 is a documentation MCP server (`resolve-library-id` + `query-docs`). It supplies current
library/API documentation. It does **not** know which models a CLI can switch to, which agents are on
PATH, which dispatcher branches exist, or which provider is currently enabled. Those facts come from
agent2mind, not Context7.

## One Hermes home per account

`hermes mcp list` is scoped to the **Hermes home of the account running it**. The working config lives
in `/home/mlk/.hermes`; the orca account has a separate `/home/orca/.hermes` profile. Restarting the
orca gateway does not load the mlk MCP servers.

The Fleet tab's **coordinators** strip reports only what the dashboard's account resolves for
`claude`, `hermes` and `jev`. It is not a roster and never dispatches: `hermes · not on PATH` there
means the service account cannot see this account's binary (the homes are separate), not that Hermes
was removed from the fleet.

Run Hermes in one account only:

```bash
ps -u mlk -f | grep 'gateway run'
ps -u orca -f | grep 'gateway run'
```

If you choose orca, register the servers in orca's profile:

```bash
# as orca
hermes mcp add context7 --url https://mcp.context7.com/mcp
hermes mcp add agent2mind --command /usr/bin/node --args /home/mlk/projects/agent2mind/mcp/capabilities.mjs
hermes mcp add artificial-analysis --url https://mcp.artificialanalysis.ai/mcp
hermes mcp list
```

Then add the Artificial Analysis header and key in `/home/orca/.hermes/config.yaml` / `.env`:

```yaml
mcp_servers:
  artificial-analysis:
    url: "https://mcp.artificialanalysis.ai/mcp"
    headers:
      x-api-key: "${AA_API_KEY}"
```

```bash
# /home/orca/.hermes/.env, mode 600
AA_API_KEY=aa_...
```

Restart that account's gateway after the edit. Do not run both gateways against the same ports.

## Files and endpoints

| path | purpose |
|---|---|
| `src/capabilities.mjs` | builds the agent×model matrix and recommendations from live state |
| `data/capabilities.json` | generated snapshot read by the MCP server (gitignored) |
| `mcp/capabilities.mjs` | stdio MCP server exposing the snapshot |
| `/api/capabilities?taskType=core` | authenticated HTTP view of the same snapshot |
| `src/jev.mjs` | optional JEV/TypeSafe decision-probability check |

The snapshot contains `generatedAt`, policy rules, each agent's readiness/dispatchability/flag state,
health, allowed task types, and every known model with availability, verification, context, price and
free-tier state. A model is `available` only when the agent is ready, dispatchable and the CLI
advertises it; a current-but-unadvertised model stays `verified:false` and is not recommended.
Every agent also carries a `capacity` record: `status` (idle/busy), `activeRuns`, `provider`,
`providerSource`, `tokenHeadroom`, `resetAt`, OpenRouter `credits`, and explicit `unknown` sources.
Codex plan usage comes from its local app-server `account/rateLimits/read` (usedPercent, planType,
resetAt); other providers may be supplied in `data/capacity.json` because plan-vs-API billing differs
by vendor. Recommendations score idle/busy and headroom uniformly for every agent, and keep one best
model per eligible agent before filling the result limit. `resetAt` is `null` when no source exposes
it; never invent one. `recommendations` is precomputed per policy task type. Every result also
carries a `context` block with `cwd`, `uid`, `projectRoot`, `fleetPath`, `assignmentSource`,
`snapshotGeneratedAt` and `keyReadable`.

## MCP tools

Hermes exposes these as `mcp_agent2mind_*`:

| tool | use |
|---|---|
| `fleet_capabilities` | full matrix, optionally filtered by `taskType`, `agent`, `projectRoot`, or `includeUnavailable` |
| `recommend_model` | ranked agent/model choices for a task type, with reasons |
| `model_feedback` | modelgrep benchmarks/pricing/context, advisory and source-stamped |
| `report_capability` | evidence envelope (claim, source, fetchedAt, agent/model) validated by JEV before it reaches the lead |
| `jev_check_decision` | independent probability/verdict for a proposed routing decision |

`fleet_capabilities` also returns `observedModel`/`observedAt` (what the agent's session logs
actually used, when available) and `checks` per project: `missingFromScan`, `assignedNotDispatchable`,
`assignedWithoutModel`, `assignedWithoutAvailableModel`, `dispatchableNotAssigned`,
`modelMismatches`. Hermes must report those gaps instead of silently recommending the lane. An agent
listed in `fleet.json` but absent from the machine scan (for example `goose`) is returned as
`known: false, scanMissing: true`; it is not a usable recommendation until registered or removed
from the manifest.

Muse and any other worker that consults modelgrep/Context7 should hand the finding to
`report_capability`. The tool stores the claim/source/fetchedAt and asks JEV to validate the proposed
routing; `status: validated` only when JEV accepts. `escalate`, `no_api_key` or an API error is
`unverified` and must not be presented as a recommendation. When Hermes reports
`assignedWithoutModel`, the lane cannot handle the task; keep it with Claude or choose another
assigned lane.

The server also connects `context7` and Artificial Analysis:

```yaml
mcp_servers:
  artificial-analysis:
    url: "https://mcp.artificialanalysis.ai/mcp"
    headers:
      x-api-key: "${AA_API_KEY}"
    timeout: 120
```

Put `AA_API_KEY=aa_...` in `~/.hermes/.env`; Hermes expands `${AA_API_KEY}` for the header. The
Artificial Analysis tools are benchmark/price evidence, not local availability. `context7` tools are
documentation only.

The agent2mind MCP server also exposes `model_feedback`, which fetches modelgrep.com's free JSON API
(`https://modelgrep.com/api/v1/models/...`) and returns benchmarks, pricing, context and
capabilities. It is advisory: local readiness and `fleet.json` stay authoritative.

Claude Code/Orca does **not** inherit Hermes's MCP registry. Claude Code MCP registration is
**per Unix account**: registering it as `mlk` does not register it for `orca`. Each account must run:

```bash
claude mcp add-json -s user agent2mind \
  '{"type":"stdio","command":"/usr/bin/node","args":["/home/mlk/projects/agent2mind/mcp/capabilities.mjs"],"env":{"AGENT2MIND_CAPABILITIES":"/home/mlk/projects/agent2mind/data/capabilities.json"}}'
```

The repository also carries `.mcp.json` for a Claude Code session started inside this repo. In Claude
Code/Orca the tools are named `mcp__agent2mind__*`; start a new session after registering. If neither
client exposes the tools, use `gate-push` for the diff gate and `fleet.json` / `LADDER.md` /
`ROUTING-LOG.md` for context; never invent JEV probability.

## Hermes configuration

The active config already carries:

```yaml
mcp_servers:
  context7:
    url: "https://mcp.context7.com/mcp"
    timeout: 180
  artificial-analysis:
    url: "https://mcp.artificialanalysis.ai/mcp"
    headers:
      x-api-key: "${AA_API_KEY}"
    timeout: 120
  agent2mind:
    command: "/usr/bin/node"
    args: ["/home/mlk/projects/agent2mind/mcp/capabilities.mjs"]
    env:
      AGENT2MIND_CAPABILITIES: "/home/mlk/projects/agent2mind/data/capabilities.json"
    timeout: 30
```

`AA_API_KEY` lives in the **Hermes profile's** `.env` (`/home/mlk/.hermes/.env` for the `mlk`
profile), not in `config.yaml`. Each account/profile needs its own key. A missing key logs
`"${AA_API_KEY}" in url/headers is not set` and registers zero AA tools.

The dashboard's **Spend → Artificial Analysis → Test & save** stores the key in
`~/.config/agent2mind/aa.key` (600), tests it against the AA MCP endpoint, and syncs it into the
running account's `~/.hermes/.env`; the form warns if `config.yaml` has no `artificial-analysis`
entry. The service runs as `orca`, so use `node src/cli.mjs key aa set` as `mlk` for the TUI profile,
then restart Hermes.

The coding instructions must prefer Artificial Analysis for model evidence and keep Context7 docs-only:

```yaml
  coding_instructions:
    - "Use the Artificial Analysis MCP (mcp__artificial_analysis__*) for benchmark, speed, price and context evidence when comparing models; start with artificial_analysis_help."
    - "Use mcp_agent2mind_model_feedback as a second external source. Context7 (mcp_context7_*) is only library/API documentation and never proves model capability, availability, speed or cost."
```

The active `mlk` profile has the key and the `artificial-analysis` entry; the endpoint initializes
with 15 tools. Check for actual calls in `~/.hermes/logs` / sessions; tool registration alone is not
usage.

It also has `agent.coding_instructions` requiring Hermes to call `recommend_model` before assignment,
re-check after model switches, use `fleet_capabilities` for the full matrix, and treat Context7 as docs
only. The config is backed up as `config.yaml.agent2mind.bak.<timestamp>`.

### Proactive-supervision instructions (2026-11-10)

`docs/hermes-supervisor-instructions.txt` holds the behavioural rules distilled from the
proactive-supervision task (reconciliation cadence, follow-ups, fleet validation, JEV suitability,
reporting, visible states). Inject them into the active profile with the idempotent tool — dry run by
default, 600 backup, refuses an unexpected YAML shape:

```bash
sudo -u orca -H node /home/mlk/projects/agent2mind/tools/hermes-instructions.mjs \
  --config /home/orca/.hermes/config.yaml \
  --file /home/mlk/projects/agent2mind/docs/hermes-supervisor-instructions.txt \
  --create-key      # only when the profile has no agent.coding_instructions yet
# then repeat with --apply and restart Hermes
```

The backend pieces the task asks for (reconciliation timers, fleet validator, report delivery, UI
activity states, the tests) are implementation work in agent2mind; the prompt alone does not create
them.

Restart Hermes to load MCP servers. Verify from the Hermes side with its MCP tooling (for example
`hermes mcp list` / `hermes mcp test`, when the CLI can write its runtime lock).

## Dynamic behavior

- Model availability, readiness, dispatcher support, prices and health come from the snapshot.
- The server rewrites the snapshot on state refresh and every 60 seconds.
- The MCP result includes `generatedAt` and `staleSeconds`. If it is missing or stale, refresh
  agent2mind and re-query before dispatch.
- Never persist a model choice as permanent truth: models are switched off/on and catalogs change.

## JEV decision probability

`/usr/local/bin/gate-push` is a **pre-push diff gate**: it checks a diff against a brief. It is not a
general "which model should take this task" scorer. `src/jev.mjs` therefore calls the TypeSafe
SystemOne API with a routing decision + task + candidates and returns a probability/verdict.

- Set `TYPESAFE_API_KEY` (or make `JEV_KEY_FILE` readable) for the process running Hermes.
- If the key is unavailable, the tool returns `no_api_key`.
- If the API returns an error, or JEV says `escalate`, **do not dispatch**; re-check capability or
  escalate to Claude/human.
- The existing `/etc/jev/api-key` is not readable by the Hermes/dashboard accounts in this setup, so
  JEV remains an explicit opt-in until a readable key path is configured.

### If Hermes/MCP will run as `orca`

Yes — add the key for **that account**. `orca` is not in `nogroup`, and the existing key is
`0640 nobody:nogroup`, so it currently cannot read it.

```bash
# Grant orca read access without copying the secret
sudo setfacl -m u:orca:r /etc/jev/api-key

# Or create an orca-owned copy
sudo install -m 640 -o root -g orca /etc/jev/api-key /etc/jev/orca-api-key
```

Then point the MCP server at the readable file:

```yaml
mcp_servers:
  agent2mind:
    env:
      JEV_KEY_FILE: "/etc/jev/orca-api-key"   # or leave default after the ACL
```

If you also use `gate-push` as orca, grant it log access:

```bash
sudo setfacl -R -m u:orca:rwx /var/log/jev
```

Restart Hermes after changing the key/ACL. Do **not** put the JEV key in the repo, `env.sh`, a shell
history, or a log line. The MCP process is spawned by **Hermes**, so the key must be readable by the
account Hermes runs as — not merely by the agent2mind service. If Hermes stays on `mlk`, configure the
key for `mlk` instead; an orca-only key will not help that process.

## Why not store this in Hermes memory

Hermes memory is curated and can go stale. Use it for durable preferences, not live availability.
Capability answers must come from the tool/snapshot at decision time; the snapshot itself is the
dynamic record.
