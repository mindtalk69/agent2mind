# agent2mind

The master strategy for the coding-agent fleet: it **observes** every agent on this machine,
**explains why each one fails**, lets you **set the model and flags in one place**, and **applies**
that decision to the projects you pick — plus a generated `STRATEGY.md` you can act on.

Built after the sim-koreksi fleet review (`sim-koreksi/docs/agents/REVIEW.md`), which found that the
fleet's problem was never a missing model — it was that the decision lived in a PNG, a bash script and
one person's memory.

> New here, or forgot how it works? Read **[GUIDE.md](GUIDE.md)** — one page, copy-paste.

## Run

```bash
./bin/serve.sh                    # current account → http://127.0.0.1:7317
A2M_RUN_AS=orca ./bin/serve.sh    # manage Orca's agents (uses sudo)
PORT=7319 ./bin/serve.sh          # standalone alongside the Orca service
```

Installed with npm, the same server is the `agent2mind` command, and it can keep itself running:

```bash
npm install -g agent2mind
agent2mind serve --port 7317                # this terminal
agent2mind install-service --port 7317      # systemd user unit (Linux) or LaunchAgent (macOS), no sudo
agent2mind uninstall-service --port 7317
```

`install-service` binds loopback by default. With `--host <address>` it generates an access token
(or takes `A2M_TOKEN`) and stores it owner-only; `--dry-run` prints the unit without writing it.
A port other than 7317 gets its own unit name, so two instances can coexist — give the second one
`--state <dir>`.

Where it keeps its data: from a git checkout, in the repo's `data/`, as before. Installed with npm,
the package folder is replaced on every upgrade, so strategy, providers, caches and logs live in
`<state dir>/data` instead (default `~/.config/agent2mind/data`; `--state` or `AGENT2MIND_STATE`
moves it, and each instance with its own state has its own data). `AGENT2MIND_DATA` overrides the
folder outright. A fresh install starts from a neutral strategy built from the agents it finds.

The server runs as the account that owns the agents it should manage. By default that is **the
current account** and its `$HOME`; `A2M_RUN_AS=orca` switches to Orca. The account matters because
`~/.pi`, `~/.profile`, `~/.bashrc`, the agent binaries and the credential vault all live in that
home. `AGENT2MIND_AGENT_HOME` and `AGENT2MIND_STATE` can point at another layout, but the filesystem
permissions still apply: `mlk` cannot read `/home/orca` (mode 750), so managing Orca's agents needs
the Orca account (or an explicit ACL).

| env | default | meaning |
|---|---|---|
| `PORT` | `7317` | dashboard port (bind 127.0.0.1) |
| `AGENT2MIND_AGENT_HOME` | `$HOME` | whose agent configs to read/write |
| `AGENT2MIND_STATE` | `$HOME/.config/agent2mind` | where `env.sh` is written |
| `AGENT2MIND_PROJECT_ROOTS` | `$HOME/projects` | where to look for projects (`:` separated) |
| `AGENT2MIND_DISPATCH` | `/usr/local/bin/agent-dispatch` | dispatcher whose defaults are read |
| `AGENT2MIND_DISPATCH_ALLOW` | empty | `:`-separated dispatcher files a project's fleet `runtime.dispatcher` may name |
| `JEV_LOG` | `/var/log/jev/gate.jsonl` | gate log parsed for accept/escalate + token use |

`bin/serve.sh` forwards all of these through `sudo` when `A2M_RUN_AS` is another account; a systemd
unit can set them in the environment file instead. Provider metadata is shared in
`data/providers.json`; provider **keys** are per account in `$AGENT2MIND_STATE/providers/` (default
`$HOME/.config/agent2mind/providers/`). A key saved by `mlk` is not visible to the `orca` service,
and vice versa — save it in the account that runs the agents.


## A2A gateway

The gateway runs in its own process, so restarting it leaves the dashboard and its workers running.
Set `A2M_A2A_GATEWAY=on` to start it. It binds to `127.0.0.1:7318` by default, with
`A2M_A2A_HOST` and `A2M_A2A_PORT` available for overrides.

```bash
A2M_A2A_GATEWAY=on node bin/a2a-gateway.mjs
agent2mind install-service --a2a --dry-run
agent2mind install-service --a2a                 # Linux systemd user unit agent2mind-a2a.service
agent2mind uninstall-service --a2a
```

Loopback clients can connect without a token. Remote and proxied clients need a caller's bearer
token, and the gateway refuses a non-loopback bind until at least one caller is enabled. Callers
can access only their assigned projects. Local processes running under the same user can read the
gateway state and are not isolated by caller authentication.

```bash
node bin/a2a-gateway.mjs callers add partner --projects alpha,beta  # use '*' for all projects
node bin/a2a-gateway.mjs callers list
node bin/a2a-gateway.mjs callers remove partner
```

Save the token when `callers add` prints it. The vault stores its hash. Submitted proposals wait
for the Orchestrator to approve a task brief or reject the proposal.

```bash
node src/cli.mjs hermes proposals [--project p] [--json]
node src/cli.mjs hermes approve <taskId> --brief tasks/<id>.md [--note "..."]
node src/cli.mjs hermes reject <taskId> --note "<reason>"
node src/cli.mjs hermes proposal <taskId> --question "<text>" | --summary "<text>" | --close-failed "<reason>"
```

## Registry, catalog tabs and start overview

The provider registry separates records from account-specific files:

| Record | Meaning |
|---|---|
| `Target` | An account, absolute home, registry `providersPath`, credential `statePath`, and `appliesItself` ownership flag. Named targets never inherit the service account's home. |
| `Model` | A registry id, `providerId`, deployment, `wireApi` (`responses` or `chat`), source and `verifiedAt`. |
| `Credential` | Per-account vault material, exposed only as presence, mask and fingerprint; secrets remain outside registry metadata. |
| `Binding` | One `(agent, target)` pair: `native` or `provider`, optional model and ordered provider fallbacks. Explicit pairs override legacy agent fields. |

`src/provider-registry.mjs` exports `migrateBindings` (the strategy-binding migration):
it retains legacy `strategy.agents[].provider`, `providerFallback` and `providerModels`,
adds missing default-target bindings, and preserves explicit native/provider bindings on re-runs.
Registry files use `version: 1`; migration preserves the strategy's schema metadata.

Adapters in `src/provider-adapters.mjs` expose the pure, read-only
`adapter.render({ provider, model, target, fs })` contract. Rendering returns proposed
file changes with before/after text and a SHA-256 drift hash, without writing or probing.
`managed: false` and native authentication return no configuration changes.
`src/provider-apply.mjs` owns `plan`, `apply` and `verify`: planning reads target files,
Apply requires `yes: true`, checks the pre-change hash, and backs up existing files
with mode `0600` before writing. Drift is refused unless explicitly forced. Targets
owned by another account, or not self-applying, stay pending even with force; that
account must apply its own plan. Verify probes credentials/endpoints read-only and
reports missing credentials or unreachable endpoints. The dashboard exposes this via
`/api/providers/plan`, `/api/providers/apply` and `/api/providers/verify`.

The **Providers** tab uses product cards with icons (letter fallback), per-account key
status, model and bound-agent counts, a routing matrix, and a detail drawer for
credential testing, model discovery, plan/apply/verify. The **Tooling** tab shares
`public/catalog.js` cards and lists **RTK (default on)**, jCodeMunch, TokenEconomizer
and Skills. Effective state resolves agent override → project default → catalog
default; native app-managed agents are excluded. Agent overrides are tri-state
**on / off / inherit**, saved through `POST /api/tools/override` with
`{ project, agent, tool, enabled: true | false | null }`. Inherit removes the override.
Catalog enablement describes desired state; installation/attachment remains a tooling action.

The start overview shows each agent's model, provider and token headroom above the
fold. Its inline SVG geography map (`src/geo.mjs`) plots only known coordinates
and binding arcs, with explicit unknown/stale states. Coordinates come from declared
locations, static region evidence or background observations; page requests read
cached data without DNS or geolocation calls. Failed refreshes retain the previous
point marked stale. Relay locations are proxies and endpoint locations are logical
regions or approximate ingress, not proof of inference location or live traffic.
See [the geography source/privacy notes](docs/dashboard-map-spike.md).

**Observed endpoints (fleet-geo).** agent2mind reads the evidence that
[fleet-geo-mcp](https://github.com/mindtalk69/fleet-geo-mcp) `observe_endpoints` writes: the
hosts each agent's CLI really connected to, with every destination IP labelled EDGE
(CDN/anycast), ENDPOINT or UNKNOWN. `src/fleetgeo.mjs` reads the newest run per agent from
`AGENT2MIND_FLEETGEO_DIR` (default `~/projects/fleet-geo-mcp/observations`) with no network
call. The map tooltip shows which agents were observed calling a provider, and the location
list shows one "Observed:" line per agent. Only an ENDPOINT address inside a cloud's
published region places a pin (`observed-region`); an edge host never does. The map also
draws fleet-geo's two-layer `mapPins` on their own layer: small amber points for the measured
CDN PoP each agent's traffic enters (e.g. SIN for Cloudflare, CGK for CloudFront), joined to
the host by a dashed line, and solid green points for an origin only once fleet-geo anchors
one (measured, or documented by the provider in a cited quote, e.g. DeepSeek → China at
country level). One point per place lists every agent and host that entered there. fleet-geo runs on
Windows, macOS and Linux. Refresh the evidence with `observe_endpoints {"lane":"all","run":true}`
(one model call per lane), or `{"lane":"all","relocate":true}` to re-classify the saved run
without running any CLI.

## Lane resolution

Each lane in `docs/agents/fleet.json` must declare a `capabilities` array such as
`["docs", "research"]`, or explicitly opt in with `generalist: true`. Typed tasks
require every stated capability; an undeclared non-generalist lane is ineligible.
Lane names and past dispatches do not supply missing declarations.

Coordinator exclusion is configured by `policy.coordinators`, defaulting to
`['claude', 'hermes', 'jev']`. A project may remove `claude` and assign it a worker
lane, subject to the same eligibility checks. `hermes` and `jev` must remain in the
list and are never eligible workers.

`Apply` reconciles pinned lane models with strategy changes. Changing a pin clears
verification evidence and records `staleReason`; repeated Apply does not restore
`verifiedAt`. Pins are checked against the live agent model and verification age.
Stale lanes block high-impact assignments; routine work can continue with an
advisory, subject to other gates. Inspect the observed model, then run
`node src/cli.mjs lane <project> --lane <name> [--agent <id>] --reverify` to back up fleet.json
and record that ready agent's model and timestamp (including updating the pin). A lane pinned to a
router model (`routerModels` in `data/agents.json`, e.g. copilot's `fusion`) is re-verified by any
later run of that agent, whatever model the router picked.

The 2026-11-21 read-only scan of `/home/orca/projects` found capability declarations
still needed in `sim-koreksi`, `sapa-bnn`, `smartlib-basic`, `altrovis-website`,
`agent2mind-orca`, `Agent_Socialmedia`, `agentcv`, `bedool`, `bestindo_app`, and
`smartlib-mini`. See [HANDOFF](docs/HANDOFF.md) for affected lanes and scan limits.

## Freshness, review and assessor evidence

P1b checks a lane's `verifiedAt` against a default **14-day** window and detects
model drift. Inspect with `node src/cli.mjs lane <project> --lane <name>`;
`--reverify` backs up fleet.json and records the ready agent's observed model and
current verification timestamp. Reverification can change the configured lane model.

P3b creates `review:<taskId>` for high-impact dispatches and prevents task acceptance
without an accepting independent reviewer. Record the result with
`node src/cli.mjs workplan task-review <plan-id> --task <id> --agent <reviewer> --outcome accept|reject`.
Tests and implementer self-review do not satisfy that gate. The gate's first reviewer and any
replacement follow the `reviewer` role in `data/roles.json` (primary then fallbacks, matched on lane
model and provider). Advisory reviews are recorded on the gate as `unavailable` when they fail and
never block, delay, or hold it.

P3c uses `modelgrepRanking` collections to order the eligible evidence shortlist,
with a one-hour ranking cache. It follows collection order rather than substituting
raw Elo. Missing or empty evidence is unavailable; external rankings never override
local lane readiness or assignment. Artificial Analysis access is key-gated.

P10a's pluggable `src/assessor.mjs` keeps JEV as the default and records assessor
provider/model, source, probability and confidence separately; missing scores remain
null. P10b adds `src/mai-decision.mjs` for **MAI Decision 1.1** via Azure Foundry.
`assess(input, { provider: 'both' })` returns the JEV primary plus a MAI `shadow`;
the shadow cannot override it. Stored-decision replay supports comparison before a
human policy decision. The recorded smoke proves endpoint availability only; there
is no live routing comparison corpus. See [assessor comparison and replay](docs/assessor-comparison.md).

Decision profiles can opt in to two Laya HTTP providers. Use `laya-local` as a per-project fallback by adding a `decisionProfiles` entry like `{ "provider": "jev", "fallback": ["laya-local"] }` and selecting it with `policy.decision`. It uses `options.endpoint`, then `LAYA_ENDPOINT`, then `http://127.0.0.1:8765/v1/systemone`, with optional bearer authentication from `options.keyFile`. The opt-in `laya-service` uses `options.endpoint` or `https://api.typesafe.ai/v1/systemone` and requires a bearer key from `options.keyFile` or `LAYA_KEY_FILE`. The default profile uses JEV with MS Decision fallback.

## Which agents can actually use OpenRouter

Verified against each CLI on this machine — not assumed:

| agent | OpenRouter | why |
|---|---|---|
| `pi` | **yes, native** | its model already *is* an OpenRouter slug, and the key is in `~/.pi/agent/auth.json` |
| `opencode` | **yes** | `-m openrouter/<slug>`, key from `OPENROUTER_API_KEY` (env.sh references pi's copy, never duplicates it) |
| `codex` | experimental adapter | OpenRouter requires a provider profile; the registry adapter renders it and selects it with `--profile`. `--model` alone cannot switch providers. |
| `agy` | no | antigravity — Google auth only |
| `grok` | no | xAI auth only |
| `muse` | no | `muse --help`: provider is `meta`, `echo` or `local` |
| `dsh` | no | DeepSeek harness, own provider; no `--model` flag, model lives in its profile |
| `codebuddy` | no | CodeBuddy CLI on a Tencent account (CodeBuddy Pro) — native login by default; `--model`, ids from `codebuddy --help` |
| `claude` | excluded | by policy |

Pi and OpenCode support OpenRouter; Codex also has an experimental registry adapter.
The adapter support matrix determines which bindings are offered.

The dashboard reads the key from where it already lives and shows **live credits** from
`GET /api/v1/key`. Key precedence: `OPENROUTER_API_KEY` → `~/.config/agent2mind/openrouter.key` (mode 600,
the copy agent2mind owns) → `~/.pi/agent/auth.json` → opencode's auth. The catalog is public, so the
picker and prices work without any key; credits and real model calls need one. Save it with
`node src/cli.mjs key set` (reads stdin, so it never enters shell history) or in the dashboard. The
catalog (455 models at the time of writing) is cached 6h with real $/1M prices, and OpenRouter ids are
offered **only** to agents that can consume them. Vendor-locked agents show the reason instead of a
menu that would fail.

## What it reads (all real, nothing invented)

- **orca's model catalog** `~/.config/orca/agent-model-catalog.json` → model ids per agent + probe age.
- **current flags** from `~/.profile`, `~/.bashrc`, `~/.config/agent2mind/env.sh`.
- **dispatcher defaults** parsed out of `/usr/local/bin/agent-dispatch` (`${CODEX_FLAGS:---approve-for-me}`).
- **pi's model** from `~/.pi/agent/settings.json`.
- **codex's model and provider** from `~/.codex/config.toml`. When `model_provider` is a custom
  provider (Azure, an internal gateway) the `model` there is the deployment name the endpoint
  serves, so it wins over `--model`; that provider's own `[model_providers.<name>]` block wins too,
  and the Azure endpoint in the same file (or `AZURE_OPENAI_ENDPOINT`) is only a fallback.
- **goose's provider, model and fallbacks** from `~/.config/goose/config.yaml` (`active_provider`,
  `providers.<name>.model`, the `AZURE_*_MODEL` / `*_DEPLOYMENT_NAME` keys). Same rule: on a custom
  provider (Azure/Foundry, a gateway) the YAML model is the deployment name and wins over `--model`,
  and any other configured provider is reported as a fallback rather than being hidden.
- **history**: every `tasks/ROUTING-LOG.md` in `~/projects/*` → per-agent score, results, and a failure
  taxonomy (billing, auth, model-gone, timeout, process, left-the-brief, owner-repaired, slow).
- **spend**: token usage parsed from pi / grok / codex / opencode session logs.
- **gate**: `/var/log/jev/gate.jsonl` → accept/escalate and Jev's own token use.

## What it writes

`Apply` writes only what this account owns. Every **existing** target it rewrites gets a
`.agent2mind.bak.<ts>` backup (mode 600); a new file has nothing to back up.

1. `~/.config/agent2mind/env.sh` — `export <AGENT>_FLAGS="…"` for every enabled agent. This is the
   real lever, but only once it is sourced: `agent-dispatch` reads `${VAR:-default}` from its
   environment and does **not** source `env.sh` itself. Source it from the coordinator shell (or a
   wrapper) before dispatch. Variables the generator does not own (for example the
   `AZURE_OPENAI_API_KEY` that codex's `env_key` names) are kept under a **Preserved** comment —
   a rewrite never silently deletes an operator-set export, with one exception: when pi is bound to an
   Azure Foundry provider whose endpoint names a resource (a host ending `azure.com`), the launch uses
   its own key variable `AZURE_OPENAI_API_KEY_<RESOURCE>` and the model flag `azure-<resource>/<model>`,
   and no longer exports the shared `AZURE_OPENAI_BASE_URL`. While that binding is enabled, Apply removes
   a preserved `AZURE_OPENAI_BASE_URL` or `AZURE_OPENAI_API_KEY` line only when its value is exactly what
   an older Apply wrote (the provider's endpoint, or the vault key reference); an operator-edited value or
   a literal key is kept, and a line another binding still renders is not removed. The Apply preview names
   each removed export, and shows a kept `AZURE_OPENAI_API_KEY` value as `<redacted>`.
   `env.sh`, `~/.profile` and `~/.bashrc` are sourced as shell code, so Save rejects a model, model flag,
   effort or flags value containing `$`, a backtick, `"`, `\` or `}`; a hand-edited value like that is
   left out of `env.sh` (with a comment saying why) and out of the login files. Provider values
   (endpoint, deployment, model) are always escaped; only the vault key reference is a command.
2. `~/.pi/agent/settings.json` — `defaultModel` (pi keeps its model here, not in flags).
3. `~/.profile` and `~/.bashrc` — muse's `export MUSE_FLAGS=…` line, replaced in place (never duplicated).
4. `<project>/docs/agents/fleet.json` for every project you tick — **merged** into an existing
   hand-written file; caveats on lanes that are still in the plan survive.
5. Optionally a marker block in `~/.claude/CLAUDE.md` (the lane table every project reads).
6. `~/.codex/config.toml` — only the `model = "…"` assignment, and only when codex uses a custom
   provider. Provider blocks, hooks and trust state stay byte-identical, and `CODEX_FLAGS` stops
   carrying `--model` so the deployment name is not overridden at dispatch.
7. `~/.config/goose/config.yaml` — the `model:` under the active provider (plus any `*_MODEL` /
   `*_DEPLOYMENT_NAME` scalar that already named the old model), only when goose uses a custom
   provider. Fallback provider blocks and extensions are untouched, and `GOOSE_FLAGS` stops
   carrying `--model`.
8. `<project>/.claude/settings.json` — the project owner's model, only when the owner agent is
   claude (codex and agy owners pass their model as a launch flag instead).

**Export strategy** (header) saves the current strategy first, then downloads `STRATEGY.md` — a
human-readable fleet report, not an importable config. The machine-readable state remains
`data/strategy.json`.

`/usr/local/bin/agent-dispatch` is owned by another account, so its baked-in defaults are **proposed,
never written** — the Apply panel prints the exact sudo commands. You rarely need them once the
coordinator environment sources `env.sh`.

**Sync With Orca** in the Apply panel does both Orca-side jobs:

- links missing agent binaries found in known install directories into `~/.local/bin` (or the
  repo's `.agents/bin` fallback);
- registers the `agent2mind` capability MCP server in the service account's `~/.claude.json`,
  preserving every other MCP server and backing up the existing config.

Apply creates only those symlinks and updates only `mcpServers.agent2mind`; it never overwrites an
existing target. “missing” means the binary was not found and still needs manual installation.

## Project tooling (RTK, jCodeMunch, TokenEconomizer)

`node src/cli.mjs tooling <project>|--all [--yes] [--accept-third-party] [--no-mcp]` (dashboard: **Tooling**) is dry-run by default;
`--yes` writes. It runs the tools' own initializers instead of copying templates:

| tool | what it writes | status flags |
|---|---|---|
| **RTK** | `RTK.md`, `.codex/hooks.json`, `@RTK.md` in `AGENTS.md` | `rtk`, `codex hook` |
| **jCodeMunch** | Code Exploration Policy in `AGENTS.md` / project `CLAUDE.md` (trimmed to a pointer after init) | `jCM AGENTS`, `jCM CLAUDE` |
| **jCodeMunch MCP** | `jcodemunch` server in each installed MCP-capable agent CLI for the current account | `MCP:` plan |
| **TokenEconomizer** | clone (if missing), then the plugin registration for each available agent CLI | `TokenEconomizer` |

`AGENTS.md` and `CLAUDE.md` are backed up mode 600 before a project write. jCodeMunch's MCP server and
enforcement hooks are user-level (the agent account's home); TokenEconomizer is installed once per agent
and learns per repository, with state in `~/.tokeneconomizer`. Both are user-level, so every project
reports the same `te` state.

The MCP step registers `jcodemunch` once per **account**, in `claude` (`~/.claude.json`), `codex`,
`agy`, `pi`, `grok`, `opencode`, `hermes` and `muse` (`~/.config/muse/settings.json`, canonical
`mcpServers` key; a legacy `mcp_servers` key is folded in) when their binary is on `PATH`. Run the
command as the account that owns the agents: `mlk` for the TUI, `orca` for Orca. The dashboard's
**Tooling → Apply** runs the same step for the service account (`orca`). Agents without a stdio MCP
client (`kimi`, `dsh`, `freebuff`) are skipped; `--no-mcp` keeps a run project-files-only.
RTK, jCodeMunch, TokenEconomizer and uv are third-party projects with their own credits and licences.
The dashboard shows a consent popup with each source, licence link and commercial term before writing;
the CLI refuses `--yes` without `--accept-third-party`. Terms: [`docs/THIRD-PARTY.md`](docs/THIRD-PARTY.md).

See [`docs/TOKEN-STRATEGY.md`](docs/TOKEN-STRATEGY.md) for the layered token plan and why the
universal budget belongs in `agent-dispatch`, not in another per-agent plugin. A clean machine
should start with [`docs/TOOLING-INSTALL.md`](docs/TOOLING-INSTALL.md) and
`./bin/install-tooling.sh`.

`tooling` prefers an installed `jcodemunch-mcp` binary and falls back to `uvx` only when none is on
PATH; `rtk` must also be on the agent account's PATH. Set `TOKENECONOMIZER_DIR` if the clone is not at
`$HOME/TokenEconomizer`. Each agent is verified against its own config file, so a disabled or absent
plugin is reported as missing rather than assumed:

```bash
~/.tokeneconomizer/bin/te status          # or $TOKENECONOMIZER_DIR/plugin/scripts/te status
```

## Money

Token counts are real (parsed from local session logs). **No price is ever guessed.** The dashboard
prefers the live OpenRouter catalog rate; if a model is not in that catalog, add a rate to
`data/strategy.json → prices` (`{"gpt-6.1-sol": {"in": 3, "out": 15}}`, USD per 1M tokens) and it uses
that. Until a rate exists it shows tokens and the billing failures (`402`, credits) that actually
stopped work.

## Starting a new project

Dashboard: **Projects → New project**. CLI:

```bash
node src/cli.mjs new my-app --stack=node      # node | python | flutter | go | other
node src/cli.mjs new my-api --stack=python --lanes=codex,pi --git=false
```

It creates a repo that is fleet-ready on day one:

- `tasks/TEMPLATE.md` — the brief, including the `Files:` contract the gate enforces (verified
  against `gate-push` itself: a brief from this template parses, and an undeclared file still escalates)
- `tasks/ROUTING-LOG.md` — empty but for the header, so the first dispatch has somewhere to land
- `docs/agents/fleet.json` — the lane map for this project, from the current strategy
- `.agent-setup.sh` — the right dependency step for the stack (`pnpm install`, `venv + pip`, `flutter pub get`, `go mod download`); agent-dispatch runs it instead of guessing
- `AGENTS.md` + `CLAUDE.md` — worker protocol and lead commands, both scanned from the repo, with the
  LLM-wiki key map so an agent knows which file is `schema`, `index`, `log` or `glossary`
- `docs/orchestration-policy.md` — the canonical coordination policy: plan-first preparation, decision
  ownership, assignment verification, completion, failure return, escalation and stopping conditions
  (root `AGENTS.md`/`CLAUDE.md` point to it). The generated project copy refreshes its managed body and
  keeps a project-specific constraints section outside the markers.
- `CONTEXT.md` — the glossary skeleton: the one document a scan can seed but not fill
- optional `git init` + first commit, and registration in the strategy with `apply=true`

`--git=false` skips the init; the project is still registered and still scanned because it carries the
fleet marker files (`tasks/ROUTING-LOG.md`, `docs/agents/fleet.json`), just without version control.

**Briefs are tracked.** The generated `.gitignore` deliberately does *not* ignore `tasks/`: the gate
scores a diff against its brief, so the brief has to survive the machine that wrote it.

## Remote access

See [docs/REMOTE.md](docs/REMOTE.md). Short version: keep it on loopback and use
`sudo tailscale serve --bg --https=8444 http://127.0.0.1:7317` (→ https://mlk-server.tailabef2d.ts.net:8444/),
or an SSH tunnel. Binding any other interface requires `A2M_TOKEN`; without it the server refuses to start.
A systemd unit is in `deploy/agent2mind.service`; it binds the **tailnet IP**, so when you use it point
Serve at `http://100.91.241.104:7317`, not at `127.0.0.1`.

## Headless

```bash
node src/cli.mjs scan      # one line per agent: ready, model, health, dispatches
node src/cli.mjs plan      # what Apply would change
node src/cli.mjs apply --yes [--claude-md]
node src/cli.mjs export > docs/STRATEGY.md   # run as the service user for accurate machine/project fields
node src/cli.mjs ladder sim-koreksi          # ordered rungs per task type, with citations
node src/cli.mjs ladder sim-koreksi --write  # → <project>/docs/agents/LADDER.md (needs local history)
node src/cli.mjs context sim-koreksi         # scan one project's docs + lint them
node src/cli.mjs lane sim-koreksi --lane "core implementation"  # validate a project lane
node src/cli.mjs assign sim-koreksi --task tasks/T-1.json  # delegation gate; records its decision
node src/cli.mjs workplan list               # plan lifecycle records, revisions and blocking findings
node src/cli.mjs workplan draft --file tasks/plan.json  # save a draft (never dispatches)
bin/agent-project sim-koreksi --lane "core implementation" --brief tasks/t.md  # dispatch with that lane
node src/cli.mjs bootstrap sim-koreksi       # fill whatever is missing (dry run; --yes writes)
node src/cli.mjs policy sim-koreksi          # only the orchestration policy + root docs (dry run)
node src/cli.mjs policy --all --yes          # place/refresh root pointers in every fleet project
node src/cli.mjs policy --all --yes --refresh  # refresh managed policy bodies, preserve project-specific sections (600 backups)
node src/cli.mjs orchestrator sim-koreksi    # print this project's owner launch command
```

## Project documents and the LLM-wiki pattern

The documents follow the [LLM Wiki pattern](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f):
raw sources → schema → index → log. The repo's operational digest is [docs/LLM-WIKI.md](docs/LLM-WIKI.md);
it carries the key map, the log-entry pattern, and the ingest/query/lint loop.

| key | document | job | who writes it |
|---|---|---|---|---|
| `schema` | `CLAUDE.md` | commands, layout, what to read next — the lead's map | scan, once, when missing |
| `schema` | `AGENTS.md` | worker protocol, scope rule, quality gate | scan, once, when missing |
| `glossary` | `CONTEXT.md` | the project's own language | a human/LLM, incrementally |
| `log` | `tasks/ROUTING-LOG.md` | dispatch rows + `## [date] <op> \| title` wiki entries | every dispatch / ingest, append-only |
| `index` | `docs/agents/LADDER.md` | the compiled order per task type | `ladder --write`, derived |
| `policy` | `docs/orchestration-policy.md` | plan-first preparation, decision ownership, assignment verification, delegation-first gate, integration, completion, failure return, escalation, stopping conditions | `bootstrap` / `policy`; managed body generated, project-specific section human-owned |

The codebase is the raw source: read it, never rewrite it to fit the docs. Wiki log entries use the
parseable key `## [YYYY-MM-DD] <ingest|query|lint> | <title>`; dispatch rows keep their column format,
so `parseRoutingLog()` still consumes only date-leading rows. The generated `CLAUDE.md`/`AGENTS.md`
carry the same keys, so a fresh agent starts with the schema, follows the index, reads the log, and then
touches the code.

`bootstrap` scans the repo first: stack, package manager, real scripts, entry points, layout,
description. `bootstrap --all` plans every scanned project in the strategy (skipping this repo) and still writes
nothing without `--yes`. It never overwrites a hand-written `CLAUDE.md`, `AGENTS.md` or `CONTEXT.md` — it
only fills what is missing, appends the lane block between markers, and inserts the
`docs/orchestration-policy.md` pointer. For an existing generated policy copy it refreshes the managed
body and preserves the project-specific constraints section; a hand-written policy is left alone.
`policy <project>|--all [--yes]` is the narrower command: it places only that policy and the
root-instruction pointer, leaving every other project file alone. `context` is the read-only audit:
it prints the scan, checks that paths the docs promise still exist, that the glossary has terms, and
that the ladder is newer than the log it was built from. A missing ladder is not a lint failure: it is
derived and intentionally absent until the project has its own dispatches.

In the dashboard, **Projects → docs** shows `n/6` per repo. Click it to scan that project on demand: the
detected commands, which documents are present, and the lint findings, without leaving the page.

Above the Projects table, **Assign to checked** / **Remove from checked** updates the selected
projects' agent lists and optional model overrides in `strategy.json`; it refuses unregistered,
unready, non-dispatchable, or unadvertised-model agents. Preview/Apply then writes `fleet.json` and the
lane docs.

**Projects → Rescan checked docs** previews the document changes for every ticked project, then applies
them on confirmation. It refreshes the generated lane blocks in `CLAUDE.md`/`AGENTS.md`, merges
`fleet.json`, creates missing `CONTEXT.md`/log docs, and the LADDER once the project has history;
hand-written prose outside the lane block stays, and each replaced file gets a 600 backup. It never
creates setup hooks or brief templates — use `bootstrap` for that.

## The dispatch ladder

`ladder` compiles every `ROUTING-LOG.md` into one answer per task type: who to try first, who to fall
back to, and the log lines that justify it. It is derived, not hand-written — the score is
recency-weighted result quality shrunk toward 50 by a three-dispatch prior, so one merge is a hint and
three are evidence. Agents the policy does not allow for a task type are never rungs, and task types
the policy has no rule for are reported as gaps instead of guessed at. `--write` regenerates the
project page, but only after that project has its own dispatches; re-run it after a batch rather than
editing the page.


### Capacity overrides

Codex exposes plan usage locally. Claude/MiniMax/Kimi/Grok usage depends on subscription vs API
billing and is not uniformly exposed by their CLIs; put only the values you can verify in
`data/capacity.json` (never secrets):

```json
{
  "agents": {
    "grok": { "provider": "xai", "billing": "plan", "usedPercent": 42, "resetAt": "2026-11-07T00:00:00Z", "planType": "plan" },
    "minimax-code": { "provider": "minimax", "billing": "plan", "usedPercent": 88 },
    "kimi": { "provider": "moonshot", "billing": "credits", "usedPercent": 20 }
  }
}
```

The same fields are accepted for any registered agent; `usedPercent` maps to
low/exhausted/ok, and `resetAt` is copied only when supplied.

## Adding or removing an agent

The roster is **data**, not code: `data/agents.json`. The dashboard has an **Add agent** form
(id, bin, lane, model flag, OpenRouter capability) and a **Probe bin** button that runs
`<bin> --help` + `--version` and fills the model flag for you. A `×` on any card removes it.
**Scan & register** checks the curated known-agent CLI list on PATH / `.agents/bin`, previews the
installed CLIs missing from the roster, lets you select which candidates to add, and registers only
those selected. Registration first researches each selected CLI: Context7 documentation is checked
for a headless command; if that finds nothing, a web fallback records evidence. Discovered commands
are attached to the agent, and the result popup says **fixed** or **unverified**. Known headless
contracts (Goose `goose run --no-session -t`, Cline `--yolo --json`, Kimi `kimi -p`, Grok
`grok --always-approve -p`) are probed from their real subcommand help, so a configured CLI arrives
with its headless command already visible. For grok those are three different things: `-p/--single`
is the one-shot prompt dispatch uses; `grok agent …` is Grok's ACP server (stdio / serve / headless
over the WebSocket relay) — no interactive UI, but it speaks a protocol rather than taking a prompt;
and `--agent <NAME>` only picks an agent profile, leaving the TUI interactive. The list covers the
roster defaults plus Kimi, Cline and Qwen Code. Goose has a `goose)` branch that passes `${GOOSE_FLAGS:-}`. Its provider and model live in
`~/.config/goose`, so agent2mind now reads that config and writes it only through an explicit provider
binding. A new agent lands
with a **scanned · new** badge and an amber **needs setup** state until it has a default model and a
verified flag. **Dispatch unsupported** means the roster disables dispatch or the scanner finds no
built-in branch or live-verified generic run template for that CLI.
CodeBuddy (T33) takes `--model <id>`; its ids are read from `codebuddy --help` ("Currently supported: (...)")
and cached like other CLI listings. Its default comes from `~/.codebuddy/settings.json` (`model`, hy3 here),
which agent2mind reports as the lane's current model; env.sh passes `--model` next to
`--dangerously-skip-permissions`. Goose accepts `--model`/`--provider` on
`goose run`, but its provider and auth still live in `~/.config/goose`.

**Verify** on any card runs read-only static checks: binary, CLI startup, model flag, advertised
model, `agent-dispatch` wiring, `*_FLAGS` plumbing and Orca support. Failures open copyable
step-by-step manual commands;
Context7 queries are offered for flag/auth documentation, but Context7 is not proof of local auth or
a model response. Static checks never send a prompt; run a tiny live task before calling a model
verified.
The scanner also searches `.agents/bin`, `~/.local/bin`, installer-local
`~/.minimax-code/bin` / `~/.minimax/bin` / `~/.mcode/bin`, npm/bun/cargo bins and nvm
directories, so a shared CLI install can live there — the
orca service executes it through the repo ACL — without a `/usr/local/bin` symlink.

An agent with no binary on PATH is registered but shown as **not ready** — that is the honest state.
Its history starts at zero, which is the "a lane exists only after ~3 logged dispatches" rule.

**Models vs agents.** Qwen and MiniMax are *models*; **Kimi** and **Qwen Code** are also separate
CLIs. Use the models through `pi` / `opencode`; both CLIs are discoverable under `.agents/bin` —
Kimi gained a shared `agent-dispatch` branch on 2026-11-10 (its first lane is in `sapa-bnn` — see
[`docs/KIMI.md`](docs/KIMI.md) for the per-account login). The separate `qwencloud` binary from
`@qwencloud/qwencloud-cli` is QwenCloud's account/model CLI, not a coding agent, and never appears
in discovery. The Fleet models row keeps Qwen, MiniMax and Kimi visible with family colors even when
the catalog lacks an id — a catalog miss is amber **not in catalog**, never hidden. Add a CLI only when it
brings something the model cannot — its own tool loop, sandbox or context handling — because a new agent
also costs an install, an auth flow, a flag probe and a lane with no history.

Cheap options already in the catalog (prices are OpenRouter's, per 1M tokens):

| model | in / out | context | use for |
|---|---|---|---|
| `qwen/qwen3-coder-30b-a3b-instruct` | $0.07 / $0.28 | 262k | cheapest mechanical edits |
| `qwen/qwen3-coder-flash` | $0.195 / $0.975 | 1M | bulk refactors with big context |
| `minimax/minimax-m3.1-flash` | $0.15 / $0.60 | 1M | the model opencode lost, now reachable |
| `moonshotai/kimi-k2.7-code` | $0.671 / $3.35 | 262k | code review / hard diffs |
| `moonshotai/kimi-k3.1-pro` | $2.00 / $10.00 | 1M | rare, highest-stakes review |

### Adding an agent without a dispatcher branch

Register the CLI with `headless.run`, an argv prefix whose first token matches `bin`. For example,
send `{"id":"demo","bin":"demo","headless":{"run":["demo","run"]}}` to `POST /api/agents`.
Custom templates accept one to eight tokens that start with a letter or digit. Put CLI options in
the agent's strategy flags. Kilocode already has a built-in template, `kilocode run --auto`.
Enable the agent and **Apply** to write its `A2M_RUN_<ID>` default to `env.sh`.

If Verify reports that the shared dispatcher needs the generic fallback, generate a copy and have
the operator install it once for all agents that use templates.

```bash
node tools/patch-dispatcher.mjs --agent generic --out ~/agent-dispatch.new
bash -n ~/agent-dispatch.new
sudo cp -p /usr/local/bin/agent-dispatch /usr/local/bin/agent-dispatch.bak.$(date +%Y%m%d-%H%M%S)
sudo install -m 755 ~/agent-dispatch.new /usr/local/bin/agent-dispatch
```

To verify with a live test, send `{"live":true}` to `POST /api/agents/<id>/verify` using the
dashboard's normal authentication. The CLI receives the configured flags and a prompt asking for
`OK`. With the generic fallback installed, the scanner marks the agent dispatchable after a passing
test is recorded, unless the registry explicitly disables dispatch. The dashboard's **Verify**
button runs the static checks.

## Providers and credentials

A provider is registered data, not a hard-coded vendor: id, kind, endpoint, API version and models in
`data/providers.json` (gitignored; no secret). The secret lives in
`~/.config/agent2mind/providers/<id>.key`, mode 600. Every UI/CLI response returns only a mask and a
SHA-256 fingerprint; the key never enters git, `fleet.json`, a plan, or a log.

Providers are the first-class list: each registered provider owns its endpoint, credential and
models, and agents are assigned a provider plus one of **that provider's** models.

Dashboard **Fleet → Providers & credentials**:

1. Pick a kind and **register the provider account**. **id and label are prefilled** from the kind,
   and so is the endpoint for a kind with a fixed base URL (OpenAI, OpenRouter, Anthropic, OpenCode
   Go, SumoPod, Z.ai, Kimi, DeepSeek, GitHub Copilot, JEV (TypeSafe), Gemini) — the visible value is what submit carries. Azure's `<resource>` template,
   Qwen's `{WorkspaceId}` template and the custom-gateway example stay placeholders and are never typed in. Tabbing into a textbox selects
   the template so typing replaces it. If the id already exists,
   registration auto-suffixes it (`azure-foundry-1`), and a duplicate label gets ` (2)`. Models are
   optional at this point.
2. Add its models: press **Test key & fetch models** in the form, or **Fetch models** on the provider
   card after registration. The key is validated read-only, then the resource's deployments/models are
   listed (Azure Foundry/OpenAI `/deployments`, v1 `/models`, OpenRouter/OpenAI/Anthropic `/models`).
   Select the ones to keep; no deployment names to type.
3. In **Agent bindings**, choose a default provider, an optional fallback, and a model **from that
   provider's list**. Pairs the agent's adapter does not support are refused, and a provider with no
   models cannot be bound.

Eight named vendors are catalog kinds, all API-key (Bearer) over the OpenAI-compatible surface; all but
Tencent are probed at `<base>/models`: **Qwen (Alibaba Model Studio)** (`DASHSCOPE_API_KEY`), **Z.ai (GLM API)**
(`ZAI_API_KEY`, `https://api.z.ai/api/paas/v4`; the GLM Coding Plan uses
`https://api.z.ai/api/coding/paas/v4` — set that endpoint explicitly instead of editing the plan),
**Kimi (Moonshot)** (`MOONSHOT_API_KEY`, `https://api.moonshot.ai/v1`; the API platform key, not the
Kimi Code subscription), **DeepSeek** (`DEEPSEEK_API_KEY`, `https://api.deepseek.com`),
**Tencent (CodeBuddy)** (the provider behind the codebuddy CLI, kind `tencent`; the old kinds `workbuddy` and
`codebuddy` still load; `CODEBUDDY_API_KEY`, plan and keys at codebuddy.ai, endpoint optional because the CLI has a built-in one; agent2mind
never tests or probes this key — Tencent's Token Plan terms allow it only inside supported AI tools — and
codebuddy stays on its native login unless you bind it), **GitHub Copilot** (`GITHUB_TOKEN`, a personal access token
with the `models` scope, `https://models.github.ai/inference`) and **Google Gemini (AI Studio)** (`GEMINI_API_KEY`,
`https://generativelanguage.googleapis.com/v1beta/openai`; the key comes from Google AI Studio and
only `GEMINI_API_KEY` is read — Vertex AI uses a different auth surface and is out of
scope; model ids keep their `models/` prefix exactly as listed) and **JEV (TypeSafe AI)**
(`TYPESAFE_API_KEY`, `https://api.typesafe.ai/v1`; the same key the decision checker reads).
Qwen has no fixed default: its base URL is workspace- and region-specific
(`https://{WorkspaceId}.<region>.maas.aliyuncs.com/compatible-mode/v1`, see the Model Studio
OpenAI-compatibility doc) and the key must match the region, so registration requires the real
endpoint and rejects the template. Choosing a kind only registers catalog data — it does not register
or authenticate an account, and registration support does not imply worker-binding compatibility:
adapter support stays the explicit per-agent lists below.

For Azure Foundry, the endpoint format matters for discovery:

- **Project endpoint** `https://<resource>.services.ai.azure.com/api/projects/<project>` supports
  automatic deployment discovery via `/deployments?api-version=v1`.
- **Resource v1 endpoint** `https://<resource>.services.ai.azure.com/openai/v1` has no deployment list;
  `/openai/v1/models` may still list models, but a custom deployment such as `gpt-6-luna` must be typed.
  Both formats are accepted: agent2mind strips `/openai/v1` for Goose (which appends it) and uses or
  appends it for Codex. Azure probes try `api-key` first, then `Authorization: Bearer`.

Two fields are easy to confuse: **env variable name** is the *name* the agent reads
(`AZURE_FOUNDRY_API_KEY`, `AZURE_OPENAI_API_KEY`, `OPENAI_API_KEY`, …), while **API key (secret)** is
the value itself. Leave the env name at the default for Goose; a custom name only makes sense for a
Codex custom provider. The secret is stored 600 and never returned by the API.

**API version** is optional and v1 is the guided default. For Azure AI Foundry project endpoints,
leave it blank — Goose defaults to `v1`. For Azure OpenAI, prefer a v1 endpoint
(`https://<resource>.openai.azure.com/openai/v1`) and leave the field blank: the v1 API rejects
`api-version`, and agent2mind omits it from the Codex profile, Goose env and validation probe. Only a
legacy Azure OpenAI endpoint needs a dated version such as `2025-04-01-preview`; Codex passes it as
`query_params`, and Goose receives it as `AZURE_OPENAI_API_VERSION`. The form's hint follows the kind.

The **Providers & credentials** pop-up stays open while you edit; the backdrop and Escape do nothing.
It stays open after **Register provider** so you can assign the new provider and models to agents; only **Close** or **Cancel** close it. **Cancel** discards the form.

Each provider card has **Remove…** at the bottom. It asks you to type the provider id, then removes the
record, clears its agent bindings and deletes the stored key for the current account. The old one-click
`×` is gone on purpose.

The same flow from the CLI:

```bash
node src/cli.mjs provider list
node src/cli.mjs provider add --id azure-foundry --kind azure-foundry \
  --endpoint https://<resource>.services.ai.azure.com/api/projects/<project> \
  --api-version v1 --models gpt-5.6-sol
printf '%s' "$KEY" | node src/cli.mjs provider key set azure-foundry
node src/cli.mjs provider bind goose --provider azure-foundry --model gpt-5.6-sol
node src/cli.mjs provider bind codex --provider native --fallback azure-foundry --model gpt-5.6-sol
node src/cli.mjs provider test azure-foundry
node src/cli.mjs plan
```

`Apply` writes only what the bound agent understands:

| Agent | Written by Apply |
|---|---|
| `codex` | `~/.codex/<provider>.config.toml` per provider/fallback; the base `config.toml` stays primary |
| `goose` | `~/.config/goose/config.yaml` `active_provider` / `providers.<id>` for the primary |
| `pi` | `~/.pi/agent/settings.json` plus `models.json` for a Foundry/OpenRouter binding |
| `opencode` | `~/.config/opencode/opencode.json` custom provider plus env |
| `qwen` | env only (`OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL`); `~/.qwen/settings.json` stays manual |

Qwen Code has no settings writer yet, so a binding is env-only: Apply exports the reference and
labels the provider file as manual instead of pretending to edit `~/.qwen/settings.json`. The
supported kinds are the verified OpenAI-compatible set (`openai`, `custom-openai`, `openrouter`,
`opencode-go`, `sumopod`); Azure and Anthropic are refused until their auth paths are tested.

`env.sh` carries **references** to the vault (`$(cat .../providers/<id>.key)`), never the key. Apply
also writes the same references into the service account's `~/.profile` and `~/.bashrc`, so
Orca-launched agents inherit the provider env without a manual shell step. Fleet
lanes carry `provider`, `providerFallback` and `providerModels`, so
`bin/agent-project --fallback` (or `--provider <id>`) selects the fallback at dispatch time and injects
the provider env into the dispatcher child. Codex has profiles, not native automatic failover;
"fallback" is a policy decision at dispatch, not a hidden retry. Goose's Azure default is its
`active_provider`; `GOOSE_FLAGS` remains an explicit override. Both `CODEX_FLAGS` and `GOOSE_FLAGS`
are honoured by the shared dispatcher.

Adapters are explicit, not guessed: Codex, Goose, Pi, OpenCode and Cline support the Azure /
OpenAI-compatible kinds (Cline maps custom endpoints to its `openai-native` id);
vendor-locked agents (`agy`, `grok`, `muse`, `dsh`) are not
offered; `codebuddy` takes Native (default) or a Tencent provider. Nothing here needs sudo: the dashboard runs as `orca` and writes Orca's own configs.
Root-only steps stay copyable, and a narrow root helper is an optional later step — the unit has
`NoNewPrivileges=yes`, so a plain sudo button cannot work.

## Service control (one-click restart)

The **Service** button in the header shows `agent2mind.service` and, after a one-time root setup,
restarts it from the page. The dashboard runs as `orca` and cannot sudo; it only writes one trigger
file. A root-owned systemd path unit watches that file and restarts the service. No arbitrary command
crosses the privilege boundary.

### One-time setup — run as a sudo-capable host user (for example `mlk`), not as `orca`

```bash
sudo tee /etc/systemd/system/agent2mind-restart.service >/dev/null <<'EOF'
[Unit]
Description=Restart agent2mind after a dashboard request

[Service]
Type=oneshot
# Clear the trigger before restarting so the path unit cannot loop.
ExecStartPre=-/bin/rm -f /home/orca/.config/agent2mind/restart-request
ExecStart=/bin/systemctl restart agent2mind.service
# Hermes gateway is mlk's user unit; the leading '-' keeps a Hermes failure from blocking the restart.
ExecStart=-/usr/sbin/runuser -u mlk -- env XDG_RUNTIME_DIR=/run/user/1000 DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus systemctl --user restart hermes-gateway.service
EOF

sudo tee /etc/systemd/system/agent2mind-restart.path >/dev/null <<'EOF'
[Unit]
Description=agent2mind dashboard restart trigger

[Path]
PathExists=/home/orca/.config/agent2mind/restart-request
Unit=agent2mind-restart.service

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now agent2mind-restart.path
systemctl is-active agent2mind-restart.path   # expect: active
```

If the service runs with a non-default `AGENT2MIND_STATE`, use that directory in `PathExists` and
`ExecStartPre`. The **Restart service** pop-up shows the same commands with a **Copy setup commands** button when
the trigger is missing.

After that: **Restart service → Restart agent2mind**. The page polls `/api/service` until the PID changes.
The same root helper also restarts `hermes-gateway.service` for the `mlk` user so Hermes reloads its MCP
tools; a Hermes failure is ignored so the dashboard restart still succeeds. To skip it, install the unit
without the second `ExecStart`, or set `A2M_HERMES_RESTART=off` before regenerating the setup.
Manual fallback, also as a sudo-capable host user: `sudo systemctl restart agent2mind`.

### Which shell user for what

| Task | User / shell | Notes |
|---|---|---|
| Provider form, bindings, Apply, Service restart | `orca` via the dashboard | no shell; the dashboard runs as `orca` |
| One-time restart-unit install, manual restart | sudo-capable host user (for example `mlk`) on `mlk-server` | host shell, not the sandboxed agent shell |
| `npm test`, `git`, provider CLI | `mlk` in `~/projects/agent2mind` | CLI vault is `mlk`'s; service vault is `orca`'s |
| `goose configure`, `codex login`, agent auth | the account that runs the agent | `orca` for fleet agents; `mlk` for personal CLI use |
| `/usr/local/bin/agent-dispatch` changes | sudo-capable host user (for example `mlk`) | the dashboard only proposes the patch, never writes it |

Provider keys saved from the dashboard live in Orca's `~/.config/agent2mind/providers/`; a CLI run as
`mlk` writes `mlk`'s own vault. Both show a fingerprint, so you can compare without copying the secret.
Cross-account key copy remains a phase-4 helper; the restart trigger above is the implemented
privileged path.

## Fleet controls

The Fleet tab includes the same reference in an expandable **field guide**. Every edit is stored in
`data/strategy.json`; **Apply** is what writes it to `env.sh` and projects.

> **Apply starts disabled.** It becomes clickable only after **Preview plan** finds writable changes
> (or a `Sync With Orca` symlink). If you do not see the button after upgrading, restart the service
> and hard-refresh the browser.

### Coordinators are observed, not dispatched

Above the agent cards, a read-only strip lists **Claude**, **Hermes** and **JEV** with the binary the
account running the dashboard can resolve (`not on PATH` otherwise; JEV is a service, so it has no
CLI). The strip does not assign worker lanes. Worker exclusion follows `policy.coordinators`:
Claude can receive a project lane when explicitly removed from that list; Hermes and JEV cannot. The strip is
evidence about *this account's* install, not a roster membership test — `hermes` under
`/home/mlk/.local/bin` is invisible to the `orca` service, which owns a separate `~/.hermes` profile.
`node src/cli.mjs scan` prints the same three lines.

### Add-agent form

| Control | Meaning | How it is used |
|---|---|---|
| `id` | Short unique agent key used on the card, in strategy, and in `<ID>_FLAGS`. | Lowercase, 2–25 chars; no duplicate. Hyphens become underscores in env names (`minimax-code` → `MINIMAX_CODE_FLAGS`). |
| `bin` | Executable command name the service must find. | Bare command only, no path; **Probe bin** checks it. |
| `lane` | Routing label for the kind of work. | Used by the ladder and project lane maps. |
| `model flag` | CLI flag that switches model (`--model`, `-m`, …). | Filled by Probe when advertised; stored in strategy. |
| OpenRouter select | Vendor-locked / supported / native / proxy. | Decides which models the card picker offers. |
| **Probe bin** | Runs `<bin> --help` and `--version`. | Read-only; writes nothing. |
| **Add agent** | Adds the roster entry to `data/agents.json`. | Creates the card only; use **Save** then **Apply**. |
| **Scan & register** | Finds known installed CLIs missing from the roster. | Wait for the candidate form → select agents → **Register selected**; new cards get `scanned · new`. |

### Agent card

| Control | Meaning | How it is used |
|---|---|---|
| **model** picker | Model written into `<ID>_FLAGS`. | Auto-saves after 400ms; **Apply** writes files. |
| **provider** (top of the model picker) | Binds a registered provider + model to the agent. | Only adapters that accept the agent are listed; `no key` means the vault entry is missing. Saved to strategy via the bind API; **Apply** writes the config. |
| **extra flags** | Raw CLI flags appended after the model flag. | Auto-save, then Apply; Preview shows the composed command. |
| **×** | Removes only the roster entry. | History remains; a later scan can offer the binary again. |
| **provider mark** | 24×24 brand mark, bottom-right. | Read-only; follows the selected model. |
| red **! / setup required** | Hard block: binary missing or no dispatcher branch. | Fix PATH/install or add the dispatcher branch. |
| amber **needs setup** | Binary exists; model or flag needs attention. | Pick a model or verify the flag. |

### Apply panel

| Button | Meaning |
|---|---|
| **Save** | Writes `data/strategy.json` immediately; reports failures instead of a false success. |
| **Preview plan** | Read-only diff of `env.sh`, project `fleet.json`, lane tables and symlinks. |
| **Apply** | Writes the previewed plan with 600-mode backups, then shows the required `source` command. Disabled until Preview finds changes. |
| **Sync With Orca** | Links missing agent binaries and registers the agent2mind MCP server in the orca account’s Claude config; preserves other servers. |
| **also update `~/.claude/CLAUDE.md`** | Optional global lane-table target. |

**Apply does not run `source` for you.** After Apply, the pop-up shows:

```bash
source ~/.config/agent2mind/env.sh
```

`agent-dispatch` also sources `env.sh` itself on every run; since T31 the file only supplies defaults
(`export X="${X-value}"`), so a project lane pin passed by `bin/agent-project` wins. Project `docs/agents/fleet.json` is the lane
map/handoff evidence. `bin/agent-project` is the explicit project runtime adapter: it reads the
fleet, validates the lane, exports that lane's flags, and invokes the selected dispatcher. Use
`--dispatcher`, `$AGENT2MIND_DISPATCH`, or fleet `runtime.dispatcher` for a private copy when the
shared `/usr/local/bin/agent-dispatch` lacks a branch (for example Goose). A fleet `runtime.dispatcher`
is project-controlled, so it runs only when its real path is the shared dispatcher,
`$AGENT2MIND_DISPATCH`, or listed in `$AGENT2MIND_DISPATCH_ALLOW`, and the file is owned by root or this
user and not group/world-writable; otherwise `agent-project` exits 2. Raw `agent-dispatch` still
needs the environment; see [`docs/PROJECT-RUNTIME.md`](docs/PROJECT-RUNTIME.md).
## Settings → AI Models & Agent Roles

The **Settings** tab configures the five global roles (one provider + model each, separate from
per-project worker lanes): Orchestrator (`~/.claude/settings.json`), Assistant/Hermes
(`~/.hermes/config.yaml`), JEV Decision, MS Decision, and Reviewer. Each role supports primary +
fallback models, reasoning effort, temperature, token limits, timeout, retries, a real connection
test, and Save/Apply/Restore. `GET /api/roles` returns each registered provider's `models` exactly
as the provider registry holds them, and `POST /api/roles/apply` validates server-side (known role,
registered provider, non-empty model that the provider's registry row lists when it lists any;
Anthropic-only orchestrator; effort from `GET /api/roles/capabilities`; at most 3 registered fallback
models) before writing, and returns 400 `blocked` without writing on failure. Effort and fallback are
applied for real: orchestrator `effortLevel`/`fallbackModel`, Hermes `agent.reasoning_effort` (DeepSeek
v4+/flash only) and `fallback_providers`, MS Decision deployment fallback, reviewer fallback order;
JEV's fallback is fixed (MS Decision). Success returns the readback `{ok, roleId, provider, model, before}` — `before` being the
previously applied file value, or the previously recorded model for the runtime roles, whose apply
persists to `roles.json`. Reviewer policies (Disabled / Advisory / Automatic / Mandatory) gate
task acceptance. High-impact tasks require at least automatic review. Under `mandatory`, every
implementation task needs an accepted independent review. A clean reviewer verdict lets the
orchestrator accept the task (operator decision, 2026-11-29). Human approval is required for plans
marked `humanApprovalRequired` and for merging or pushing `main`.
Model use is logged to `<state>/model-usage.jsonl` (`/api/roles/usage`) with configured-vs-actual
model and fallback transitions. Modules: `src/role-config.mjs`, `src/role-apply.mjs`,
`src/role-validate.mjs`, `src/role-runtime.mjs`, `src/exec-file.mjs` (spawn-based `execFile`
replacement that keeps output after a blocked event loop and bounds the wait).

### AI Strategies (versioned role configuration)

The Settings tab also hosts **AI Strategies**: named, immutable revisions of the
whole role configuration plus execution/decision/validation policy
(`data/strategies/<name>/rev-<N>.json`, assignments in
`data/strategies/index.json`). Revisions are validated on save (same gate as
role Apply), compared as stored-JSON diffs, and assigned per project; unbound
projects keep the global `roles.json` behavior. The scheduler resolves the
bound revision per job (`readRolesForProject`, fallback `loadRoles`). API:
`GET/POST /api/strategies`, `POST /api/strategies/:name/revisions`,
`GET /api/strategies/:name/diff`, `POST /api/strategies/assign`. Migration:
`node tools/migrate-roles-to-strategy.mjs` snapshots the global config to
`balanced/rev-1`. Detail: [`docs/prd/2026-12-08-ai-strategy.md`](docs/prd/2026-12-08-ai-strategy.md).

### Decision and reviewer profiles

Define named profiles in `data/roles.json` under `decisionProfiles` and `reviewerProfiles`.
Set `defaultDecisionProfile` and `defaultReviewerProfile` to choose the defaults. A project can
select profiles by name with `policy.decision` and `policy.reviewer` in `docs/agents/fleet.json`.

Reviewer mode `lanes` selects reviewers from the project's eligible review lanes. Mode `dedicated`
specifies an `agent` and `model`. If that reviewer cannot be used, `fallback` can be `hold` (the
default) or `lanes`. The pick endpoint refuses an unknown profile name with 400; a profile
that becomes invalid later (deleted from or edited in `roles.json`) holds the review gate at run time. With neither
profile configured, projects keep the existing behavior of JEV decisions with MS Decision as a
fallback and lane-based review.

Decision providers are `jev`, `mai-decision`, `h2o-lightning`, `laya-local` and `laya-service`;
the seeded `default` decision profile is `{provider: 'jev', fallback: ['mai-decision']}`. The
profile APIs are `GET`/`POST /api/roles/decision-profiles` and
`GET`/`POST /api/roles/reviewer-profiles`: deleting `default` is 400, deleting the configured
default or a profile projects select is 409 with the `projects` list, and saving the first named
profile seeds the built-in `default`. Per-project picks go to
`POST /api/projects/<name>/{orchestrator,decision,reviewer}` with `{profile|null}` (strategy
only, `applyRequired: true`); Apply writes `policy.decision` and `policy.reviewer` the same way
it writes `policy.orchestrator`.

```json
{
  "decisionProfiles": { "standard": { "provider": "jev", "fallback": ["mai-decision"] } },
  "defaultDecisionProfile": "standard",
  "reviewerProfiles": { "standard": { "mode": "lanes" } },
  "defaultReviewerProfile": "standard"
}
```

## Architecture command center

The Architecture tab (`#architecture`) is a functional mission-control view over the same local state.
The design system, state precedence, motion rules and verification are documented in
[`docs/ARCHITECTURE-COMMAND-CENTER.md`](docs/ARCHITECTURE-COMMAND-CENTER.md).

- **Project rail** — one map per project plus the Fleet overview. Selecting a map inspects it; it no
  longer auto-checks the project. Check projects in **Projects** when you want Generator, Apply or
  Deploy to write.
- **Orchestrator container** — one shared violet coordination container, not a third agent or model.
  It holds **Hermes** (Agent Coordinator) and **JEV** (Orchestration Partner) as separately selectable
  roles, plus the shared objective, overall status and combined activity summary.
- **Hermes** — visible assignment and dispatch point: managed task lanes, assigned agents/models,
  plan or map order, returns, and the real Generate/Generator/Apply/Deploy actions. Dispatch remains
  operator-triggered; Hermes does not invent autonomous work. The **plan model** selector only chooses
  the planning model and never replaces Hermes or JEV.
- **JEV** — independent routing check, invoked on demand. The dashboard exposes no live JEV stream,
  so it stays on Standby and is never shown as approving every task or dispatching agents.
- **Agent model panels** — real configured agents or project lanes with provider marks, role, model,
  task, state, indeterminate progress when no percentage exists, and the latest recorded result. Every
  worker panel carries its own identity accent from the shared registry (`public/agent-identity.js`),
  assigned by agent ID and stable across reloads, and the assignment edge enters through Hermes.
- **Inspector and activity** — contextual details for the Orchestrator container, Hermes, JEV, Reviewer, an
  agent, task, connection or gate, plus an expandable timeline of session actions, project dispatches
  and gate days. Selecting an agent highlights its assignment path through Hermes. The Orchestrator's
  `N failed` count is a button: it opens the failed tasks for the current source and scope with agent,
  task, reason, exit code and time, and each row opens that agent. The agent inspector also carries
  **Recorded on this project** — dispatches, failed/returned results, failure classes and last date
  from the routing log — and marks fewer than three records as *untested*, not a verdict.
- **Controls** — pan, zoom, fit, reset, keyboard selection, Motion toggle, responsive stacked flow and
  an on-demand mobile details sheet. The constrained inspector scrolls with a theme-aware rail; the
  page, activity, docs and plan surfaces share it. Reduced motion is honored automatically.
- **Dark / Light / System** — a three-icon segmented control in the header, persisted in `localStorage`; System follows the OS.
  Both themes use the same semantic tokens and separate foreground/background/border tokens for each
  execution state. Light mode uses cool off-white surfaces and deeper accents, not inverted neon.
  Switching themes does not reset the graph, selection, progress, or orchestrator state.

All states come from real scan, strategy, health, capacity, gate and `/api/projects/{name}/activity`
data. Contrast is checked in `test/theme.test.mjs` for both themes (text, status badges, identity
marks, focus rings and active edges); `test/architecture-hierarchy.test.mjs` guards the container and
no-direct-JEV-edge contract. No progress percentage or worker message is invented; task-assignment
and result-return pulses only run while a real Orca deploy request is in flight. The shared container
is a presentation hierarchy over the existing engine: the selected Opus/Fable plan model still
produces layouts, and Orca dispatch is operator-triggered. The project **map** buttons still open the
compact saved-manifest lane map and its live activity strip. Projects → **agents** reads the same saved
`fleet.json` lanes first, then strategy project config, then dispatch history, and labels the source.

### Live execution and Simulator

The Architecture header has a **Live / Simulator** switch, a **monitoring source** selector and a
connection badge. Everything here observes; nothing starts, routes or cancels a run. The Simulator
has its own address — `#architecture/simulator` (or the short `#simulator`), while `#architecture`
opens Live — so a demonstration can be linked or shared without changing the tab.

| source | reads | what it can show |
|---|---|---|
| **agent-dispatch** | `GET /api/runs` → each worktree's `.agent-status` + `.agent.log` (`src/runs.mjs`) | assigned, working, dependency-setup phase, completed / failed / timeout / setup-failed with exit code and commits, incremental log output |
| **Orca runs** | `GET /api/runs?source=orca` → read-only `orca-ide orchestration` `status`, `run-list`, `task-list`, `worker-list`, `gate-list`, `worker-read` (`src/orca-monitor.mjs`) | the Run objective, task status (`pending/ready/dispatched/completed/failed/blocked`), worker liveness, human-prompt waits, decision gates, cancellation, worker output |

The badge shows what was detected, never assumed: **Live · Orca** only when the server environment
carries Orca's `ORCA_PANE_KEY`/`ORCA_AGENT_HOOK_PORT` (or `AGENT2MIND_CONTEXT=orca`), otherwise
**Live · Standalone**; **· limited** when the server is not the `orca` user; **Orca unavailable** when
the Orca runtime is not reachable; **Disconnected** when the server stops answering. A failure never
switches to the **Simulator** — the banner offers **Retry**, **Use agent-dispatch** and **Try the
simulator**.
The Orca monitor refuses every mutating verb and never calls `orchestration check` (that would consume
the coordinator's messages). Live never draws a Hermes–JEV exchange, tool call or dependency the
backend does not report, and “Working” means the process/worker is live, not that inference is visible.

### Coordination records and supervision

Worker execution and coordination are separate facts. `src/coordination.mjs` records
`objective.submitted`, `hermes.acknowledged`, `jev.check.requested/completed/failed`,
`assignment.authorized/rejected`, `dispatch.requested/acknowledged/failed`,
`handoff.received`, `result.reported` and `orchestrator.decision` in an append-only JSONL log with a
stable `correlationId` and `handoffId` that exist **before** any task row. The same live feed
(`/api/live/state`, `/api/live/stream`) carries those records; the Hermes panel reads
**Awaiting Hermes acknowledgment / Coordinating / Awaiting dispatch acknowledgment / Dispatched /
Result reported**, and the JEV panel reads **Checking / JEV returned: accept|escalate / check failed /
Not observed**. An objective that was sent but not acknowledged is never shown as received, and a view
with no records says **Not observed** rather than Ready or Standby. A snapshot restores coordination
state without replaying its animation.

Real JEV checks (`src/jev.mjs`), the real dispatch boundary (`bin/agent-project`), CLI `assign` and
the MCP tools `coordination_record` / `coordination_state` / `coordination_inbox` publish these
records. The backend also runs a supervisor at boot, independent of browser subscriptions: every 30 s
it appends one deduplicated notification per overdue acknowledgment, JEV result, dispatch
acknowledgment or open decision, persisted in the coordination log/inbox and exposed at
`GET /api/coordination` and `GET /api/coordination/inbox`.

**Simulator** is a deterministic, client-only demonstration (`public/exec-model.js`): the
Orchestrator dispatches the objective to Hermes and context to JEV, Hermes and JEV exchange routing
checks over parallel paths, Hermes assigns tasks, agents run concurrently beside one idle panel with
streamed output and tool markers, one waits on a dependency and receives a handoff, results return,
and the *Failure, retry and cancellation* scenario adds a failed test run, a retry and a
Cancelling → Cancelled task. Play / pause / restart / speed; no Orca session, CLI login, API key or
inference. Its store is bound to source `simulation` and rejects live events (and vice versa).
Directional packets (sender pulse → travel → recipient ack, `public/arch-motion.js` + GSAP core) make
every handoff visible: packets travel in the sender's accent and land with a recipient-colored
acknowledgment. Each working panel runs its own managed timeline (icon orbit, perimeter sweep,
badge pulse); execution state, communication effects and selection stay independent, and
reduced motion replaces travel with static directional highlights.

### Project sweeps on a schedule

A repeating project sweep is a Hermes cron job, not a dashboard subscription. The planner is
project-agnostic: it uses `<project>/docs/agents/SWEEP.md` (preferred) or the older
`/srv/orca/briefs/<project>/sweep.md`, checks that the brief is readable by the account running the
planner, and prints one named job per project. It creates nothing by default:

```bash
node src/cli.mjs sweeps                  # dry run for every scanned project
node src/cli.mjs sweeps sapa-bnn         # one project
node src/cli.mjs sweeps --script > /tmp/hermes-sweeps.sh
node src/cli.mjs sweeps --apply --yes    # explicit persistent-job creation
```

Start from `docs/SWEEP-BRIEF-TEMPLATE.md`; keep the brief project-specific, bounded and idempotent.
`docs/SWEEP-SCHEDULE.md` covers account/readability, gateway restarts, overlap and pausing.

## Hermes capability routing

Hermes verifies a worker from a **live agent×model matrix**, then asks JEV to assess the match; it does
not route from a remembered model list. `src/capabilities.mjs` builds that matrix from the current
scan, strategy, health and OpenRouter catalog; the dashboard refreshes it and the server also refreshes
it every 60 seconds. The snapshot is `data/capabilities.json` (gitignored), exposed at
`GET /api/capabilities?taskType=core`.

The MCP server in `mcp/capabilities.mjs` gives Hermes:

- `mcp_agent2mind_fleet_capabilities` — pass `projectRoot` (the workspace absolute path) to read
  that checkout's `docs/agents/fleet.json` and add `assigned`, `fleetLane`, `usedHere` next to the
  machine-wide `dispatchable` flag; every result carries a `context` block naming the root and source
- `mcp_agent2mind_recommend_model`
- `mcp_agent2mind_model_feedback` — external modelgrep evidence, source-stamped
- `mcp_agent2mind_report_capability` — wraps a worker's evidence and asks JEV to validate the routing
- `mcp_agent2mind_jev_check_decision` — records the request and the returned verdict/failure in the coordination log
- `mcp_agent2mind_coordination_record` — record an objective, acknowledgment, assignment, dispatch, handoff, result or decision with one correlation id
- `mcp_agent2mind_coordination_state` / `coordination_inbox` — read observed handoffs, Hermes/JEV state and supervisor reports
- `mcp_agent2mind_assessment_submit` — hand Hermes **one** authorized task package; it acknowledges, checks local
  eligibility, fetches Artificial Analysis + modelgrep evidence (cached), consults JEV and dispatches or reports a blocker
- `mcp_agent2mind_assessment_state` / `assessment_failure` / `assessment_decide` — read assessments, report a confirmed
  worker failure (recommendation only), or record the Orchestrator's decision. Decisions include
  `accept`, `cancel`, `reassess`, `retry`, `reassign`, and `regate` (re-run a failed quality gate on the same implementation).

CLI: `node src/cli.mjs hermes submit --task task.json | state | tick | failure | decide | runtime` (see docs/HERMES.md).

Artificial Analysis is configured separately as `mcp__artificial_analysis__*` and is the preferred
external source for benchmarks, speed, pricing and context. `mcp_agent2mind_model_feedback`
(modelgrep) is a second external source. Context7 (`mcp_context7_*`) is for current library
documentation only — **it does not establish model capability, availability, speed or cost.**

JEV's existing `/usr/local/bin/gate-push` is a diff gate, not a routing scorer. The decision tool calls
the TypeSafe API and needs `TYPESAFE_API_KEY` (or a readable `JEV_KEY_FILE`); without it the tool says
`no_api_key`, which Hermes must treat as not approved.

See [`docs/HERMES.md`](docs/HERMES.md) for the MCP config, dynamic-refresh rules and JEV caveats, and
[`docs/CONTEXTS.md`](docs/CONTEXTS.md) for the Claude Code TUI vs Orca strategy and workspace policy.

## Orchestrator contract

Both project schemas — `CLAUDE.md` and `AGENTS.md` — receive the same marker-delimited
orchestrator contract on every Apply for a ticked project:

```text
<!-- agent2mind:orchestrator:start -->
...
<!-- agent2mind:orchestrator:end -->
```

The source is `src/orchestrator.mjs`. It tells the orchestrator (the `orchestrator` role in `data/roles.json`; default Claude Opus) to:

- treat `docs/agents/fleet.json` as the project-assignment source of truth for lanes, models, flags
  and policy — `dispatchable` in the live matrix is machine support, not a lane;
- prepare first: inspect, clarify, investigate, write the plan, define interfaces and acceptance
  criteria, and prepare worker briefs; preparation needs no direct-implementation exception;
- use the **high** quality class (default Claude Opus) for difficult/ambiguous/high-risk
  planning and review, the **standard** class (default Claude Sonnet) for moderate, well-scoped work;
- give JEV the independent suitability/probability check and treat `escalate`/`no_api_key`/error as
  unverified, never approval;
- give Hermes assignment verification, dispatch and reliable delivery; it does not decide scope or
  recover a failure on its own;
- return a confirmed failure to the Orchestrator, who chooses retry, reassignment, decomposition,
  deferral, cancellation, escalation or a bounded last-resort exception;
- decompose every task with an owner, `Files:` allowlist, verify command and dependencies; a
  nontrivial task cites its plan id and authorized revision;
- classify capability needs, ambiguity, incorrect-result impact and review depth before comparing
  cost or external rankings among locally eligible implementers;
- reserve a separate, appropriately capable reviewer session and task, with exact base/head evidence,
  findings-driven corrections and re-review of materially changed revisions;
- delegate implementation: production code changes go to a capable worker, and the Orchestrator
  implements directly only through a recorded, bounded exception (`strategy.policy.delegation`);
- queue while capable lanes are busy; a shared permission/environment/requirement blocker is reported,
  never routed around;
- treat integration as a first-class task: merge only after required checks, reviews, combined-behavior
  verification and authorization pass;
- respect `onlyCoordinatorDispatches` and the project's effective `maxConcurrent` (its assigned,
  ready and dispatchable lanes; an optional numeric ceiling throttles it; an empty lane list means
  nothing to dispatch);
- report the required handoff fields or stop rather than guessing.

The same gate runs in the backend (`src/delegation.mjs`): `recommend_model` returns
`delegation.decision` (`prepare`, `delegate`, `queue`, `blocked`, `orchestrator-exception`),
`node src/cli.mjs assign <project> --task <task.json>` evaluates one task, and each dispatched lane is
recorded. `src/plan.mjs` adds the plan-first lifecycle and the dispatch gate used by the assessment
pipeline: drafts, stale revisions, cancellation, missing required assessments, unresolved blocking
findings, dependency waits and duplicate authorization cannot reach the dispatcher. `node src/cli.mjs
workplan …` records the transitions and `/api/plans` exposes the current revision, findings, JEV state
and authorization. Decisions are appended to
`~/.config/agent2mind/assignments.jsonl` (600; `AGENT2MIND_ASSIGNMENT_LOG` overrides the path) and
mirrored to the gitignored `data/assignments.jsonl` (644) so the service-account dashboard can read
the coordinator's records. While an exception is current, the Architecture view shows **“Orchestrator implementing — exception”** with
its reason on the Orchestrator panel; `node src/cli.mjs assign --complete <task-id>` closes it and
returns the Orchestrator to coordination. Integration gates are recorded with `integrationRecord()`.

### Architecture Character view

Worker panels on the Architecture map offer an optional **Character view** (`public/agent-character.js`,
`public/character-art.js`): a frameless 2.5D SVG holo-workstation with five deterministic robot
archetypes (`orbital-drone`, `rounded-explorer`, `geometric-sentinel`, `floating-prism`,
`compact-assistant`), per-agent (`[data-char-toggle]`) and global (`[data-char-all]`) toggles persisted
in `localStorage` (`a2m-characters/v1`), and a model badge reusing existing provider glyphs from
`public/logos.js` (or `#char-badge-neutral` when unknown). Poses (`idle`, `queued`, `working`, `paused`,
`decision`, `settled`, `fault`, `unknown`), workstation props (keyboard, desktop monitor, notebook), and
task-type telemetry are driven strictly by real execution states and declared `Type:` / `taskType`
categories (`implementation`, `research`, `testing`, `review`, `documentation`, `integration`, or
`neutral` when undeclared) — never inferred from task labels, branch names, or output. Orchestrator,
Hermes, and JEV panels remain unchanged.

The matrix marks a model available only when the agent is ready, dispatchable, **and** the agent
actually advertises that model. A model typed into strategy but not advertised by the CLI stays
`verified:false` and is excluded from recommendations. An agent whose CLI publishes no model list
(copilot) gets `available: null` (unknown, not false): the lane's pinned model then counts as
available only while the lane's `verifiedAt` is within `policy.freshnessDays` (default 14); otherwise
assignment refuses it with "availability unknown … re-verify the lane". Every agent also gets a capacity record:
idle/busy (live process/worktree evidence), provider (model/config), OpenRouter credits when
applicable, and token/reset headroom only when a real source exists. Codex plan usage is read from
its local `account/rateLimits/read` app-server API (usedPercent, plan type, reset time); other
providers can be supplied through `data/capacity.json` because their billing surfaces differ.
Unknown headroom stays `unknown`; reset time is not invented. Recommendations score those fields
for every agent, and keep at least one best model per eligible agent before filling the limit.

External feedback is available through `mcp_agent2mind_model_feedback` (Hermes) /
`mcp__agent2mind__model_feedback` (Claude/Orca), which pulls modelgrep.com's free JSON API; Hermes can
also use the Artificial Analysis MCP server. Set the AA key from the dashboard
(**Spend observed → Artificial Analysis → Test & save**) or `node src/cli.mjs key aa set`. It is
stored in `~/.config/agent2mind/aa.key` (600), tested against the AA MCP endpoint before saving, and
synced into the running account's `~/.hermes/.env`; the form warns if the Hermes config has no
`artificial-analysis` entry. These are advisory benchmark, price and capability evidence; they never
override local readiness or `fleet.json`.

The contract recognizes both naming schemes:
Hermes uses `mcp_agent2mind_*`, while Claude Code/Orca uses `mcp__agent2mind__*`. Claude Code MCP
registration is **per account**: mlk and orca each need
`claude mcp add-json -s user agent2mind ...`; this repo also carries `.mcp.json` for sessions started
inside it. If neither is present, mark JEV unavailable, use `gate-push` only as the diff gate, and
fall back to `fleet.json` / `LADDER.md` / `ROUTING-LOG.md` for capability/context.

Existing project docs get the block appended or replaced in place; generated docs include it
directly. Hand-written text outside the markers is preserved.

## Design rules

- **Observed vs desired is always shown.** The strategy never silently claims a model is set.
- **Derived values are derived.** `baseFlags` comes from the flags that actually work (e.g. muse's
  `--disable-sandbox`); only the model token is swapped. Hand edits are kept via `baseFlagsEdited`.
- **A lane exists only after evidence.** The roster mirrors history, not aspiration.
- **Preview before write.** Every change is listed with its file and line counts.
