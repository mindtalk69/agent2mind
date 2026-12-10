# agent2mind — user guide

> **If you remember only one thing**
> ```bash
> cd ~/projects/agent2mind && ./bin/serve.sh
> ```
> then open <http://127.0.0.1:7317> (or the tailnet URL in §7). Change a model → **Preview plan** →
> **Apply**. That is the whole product.

---

## 1. What it is, in 30 seconds

A local dashboard that owns one question: *which model and flags does each coding agent run, and is
that choice still working?* It reads the machine (installed agents, their configs, every
`tasks/ROUTING-LOG.md`, token usage, the branch gate), shows you the evidence, and writes the
configuration back to the files the dispatcher actually reads.

It dispatches only Orchestrator-authorized work: the assessment supervisor sends authorized
packages through Hermes and retries per the recovery policy, while ad-hoc runs stay with
`agent-dispatch` and the coordinator. The Architecture **Deploy** button is the one exception — it
explicitly starts Orca onboarding workers from a confirmed plan. agent2mind is the control panel and
the memory.

The project documents follow the [LLM Wiki pattern](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f);
see [docs/LLM-WIKI.md](docs/LLM-WIKI.md) for the key map (`schema` / `index` / `log` / `glossary`) and
the `## [YYYY-MM-DD] <op> | <title>` log-entry pattern.

### Start overview, Providers and Tooling

The start overview shows agent model, provider and token headroom without opening a
card. The inline SVG geography map plots known host/provider coordinates and binding
arcs. It reads a background cache; unknown locations stay unknown, failed refreshes
keep the previous point marked stale. Relay proxies and approximate endpoint ingress
are labeled evidence, not inference locations or live traffic. See
[geography sources and privacy](docs/dashboard-map-spike.md).

Open **Providers** for product cards, per-account key status, the routing matrix and
a detail drawer with test/discover/plan/apply/verify controls. Records have separate jobs:
`Target` selects the account/home and registry/vault paths; `Model` selects the provider,
deployment and `wireApi`; `Credential` stays in that account's vault; `Binding` selects
native or provider mode for a unique `(agent, target)` pair. Explicit bindings win over
legacy defaults. `migrateBindings` preserves them on repeated runs; registry `version: 1`
and strategy schema metadata remain stable.

Provider configuration uses the read-only, pure `adapter.render()` contract in
`src/provider-adapters.mjs`. `src/provider-apply.mjs` supplies `plan`, `apply`, `verify`:
preview changes, apply with confirmation, then verify credentials/endpoints. Apply
checks the drift hash and makes `0600` backups of existing files. Native/app-managed
configuration produces no writes. Unowned or non-self-applying targets remain pending;
run Apply as the owning account. An explicit force can override drift, never ownership.
The corresponding API routes are `/api/providers/plan`, `/api/providers/apply`,
`/api/providers/verify`.

Open **Tooling** for the shared `public/catalog.js` gallery: **RTK is on by default**;
jCodeMunch, TokenEconomizer and Skills start off. Select a project and agent to set
**on / off / inherit**. `POST /api/tools/override` accepts project, agent, tool and
`enabled` (`true`, `false`, or `null` for inherit). Agent overrides beat project defaults,
which beat catalog defaults; native app-managed agents are excluded. Desired state
does not itself install the tool; use the tooling setup action for installation.

### Declare lane eligibility

In each project's `docs/agents/fleet.json`, give every lane a `capabilities` array
(for example `["docs", "research"]`) or explicit `generalist: true` opt-in. All
required task capabilities must match; an undeclared non-generalist lane cannot
receive typed tasks. Do not infer capabilities from lane names or dispatch history.

`policy.coordinators` defaults to `['claude', 'hermes', 'jev']`. To assign Claude a
worker lane, remove `claude` from the project's list and declare its capabilities
or generalist opt-in. Keep `hermes` and `jev` in the list: neither can be a worker.

The 2026-11-21 scan of `/home/orca/projects` found undeclared lanes in
`sim-koreksi`, `sapa-bnn`, `smartlib-basic`, `altrovis-website`, `agent2mind-orca`,
`Agent_Socialmedia`, `agentcv`, `bedool`, `bestindo_app`, and `smartlib-mini`.
[HANDOFF](docs/HANDOFF.md) lists the affected agents; update those project fleet
files before assigning typed work. This documentation update does not migrate them.

### Keep assignments fresh and reviewable

P1b uses `verifiedAt`, a default 14-day freshness window and live model drift checks.
Run `node src/cli.mjs lane <project> --lane <name>` to inspect; add `--reverify` to
back up fleet.json and record a ready agent's observed model and timestamp. Check the
observed model first: reverification updates the lane model as well as its freshness.

When `Apply` changes a lane's pinned `model`, it clears verification evidence and
records `staleReason`. Repeating Apply does not re-verify. The pin is reconciled
against the live agent model and `verifiedAt`; a stale lane blocks high-impact
assignments while routine work can continue with an advisory, subject to other
gates. Inspect first, then run
`node src/cli.mjs lane <project> --lane <name> --reverify`.

Router pins: an agent entry in `data/agents.json` may declare `routerModels`
(copilot declares `fusion` and `auto`). A lane pinned to a router model is
re-verified by any later run of that agent after the flag change, whatever model
the router picked: the evidence line reads `via <pin> (used <model>)`, with
`used unknown` when the run recorded no model. The fleet audit reports such a
lane with an info finding instead of `pin-used-drift`.

P3b adds an independent `review:<taskId>` task for high-impact work. Acceptance needs
an accepting reviewer other than the implementer. Record the review with:

```bash
node src/cli.mjs workplan task-review <plan-id> --task <id> --agent <reviewer> --outcome accept
```

Use `--outcome reject` and `--finding` for blocking findings. Passing tests alone
cannot satisfy independent review. P3c's `modelgrepRanking` orders the eligible
shortlist by collection order (one-hour cache); missing evidence stays unavailable,
and external rankings cannot make an unready/unassigned lane eligible.

Advisory reviews (lanes with `advisory: true` and the `review` capability) are
recorded on every gate but never block, delay, or hold it. A failed advisory run
is recorded as `unavailable` on the gate and never comes to the Orchestrator, and
advisory reviews are never held for JEV `unsure` or `unavailable` — they proceed.
Only a JEV `objects` verdict or a dispatch failure stops one, recorded as
`unavailable` with the failure detail. Only gate-created local reviews count as
advisory, so an externally submitted package cannot mark itself advisory to skip
JEV or the Orchestrator.

P10a exposes the pluggable assessor in `src/assessor.mjs`; JEV remains primary.
P10b's `src/mai-decision.mjs` adds MAI Decision 1.1 through Azure Foundry.
Probability and confidence are separate nullable fields. `provider: 'both'` returns
JEV with a MAI shadow, which cannot authorize work or override JEV. Read
[the comparison and replay instructions](docs/assessor-comparison.md) before any
human decision to switch policy; the live smoke is availability evidence only.

## 2. Prerequisites (all already true on mlk-server)

| need | check |
|---|---|
| Node ≥ 20 | `node --version` → v22.x |
| agents installed | `node src/cli.mjs scan` — the ON/off column is the truth |
| the repo | `~/projects/agent2mind` |
| for pushes | `gh auth status` → mindtalk69 |

The server runs as **the account that owns the agents**. `bin/serve.sh` defaults to the current
account; `A2M_RUN_AS=orca` switches to Orca. The agent configs, binaries and key vault live in that
account's home, so run as `mlk` for mlk-owned agents and as `orca` for Orca's.

## 3. Start, stop, restart

```bash
cd ~/projects/agent2mind
./bin/serve.sh                     # current account; foreground; Ctrl-C to stop
A2M_RUN_AS=orca ./bin/serve.sh     # Orca's agents (asks for sudo)
PORT=8080 ./bin/serve.sh           # different port
```

If the systemd Orca service already owns `7317`, run a standalone instance on another port and,
if you want separate credentials/state, a separate `AGENT2MIND_STATE`:

```bash
PORT=7318 AGENT2MIND_STATE="$HOME/.config/agent2mind-standalone" ./bin/serve.sh
```

To keep it running after logout → §7.4 (systemd).

Ports 443 and 8443 are Caddy/ruang-koreksi. **7317** is ours.

## 4. The five things you will actually do

### 4.1 Change a model for an agent

1. **Fleet** → find the agent card → **model** dropdown (type to search; options show price and context).
   The same picker now has a **Provider** row: choose a registered provider and a model and it binds
   both (the key itself stays under **Providers & credentials**).
2. Press **Save** (or let the 400ms auto-save finish) and wait for **strategy saved**. This is the
   `data/strategy.json` write; a failed save now shows an error instead of a false success.
3. Press **Preview plan**. Every file change is listed with old → new line counts.
4. Press **Apply**. Files are written with a backup next to each existing target. A pop-up then shows
   the required shell command with a **Copy** button.
5. Restart nothing: `agent-dispatch` sources `~/.config/agent2mind/env.sh` on every run. The file only
   supplies defaults (`export X="${X-value}"`), so a project's own lane pin from `docs/agents/fleet.json`
   (passed by `bin/agent-project`) wins over the global model.
   Because the file is shell code, Save refuses a model or flags value with `$`, a backtick, `"`, `\`
   or `}`, and such a value never reaches `env.sh`, `~/.profile` or `~/.bashrc`.

A **red** card with a `!` and **setup required** means a hard setup block: binary not on PATH or no
dispatcher branch. An **amber** card with **needs setup** means the binary is there but the model or
flag still needs attention, or the dispatcher branch never reads that agent's `*_FLAGS` so a model
chosen here would not reach it. CodeBuddy takes `--model`; its ids come from `codebuddy --help` (default hy3 from its own settings).

**Where it lands:** Fleet edits are written to `data/strategy.json` first (the save toast waits for
the server confirmation). Apply then writes the global `~/.config/agent2mind/env.sh`; for every
**ticked** project it also merges `docs/agents/fleet.json` and updates the marker-delimited lane table
in `CLAUDE.md` / `AGENTS.md`. Raw `agent-dispatch` uses the environment, **not** `fleet.json`.
`bin/agent-project` is the explicit adapter: it reads the fleet, validates the lane, exports that
lane's flags, and calls the dispatcher. Use it for per-project agent/model changes; see
[`docs/PROJECT-RUNTIME.md`](docs/PROJECT-RUNTIME.md).

If an agent shows **not on PATH** but its binary exists in a known install directory, tick
**Sync With Orca** before Preview. The plan lists both the symlink it would create in `~/.local/bin`
(or the repo's `.agents/bin` fallback) and the `agent2mind` MCP registration it would add to the
service account's `~/.claude.json`. Apply preserves other MCP servers and backs up the existing config.
**missing** means the binary was not found and still needs manual installation; restart Claude/Orca
after the MCP registration.

If the card says **model drift**, your chosen model differs from what the machine currently reports.
If it says **flag unverified**, the agent's `--help` never advertised a model flag — probe it first (§4.4).

### 4.2 Orchestrator contract in every project

Applying to a ticked project also inserts the same Claude/JEV/Hermes orchestrator block into its
`CLAUDE.md` and `AGENTS.md` (marker-delimited; hand-written text is preserved). The block tells
Claude to use Opus for difficult work, Sonnet for moderate work, JEV for independent suitability and
probability checks, Hermes for assignment verification, dispatch and reliable delivery, and
`docs/agents/fleet.json` as the routing source of truth. It also carries the “Where the lasting rules
live” table and points to `docs/orchestration-policy.md`, the canonical policy for decision ownership,
assignment verification, completion, failure return, escalation and stopping conditions. A confirmed
failure returns to the Orchestrator: Hermes recommends and JEV advises, but neither retries or
reassigns on its own. The block also carries the plan-first workflow: the Orchestrator may inspect,
clarify, investigate, write the plan, define interfaces and acceptance criteria, and prepare briefs
without a direct-implementation exception; production code changes remain delegation-first. Hermes
validates the plan, JEV reviews required decisions, the Orchestrator authorizes one revision, and
Hermes dispatches only from it. Draft plans and obsolete revisions cannot dispatch. The delegation
gate still records direct implementation through a `strategy.policy.delegation` exception
(`src/delegation.mjs`); `recommend_model` returns `prepare`, `delegate`, `queue`, `blocked`, or
`orchestrator-exception`, and `node src/cli.mjs assign <project> --task <task.json>` evaluates and
records it. `node src/cli.mjs workplan <draft|submit|validate|authorize|gate|amend|cancel>` records
the plan lifecycle; `node src/cli.mjs policy <project>|--all [--yes]` places the policy and the
root-instruction pointer.

Implementation and review are separate assignments. The policy requires capability and local
eligibility checks before cost or leaderboard comparisons, and reserves a separate reviewer session
and task in the dependency graph when independent review is required. Review briefs carry exact
base/head revisions or immutable artifacts, the diff and surrounding context, actual test results and
known limitations. Blocking findings return through Hermes as bounded corrections, and materially
changed code requires new review rather than reusing approval for an older revision. See
`docs/orchestration-policy.md` for the risk-based review depths and evidence format.

The generated `fleet.json` also carries the project's concurrency: `policy.maxConcurrent` is the
effective limit — all assigned lanes that are ready and dispatchable, or the lower of that and an
optional numeric throttle — and `policy.maxConcurrentCeiling` echoes the throttle (`null` when there
is none). An empty lane list means zero lanes, not the whole enabled roster, so a project with no
assigned workers advertises `0`.

### 4.3 Apply the strategy to more projects

**Projects** → tick the projects. The **agents** column shows the saved `fleet.json` lanes (or strategy
config/history as a labeled fallback). Each ticked project gets `docs/agents/fleet.json` merged (your
hand-written caveats survive). Untick to stop writing to it.

To change a project's workers, use the toolbar above the table: choose an agent, optionally a model
override, then **Assign to checked** (or **Remove from checked**). This writes `strategy.json` once for
every checked project; click **Preview plan → Apply** to write `fleet.json` and the lane docs. The
assignment API refuses unregistered, unready, non-dispatchable, or unadvertised-model agents.

**Projects → Rescan checked docs** previews the document changes for every ticked project, then applies
them on confirmation. It refreshes the generated lane blocks in `CLAUDE.md`/`AGENTS.md`, merges
`fleet.json`, creates missing `CONTEXT.md`/log docs, and the LADDER once the project has history; text
outside the lane block stays, and replaced files are backed up mode 600. It does not create setup hooks
or brief templates — use `bootstrap` for that.

### 4.4 Add or remove an agent

- **Add**: Fleet → the form above the cards → `id`, `bin`, `lane`, model flag, OpenRouter capability.
  Press **Probe bin** first: it runs `<bin> --help` and `--version` and fills the flag for you.
- **Scan & register**: Fleet → **Scan & register** checks the curated known CLIs on PATH / `.agents/bin`,
  previews the installed ones missing from the roster, lets you select which to add, and registers only
  the selected ones. Registration researches each selection through Context7 first, then a web
  fallback; a found headless command is attached, otherwise the agent is registered as unverified.
  Known contracts (Goose, Cline) are probed through their real subcommand help. A new agent
  appears with a **scanned · new** badge and an amber **needs setup** state until it has a default model
  and verified flag. **Dispatch unsupported** means the roster disables dispatch or the scanner
  finds no built-in branch or live-verified generic run template for that CLI.
- **Verify**: press **Verify** on a card for read-only checks and copyable manual steps. Context7 is
  documentation only; it cannot prove the local binary, auth or model response.
- **Remove**: `×` on the card. History stays in the routing logs; only the roster entry goes away.

An agent whose binary isn't on PATH is shown as **not ready**.

#### Adding an agent without a dispatcher branch

Register the agent through `POST /api/agents` with a `headless.run` argv prefix starting with its
`bin`, such as `["demo", "run"]`. Kilocode already has the `kilocode run --auto` template.
Enable the agent and **Apply** to export `A2M_RUN_<ID>` in `env.sh`.

Generate the generic fallback once with `node tools/patch-dispatcher.mjs --agent generic --out ~/agent-dispatch.new`.
The operator can use the [README's install commands](README.md#adding-an-agent-without-a-dispatcher-branch)
to back up and replace the shared dispatcher.

Verify with a live test by sending `{"live":true}` to `POST /api/agents/<id>/verify`. Once the
generic fallback is installed and the live check records a pass, an agent that allows dispatch
becomes dispatchable.

### 4.5 Create a new project

Projects → **New project**: name, stack (node/python/flutter/go/other), git checkbox. It creates a
repo that is fleet-ready: `tasks/TEMPLATE.md` (with the `Files:` contract the gate enforces),
`tasks/ROUTING-LOG.md`, `docs/agents/fleet.json`, `.agent-setup.sh` for the stack, `AGENTS.md` +
`CLAUDE.md` with the lane table and the coordination-policy pointer, `docs/orchestration-policy.md`,
then optionally `git init` + first commit.

### 4.6 Export the strategy

Header → **Export strategy** → `STRATEGY.md`. It saves the current strategy first, then downloads the
human-readable fleet report. That is the artifact to hand a human (or paste into a repo) when they ask
"how do we run agents here?". It is not an importable config: the machine-readable state is
`data/strategy.json` (written by **Save**).

### 4.7 Prepare a project's tooling (RTK, jCodeMunch, TokenEconomizer)

**Tooling** tab → **Apply** (or tick projects), or from a shell:

```bash
node src/cli.mjs tooling agent2mind          # dry run: prints every command, writes nothing
node src/cli.mjs tooling agent2mind --yes --accept-third-party # RTK + jCodeMunch + TokenEconomizer
node src/cli.mjs tooling --all --yes --accept-third-party --no-mcp # project files only
```

Dry run is the default. Apply backs up `AGENTS.md` / `CLAUDE.md` (mode 600), runs `rtk init --codex`
and `jcodemunch-mcp init --claude-md project`, then registers TokenEconomizer with every agent CLI it
finds (`claude`, `codex`, `pi`, `opencode`, `hermes`). A missing tool is refused, never faked. The
result panel shows each command's real exit code and the RTK/jCodeMunch flags plus `TokenEconomizer`.
jCodeMunch and TokenEconomizer are user-level, so the `te` flag is the same for every project; only
the project files (`RTK.md`, `@RTK.md`, policies) are per project.

After the project pass, the same command prints an **MCP: jcodemunch** plan and, with `--yes`,
registers the server once for every MCP-capable agent CLI installed for that account (`claude`,
`codex`, `agy`, `pi`, `grok`, `opencode`, `hermes`, `muse`). Muse is written to
`~/.config/muse/settings.json` under `mcpServers`; a legacy `mcp_servers` key is folded in. The
dashboard's **Tooling → Apply** does the same for the service account (`orca`). Run the CLI as `mlk`
for the TUI and as `orca` for Orca; the registrations are per Unix account. `kimi`, `dsh` and
`freebuff` have no stdio MCP client and are skipped; `--no-mcp` opts out.

RTK, jCodeMunch, TokenEconomizer and uv are third-party tools. Applying is gated: the dashboard
shows a popup with each credit, source and licence, and the CLI requires `--accept-third-party`
after `--yes`. See `docs/THIRD-PARTY.md`; jCodeMunch is free for non-commercial use; commercial use needs a paid licence.

### 4.8 Register a provider and bind it to agents

**Fleet → Providers & credentials** is the no-shell path:

1. Choose a kind (Azure AI Foundry, Azure OpenAI, OpenAI, OpenRouter, Anthropic, custom
   OpenAI-compatible; plus the catalog kinds Qwen / Alibaba Model Studio, Z.ai (GLM), Kimi (Moonshot),
   DeepSeek, Tencent (CodeBuddy; the codebuddy CLI's provider), GitHub Copilot, JEV (TypeSafe) and Gemini (AI Studio), all API-key over OpenAI-compatible endpoints). **id and label are prefilled**; tabbing selects the template, and a duplicate id
   becomes `azure-foundry-1`. Register the provider account first; models are optional here.
   Qwen's base URL is workspace- and region-specific, while Tencent's base URL is optional (the CLI has a built-in one and its key is never probed: Tencent Token Plan terms),
   so Qwen's endpoint is required and its `{WorkspaceId}` template is rejected; the other six prefill
   their fixed base. Z.ai's GLM
   Coding Plan uses a different base (`/api/coding/paas/v4`) — override the endpoint, do not mix plans.
2. Add its models with **Test key & fetch models** in the form, or **Fetch models** on the card after
   registration. The key is validated read-only, then the resource's deployments/models are listed;
   select the ones to keep instead of typing deployment names. The secret goes to
   `~/.config/agent2mind/providers/<id>.key` (600), shown only as a mask and fingerprint.
3. Under **Agent bindings**, pick the default provider, an optional fallback, and a model from that
   provider's list. Save, then **Preview plan → Apply**.

For Azure Foundry, a **project endpoint** (`.../api/projects/<project>`) supports automatic deployment
discovery. A **resource v1 endpoint** (`.../openai/v1`) has no deployment list; `/openai/v1/models` may
list models, but custom deployment names such as `gpt-6-luna` must be typed. Both formats are accepted
and normalized for Goose and Codex; probes try `api-key` then Bearer.

Two fields are easy to confuse: **env variable name** is the name the agent reads
(`AZURE_FOUNDRY_API_KEY`, `AZURE_OPENAI_API_KEY`, …), while **API key (secret)** is the value itself.
Leave the env name at its default for Goose; a custom name is only for a Codex custom provider.

**API version** is optional and v1 is the guided default. Leave it blank for a Foundry project endpoint
(Goose defaults to `v1`) and for an Azure OpenAI v1 endpoint
(`https://<resource>.openai.azure.com/openai/v1`); the v1 API rejects `api-version`, and agent2mind
omits it for Codex, Goose and the probe. Only a legacy Azure OpenAI endpoint needs a dated version such
as `2025-04-01-preview`, which Codex passes as `query_params` and Goose receives as
`AZURE_OPENAI_API_VERSION`.

The form pop-up stays open while you edit. Clicking the backdrop or pressing Escape does not close it;
**Register provider** keeps it open and scrolls to Agent bindings; only **Close** or **Cancel** closes it. **Cancel** discards the form.

**Remove…** on a provider card requires typing the provider id. It removes the provider record, clears
its bindings and deletes that account's stored key; it is intentionally not a one-click action.

```bash
node src/cli.mjs provider list
node src/cli.mjs provider add --id azure-foundry --kind azure-foundry \
  --endpoint https://<resource>.services.ai.azure.com/api/projects/<project> \
  --api-version v1 --models gpt-5.6-sol
printf '%s' "$KEY" | node src/cli.mjs provider key set azure-foundry
node src/cli.mjs provider bind goose --provider azure-foundry --model gpt-5.6-sol
node src/cli.mjs provider bind codex --provider native --fallback azure-foundry --model gpt-5.6-sol
node src/cli.mjs plan
```

Goose gets `active_provider`/`providers` in `~/.config/goose/config.yaml`; Codex gets a
`~/.codex/<provider>.config.toml` profile while its base config stays primary. `env.sh`, `~/.profile`
and `~/.bashrc` reference the vault file, never the key, so Orca-launched agents inherit it too. `bin/agent-project --fallback` (or `--provider <id>`) selects the fallback
at dispatch time. Adapters are explicit: unsupported agent/provider pairs are refused, not guessed.
No sudo is needed for Orca's own configs; root-only steps stay copyable.

### 4.9 Restart the dashboard from the page

The header **Restart service** button shows `agent2mind.service` and can restart it without a shell. First
install the one-time trigger as a **sudo-capable host user** (for example **mlk**); the pop-up copies these commands, and the README has
the same block):

```bash
# as a sudo-capable host user (for example mlk), on mlk-server
sudo tee /etc/systemd/system/agent2mind-restart.service >/dev/null <<'EOF'
[Unit]
Description=Restart agent2mind after a dashboard request

[Service]
Type=oneshot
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

Then click **Restart service → Restart agent2mind**. The page waits for a new PID and reloads. The root helper
restarts `agent2mind.service` and then `hermes-gateway.service` for `mlk` (the leading `-` tolerates a
Hermes failure) so Hermes reloads its MCP tools. It cannot run arbitrary commands. If Hermes is not used,
omit the second `ExecStart`; change `A2M_HERMES_USER`/`A2M_HERMES_UNIT`/`A2M_HERMES_UID` before
regenerating the setup. Manual fallback as `mlk` with sudo: `sudo systemctl restart agent2mind`.

### 4.10 Architecture Character view & task categories

On the **Architecture** tab, each worker panel can switch between its standard card and a 2.5D
**Character view** holo-workstation:

- **One agent:** tick **Character view** in the bottom bar of that worker's panel.
- **All agents:** open **More map options** above the map and tick **Show all agents as characters**
  (tri-state: all on, all off, or mixed when you override individual agents). Your choice is saved in
  browser `localStorage` (`a2m-characters/v1`).
- **Declare task category in briefs:** add an explicit `Type:` line near the top of your task brief
  (see `tasks/TEMPLATE.md`), for example:
  ```markdown
  Type: core
  ```
  Supported `Type:` values map to character activities (`core`/`ui`/`api`/`perf`/`tail` →
  `implementation`, `research` → `research`, `tests`/`verification` → `testing`, `review` → `review`,
  `docs` → `documentation`, `migration`/`integration` → `integration`). Without a declared `Type:`
  (or Orca `taskType`), a working character uses its `neutral` working pose — categories are never
  guessed from titles or branch names.
- **Try the Character demo scenario:** switch the Architecture toolbar from **Live** to **Simulator**
  and choose **Character demo** in the scenario picker to preview all five archetypes, categories,
  workstation accessories (keyboard, desktop monitor, notebook), waiting/blocked reasons, completion
  and fault transitions without touching live state.

### 4.11 Configure role models (Settings → AI Models & Agent Roles)

The **Settings** tab hosts the five global roles — one provider + model each, separate from
per-project worker lanes:

| Role | Where its model is applied | Effort | Fallback (max 3, in order) |
|---|---|---|---|
| Orchestrator (Claude, lead) | `~/.claude/settings.json` → `"model"` | `effortLevel`: low / medium / high / xhigh | `fallbackModel` (Anthropic models only) |
| Assistant / Hermes | `~/.hermes/config.yaml` → `model.default` / `model.provider` | `agent.reasoning_effort` for DeepSeek `deepseek-flash` and v4+ (none/low/medium/high/max); none on OpenRouter (Hermes clamps per model) | top-level `fallback_providers: [{provider, model}]`; providers openrouter, deepseek, anthropic, gemini |
| JEV Decision | decision assessor (pinned `jev-latest`) | none (API has no effort) | fixed: MS Decision |
| MS Decision | Microsoft Decision assessor (default deployment `decision-1.1`) | none | other deployments of the same provider, tried on `http_error` / `api_error` |
| Reviewer | default reviewer model + reviewer policy | none yet | next reviewer models, implementer lane skipped |

Per role you set provider, primary + fallback models, reasoning effort, temperature, max tokens,
timeout and retries. Effort is a select offered only where the role's runtime supports it (otherwise
the card shows why), and fallbacks are picked from the provider catalog, not typed;
`GET /api/roles/capabilities?role=&provider=&model=` returns what a role supports. A role with no
effort set leaves the runtime's own value alone; an empty fallback list removes the runtime's list. The provider list in the tab carries each registered provider's `models`
exactly as `providers.json` holds them — the registry is the source of truth. **Test** runs a real
connection/model-availability check (latency, model listed). **Apply** validates server-side first
(known role, registered provider, model listed by the provider when it lists any; the orchestrator
must be Anthropic; effort must be one the role supports; each fallback must be registered and
well-formed — otherwise 400 `blocked` and nothing is written) and then writes
the role to its real config target with a backup and drift readback
`{ok, roleId, provider, model, before}`; for the runtime roles (JEV/MS Decision, Reviewer) apply
records the selection in `roles.json` and `before` is the previously recorded model. **Save**
persists to `data/roles.json`; **Restore previous** rolls back to the last backed-up version.

Reviewer policies (**Disabled / Advisory / Automatic / Mandatory**) gate task acceptance. High-impact
tasks require at least automatic review. Under `mandatory`, every implementation task needs an
accepted independent review. A clean reviewer verdict lets the orchestrator accept the task (operator
decision, 2026-11-29). Human approval is required for plans marked `humanApprovalRequired` and for
merging or pushing `main`.

The Reviewer role also picks the gate's first reviewer and any replacement: the
primary model first, then each fallback in order, matched on lane model — a lane
that declares a `provider` must equal the role entry's provider, while a lane
without a `provider` matches on model alone; advisory lanes and the implementer's
lane are skipped. The fleet audit report carries a `## Reviewers` section with the
routable review pool in fleet order, the reviewer role and its match, and the
review findings: `reviewer-role-unmatched` (warn) when the role matches no routable
review lane — reviewers then follow fleet lane order; `reviewer-shortfall`
(warn) when fewer than two routable review lanes exist; `credit-mark` (block,
lane not routable) when Hermes holds an open credit mark on the agent, with the
top-up and clear command in the detail.

Every model use is logged to `<state>/model-usage.jsonl` (readable at `/api/roles/usage`) with the
configured model, the actual model, and whether a fallback transition occurred.

**AI Strategies:** above the role cards, a strategy bar lists named strategies
(`balanced` ships from migration), their immutable revisions, and per-project
assignments. **Save snapshot** stores the current *saved* global roles (not
unsaved card edits) as a new validated revision; **Compare** diffs two stored
revisions; **Assign** binds one revision to a project (or clears back to
global). Only the latest revision of a strategy is assignable.

### 4.12 Per-project orchestrator owners

Each project has one orchestrator owner. Create a profile in **Settings** (agent claude, codex or
agy, plus provider, model, fallback, and effort — accepted for claude profiles only; codex and agy
profiles refuse it — checked on save), pick it on the project row, then
Apply. The owner dropdown shows "pending Apply" until Apply runs. A claude owner writes the project
`.claude/settings.json`; codex and agy owners pass their model as a launch flag. Start the owner
session with the printed command: `node src/cli.mjs orchestrator <project>`.

### 4.13 Per-project decision and reviewer profiles

Decision and reviewer profiles work the same way as orchestrator owners: create the profile in
**Settings**, pick it on the project row, then **Apply**.

1. **Settings → Profiles** hosts three profile sections — orchestrator, decision, reviewer — built
   on one shared pattern. A finding that stops the save is **Blocking**; a stored value the
   backend ignores is **Advisory** (an invalid reviewer profile is refused with 400 and stays out
   of the map, and the stored map keeps prior diagnostics readable through the section's
   `invalid` list).
2. A **decision profile** names a primary `provider` (`jev`, `mai-decision`, `h2o-lightning`,
   `laya-local`, `laya-service`) plus an ordered `fallback` list. The seeded `default` is
   `{provider: 'jev', fallback: ['mai-decision']}`. The `laya-local` provider reads
   `options.endpoint`, then `LAYA_ENDPOINT`, then `http://127.0.0.1:8765/v1/systemone`, with an
   optional bearer key from `options.keyFile`; `laya-service` reads `options.endpoint` or
   `https://api.typesafe.ai/v1/systemone` and requires its key from `options.keyFile` or
   `LAYA_KEY_FILE`.
3. A **reviewer profile** is either `{mode: 'lanes'}` (reviewers come from the project's eligible
   review lanes) or `{mode: 'dedicated', agent, model}` (one named reviewer; `fallback: 'lanes'`
   falls back to the lanes, `fallback: 'hold'` — the default — holds the review gate instead).
   A dedicated reviewer that implemented the task or matches no eligible review lane never
   reviews it. With nothing configured, decisions resolve to the implicit `default` and reviews
   to `lanes`.
4. On the project row, the **Roles** column carries three selects — **O**rchestrator,
   **D**ecision, **R**eviewer. Picking a value writes the strategy only (`{profile|null}` to
   `POST /api/projects/<name>/{orchestrator,decision,reviewer}`, answered with
   `applyRequired: true`); the row shows the pending state until **Apply**. Apply carries
   `policy.decision` and `policy.reviewer` into `fleet.json` like `policy.orchestrator`: a name
   sets it, `null` clears it, an absent key keeps the saved value.
5. The profile APIs follow one contract: `GET`/`POST /api/roles/decision-profiles` and
   `GET`/`POST /api/roles/reviewer-profiles`. Deleting `default` is 400; deleting the configured
   default or a profile a project selects is 409 with the `projects` list. Saving the first named
   profile seeds the built-in `default` so projects without a pick keep resolving.

### Project sweeps on a schedule

Hermes cron jobs can run a bounded sweep for any project. The planner does not hard-code `sapa-bnn`:

```bash
node src/cli.mjs sweeps --json
node src/cli.mjs sweeps sapa-bnn
node src/cli.mjs sweeps --script > /tmp/hermes-sweeps.sh
```

It prefers `<project>/docs/agents/SWEEP.md` and falls back to `/srv/orca/briefs/<project>/sweep.md`.
Run it as the Hermes gateway account so readability is real; run `--apply --yes` only after reviewing
the printed jobs. See `docs/SWEEP-SCHEDULE.md` and start from `docs/SWEEP-BRIEF-TEMPLATE.md`.

## 5. Reading the dashboard

| panel | what it means | act when |
|---|---|---|
| **agents ready** | resolvable on PATH (incl. nvm bins) | < total → install or fix PATH |
| **fleet health** | weighted score of the last 20 dispatches per agent | < 70 on a lane you depend on |
| **dispatches logged** | lines in every `ROUTING-LOG.md` | a lane with 0 is a hypothesis, not a lane |
| **gate accept** | share of branch-gate runs that passed | falling + `scope`/`tests` rising → briefs got vague |
| **tokens observed** | real usage from pi/grok/codex/opencode session logs | crosses your monthly comfort |
| **Why it breaks** | 8 classes over all history | `billing`/`auth`/`model` = fix config; `repair`/`scope` = fix the brief |
| **Spend observed** | tokens + OpenRouter credits + $ estimate | credits below your next wave |

The failure classes, and what each one is *telling you*:

| class | means | fix |
|---|---|---|
| `billing` | 402 / out of credits / can't afford requested max_tokens | top up, lower max_tokens, or pick a cheaper model |
| `auth` | 401, expired login, missing credential | re-login that CLI, re-run one tiny task |
| `model` | model removed, capacity, renamed | pick another id — this is the most common silent break |
| `timeout` | hit the 30/45/60 min wall | split the task, or raise `--timeout` |
| `process` | exited non-zero, state failed | read the worker log before resending |
| `scope` | touched files the brief didn't name | tighten `Files:` and acceptance criteria |
| `repair` | you fixed it by hand afterwards | the brief was underspecified — this is the real cost |
| `slow` | finished but took 30+ min | budget it, or move it to a faster lane |

Above the agent cards, the **coordinators** strip shows Claude, Hermes and JEV, plus the Reviewer, with the path the
dashboard's own account resolves (or `not on PATH`; JEV is a service and has no CLI). They are
observed in this strip. Worker eligibility follows `policy.coordinators`: Claude may
receive a project lane when removed from that list; Hermes and JEV are never workers. A `hermes   not on
PATH` there means the account running the dashboard cannot see that install, not that the roster lost
Hermes; run `node src/cli.mjs scan` as the account that owns it to compare.

The **Dashboard** tab opens with the **Needs operator** panel: three counts — **Decisions**
(tasks awaiting an orchestrator or human decision), **In review**, **Failed** — and each count
opens the Architecture review gate (all three share one handler; there is no per-count scope). An empty queue reads "Nothing needs you right now"; without
live state the panel says the counts are unknown instead of showing zeros. The Dashboard tab
itself carries a badge with the decisions count.

The **Projects** table has a **Roles** column with one select each for **O**rchestrator,
**D**ecision and **R**eviewer. A select that differs from the saved fleet turns amber with a
"pending Apply" tip; an `i` marker beside it names the saved value, and the project name gains a
dot with a "Roles pending Apply" row tip. The dispatch count sits in a merged runs cell with the
relative last-dispatch time ("2h ago") beside it.

The shell keeps the header slim: theme (Dark / Light / System), palette preset, **Export
strategy** and **Restart service** live under **More actions** (`···`). The section bar is a
tablist — `←`/`→` move with wrap, `Home`/`End` jump to the ends, and moving focus opens the tab.
`Escape` closes the notices popover or the header menu and returns focus to the button that
opened it.

### 5.1 Architecture command center

Open **Architecture** (`#architecture`) for the mission-control view. The design system and motion
rules are in [`docs/ARCHITECTURE-COMMAND-CENTER.md`](docs/ARCHITECTURE-COMMAND-CENTER.md). The footer
legend pairs every color with a label: cyan is selection, violet is Hermes, teal is JEV, each worker
panel carries its own accent, and mint/amber/coral report completion, waiting and error.

- **Project rail** — one map per project plus **Fleet overview**. Selecting a map is inspection-only;
  it does **not** tick the project in Projects. Tick projects in **Projects** when you want
  **Generator**, **Apply** or **Deploy** to write. **Generate layout** works without ticking because it
  is metadata-only; **Generator** and **Deploy to Orca** require the tick.
- **Orchestrator container** — the shared violet parent of **Hermes** and **JEV**, not another
  agent or model. It carries the shared objective, execution status and combined activity summary.
  Select the container for the overall run, Hermes for assignments/order/returns, or JEV for the
  on-demand collaboration boundary.
- **Hermes (Agent Coordinator)** — the visible dispatch point. It shows managed task lanes, assigned
  agents and models, plan/map order, returns, and the real Generate/Generator/Apply/Deploy controls;
  deployment remains operator-triggered. The small **plan model** selector only chooses the Opus/Fable
  planner — it never replaces Hermes or JEV.
- **JEV (Orchestration Partner)** — an independent routing check invoked on demand. Standing by is
  the honest default: the dashboard has no live JEV exchange to show, and JEV never has an agent
  dispatch edge.
- **Agent panels** — real configured agents or the project's saved lanes. Each panel shows the
  provider mark, role, model, current task, state, real metrics and the latest recorded result.
  `running` means the provider reports active capacity or a real deploy request is in flight;
  unknown progress is shown as indeterminate, never as a made-up percentage.
- **Inspector** — select the container, Hermes, JEV, Reviewer, an agent, a task chip, an edge or the review
  gate. The selected agent gets a cyan outline and Hermes gets a path outline while execution state
  stays mint/amber/coral; unrelated branches dim. On a phone the inspector opens as a bottom sheet
  when selected. On desktop the constrained inspector scrolls with a themed rail; long Hermes/JEV or
  agent details are never clipped.
- **Tracing a failure** — the `N failed` count in the Orchestrator's execution line is a button. It
  lists every failed task in the current source/scope with agent, task, reason, exit code and time;
  selecting a row opens that agent's execution detail. The agent inspector's **Recorded on this
  project** block then shows dispatches, failed vs returned results, failure classes and the last
  recorded date from the project routing log. Fewer than three records is labelled *untested* — one
  live failure is not a performance verdict. Recording the full history needs the server to be
  restarted after an `src/activity.mjs` change; the UI falls back to the recent rows and says so.
- **Activity timeline** — expand it for this session's plan/apply/deploy actions and the recorded
  project dispatches or gate days. It polls `/api/projects/{name}/activity` every 12 s while the
  architecture tab is visible.
- **Map controls** — drag to pan, scroll or `+`/`-` to zoom, `0` to fit, `1` to reset, `F` or
  **Expand** for full screen (Esc or **Exit** leaves it), arrow keys to pan, and Tab/Enter to select
  a panel or connection. **Motion** turns packets and orbits off and
  leaves static directional highlights with the same state labels; `prefers-reduced-motion` is
  honored on first load anyway. Every handoff animates sender → packet → recipient with a compact
  label (Objective, Routing check, Decision, Assigning task, Result); packets use the sender's accent
  and land with a recipient-colored acknowledgment. Each working panel runs its own coordinated
  treatment (icon orbit + perimeter sweep + badge pulse) with phase offsets, and selection stays a
  separate crisp outline.
- **Theme** — the three-icon header control offers **Dark**, **Light** and **System**. Dark is the default;
  the choice is saved in the browser. System follows the OS and changes live. Switching themes keeps
  the map position, selected panel, task progress and orchestrator stage intact. Light mode uses
  deeper cyan/violet/green/amber/coral accents with pale status badges for contrast; the semantic
  tokens and AA checks are in `test/theme.test.mjs`.

**Apply** still writes the strategy and `docs/agents/fleet.json` with 600 backups and runs the routing
gate. **Deploy to Orca** still asks for confirmation, starts only the supported Orca workers, and
offers **Retry deploy** when one fails. A dispatched agent's return pulse is driven by the real deploy
response, not a timer.

**Watching real runs.** Leave the header on **Live** and pick a source:

- **agent-dispatch** — every `agent-dispatch run` worktree. Agent panels get a status strip
  (Assigned / Working / Completed / Failed), the latest output line, and a *dependency setup* marker
  while `.agent-setup.sh` or `npm ci` runs. Select an agent for its exit code, commits and streamed log.
- **Orca runs** — the newest Orca orchestration Run (pick another in the run selector). Shows the Run
  objective in the Orchestrator, each task's status, workers waiting on a human prompt or a decision
  gate (amber, with the reason), and worker output.

Both need the server to run as **orca** (`./bin/serve.sh` or the systemd unit does this): the worktrees
and the Orca runtime belong to that user. As anyone else the badge says **limited** / **Orca
unavailable**. To stop or retry a real worker use its coordinator (`agent-dispatch` timeout,
`orca-ide orchestration worker-stop`); the dashboard never does.

**Reading the map.** The toolbar above the canvas holds the searchable project selector (Fleet
overview plus every project), the status pill, the Live/Simulator switch and the single **Refresh
state** control. **Project details** drops down the repository metadata and condition chips;
**Browse** opens the project-card browser. The Orchestrator container is a compact three-row
summary: title with stage and status, the two-line objective with running/waiting/failed counts,
and one-line Hermes/JEV summaries around the collaboration link. Each summary has **Expand** for
a bounded inline peek (assignments, latest exchange, blockers) and **Details** for the full
inspector; **Collapse all** returns everything to compact. Selecting a panel only highlights it
and its connections — it never opens the drawer or moves the viewport. The **Details** drawer
docks as a real column on desktop (a bottom sheet on narrow screens); press **Focus** (or `C`)
to center the selection explicitly.

**Fitting the map to your screen.** The map toolbar groups are **View** (zoom, Read, Fit all,
Focus, Reset), **Layout**, **Display** (Active only, All routes, Details) and **Presentation**
(Expand, Motion):

- *View* — **Readable view** (`R`, the default) shows the compact coordination area at reading
  scale and lets you pan or scroll to more workers; **Fit all** (`0`) is the optional whole-graph
  overview, computed from the visible canvas beside the docked drawer; **Reset** (`1`) restores
  the readable default. Each project remembers its own viewport, selection and expansion.
- *Arrangement* (Layout menu, remembered per browser) — **Auto** (default) picks the widest agent
  columns that fit your screen at full size; **Grid** is the classic three columns; **Wide** puts
  agents in one long row; **Column** is tall and narrow.
- *Detail* (Layout menu) — **Compact** (default) keeps the coordination summaries collapsed;
  **Full** expands the inline summaries on the map. Either way the full lists, model and planning
  configuration, and the Generator/Apply/Deploy controls live in the details drawer, organized as
  a summary with activity and blockers first and diagnostics behind collapsible sections.
- *Line style* (Layout menu) and *Display* — **Clear** makes assignment and return lines bolder and
  higher contrast; **All routes** hides the quiet connections. In every mode lines keep their
  on-screen thickness when the map is zoomed out, and hovering a panel lights its own assignment
  and return lines. Below reading zoom the panels drop only their quietest rows; state, task,
  active counts and blocker reasons always stay visible.

Changing a layout glides the panels to their new places and redraws the lines (instant with
reduced motion). It never changes the selection, the run state or what is dispatched. A map you
have panned or zoomed by hand keeps its arrangement until you press **Read** or pick a layout.

**Demonstrating without models.** Click **Simulator** (or open `#architecture/simulator`; `#simulator`
also works, while `#architecture` opens Live). A persistent amber bar says *Simulator — no models are
running*; choose *Parallel feature run* or *Failure, retry and cancellation*, then Play, Pause,
Restart or change speed. Both scenarios open with Orchestrator dispatch to Hermes and JEV,
show bidirectional Hermes–JEV checks, concurrent workers beside one idle panel, waiting with a reason,
handoff, result delivery and completion; the recovery run adds failure with retry and cancellation.
In the inspector you can Cancel or Retry a simulated task. **Back to Live** returns to real state;
simulated tasks never appear there.

## 6. OpenRouter

| agent | can use OpenRouter? |
|---|---|
| `pi` | **yes, native** — OpenRouter, and Azure Foundry through Pi's native `azure` provider (`models.json`) |
| `opencode` | **yes** — OpenRouter via env; Azure Foundry via a custom `opencode.json` provider |
| `codex` | needs a `model_providers` block (not offered) |
| `agy`, `grok`, `muse`, `dsh` | no — vendor auth only |

The dashboard reads the key from where it already lives (never copies it), shows live credits from
`/api/v1/key`, and caches the OpenRouter catalog (455 models at the time of writing) with real prices
for 6 h. **Refresh catalog + credits** re-fetches both.

### 6.1 Keeping the key (it already works — this is how to own it)

The **model list needs no key at all**: OpenRouter's catalog endpoint is public, so the picker and prices
work today. A key is needed for **credits** and for **actual model calls**.

agent2mind looks for the key in this order:

1. `OPENROUTER_API_KEY` in the environment
2. `~/.config/agent2mind/openrouter.key` — the file agent2mind owns (mode 600)
3. `~/.pi/agent/auth.json` — where pi keeps its OpenRouter key today
4. `~/.local/share/opencode/auth.json`

Right now it is using **#3**: that works, but it is pi's private file, so reinstalling pi loses it. To own it:

```bash
node src/cli.mjs key set        # reads the key from stdin, writes ~/.config/agent2mind/openrouter.key (600)
node src/cli.mjs key show       # masked key + source + credits
node src/cli.mjs key rm         # removes only the agent2mind copy
```

Or paste it in the dashboard: **Spend observed → OpenRouter → "use a different key" → Save key**.

For **Artificial Analysis**, use **Spend observed → Artificial Analysis → Test & save** (or
`node src/cli.mjs key aa set` from stdin). The key is tested against the AA MCP endpoint before it is
saved, stored in `~/.config/agent2mind/aa.key` (600), and synced into that account's
`~/.hermes/.env` as `AA_API_KEY`. The form runs as the service account (`orca`); run the CLI as `mlk`
for the TUI profile. It warns if `~/.hermes/config.yaml` has no `artificial-analysis` entry. Restart
Hermes to load the key.

After saving:

- `env.sh` exports `OPENROUTER_API_KEY="$(cat ~/.config/agent2mind/openrouter.key || jq -r .openrouter.key ~/.pi/agent/auth.json)"`
  — the secret is **referenced**, never duplicated, and opencode finally gets a key in its environment.
- The file is `600`, outside git, and `.gitignore` lists `openrouter.key` in case it is ever dropped in the repo.

Safety:

- Create the key at <https://openrouter.ai/keys> with a **spend limit** (yours is $50, $30.02 left).
- Rotate by saving a new key — nothing else changes, because everything reads the same file.
- Never put the key in a task brief or a project `.env`: agents inherit it from the environment.

**The 402 trap:** OpenRouter requires your key to afford the *requested `max_tokens`*, so a 230k-token
request fails even with credit left. Fix = lower max_tokens or a cheaper model, not a new key.

## 7. Reaching it from your desktop

### 7.1 Tailscale Serve (best: HTTPS, still loopback-only)
```bash
cd ~/projects/agent2mind && ./bin/serve.sh &
sudo tailscale serve --bg --https=8444 http://127.0.0.1:7317
# open https://mlk-server.tailabef2d.ts.net:8444/
sudo tailscale serve reset          # undo
```

This shape needs the loopback `./bin/serve.sh` process. The systemd unit in §7.4 binds the tailnet IP;
for it, use `http://100.91.241.104:7317` as the Serve target.

### 7.2 SSH tunnel (nothing listens at all)
```bash
./bin/serve.sh                                   # server
ssh -N -L 7317:127.0.0.1:7317 mlk@mlk-server     # desktop
# open http://localhost:7317
```
`./bin/tunnel.sh` prints this with your tailnet name.

### 7.3 Direct tailnet bind + token
```bash
A2M_TOKEN=$(openssl rand -hex 24) HOST=100.91.241.104 ./bin/serve.sh
# open http://100.91.241.104:7317/?token=<it>
```
Any non-loopback bind **without** `A2M_TOKEN` refuses to start (exit 2). This dashboard rewrites agent
configs, so it fails closed.

### 7.4 As a service
```bash
sudo install -m 644 deploy/agent2mind.service /etc/systemd/system/agent2mind.service
sudo sh -c 'umask 077; printf "A2M_TOKEN=%s\n" "$(openssl rand -hex 24)" > /etc/agent2mind.env'
sudo systemctl daemon-reload && sudo systemctl enable --now agent2mind
sudo journalctl -u agent2mind -f
```
The unit binds `HOST=100.91.241.104`; pair Serve with that address, not loopback.
Full detail: `docs/REMOTE.md`.

### 7.5 From a home Mac (current setup)
The service is already live, so the Mac runs nothing: open `https://mlk-server.tailabef2d.ts.net:8444/`
and paste the token from `sudo sed -n 's/^A2M_TOKEN=//p' /etc/agent2mind.env`. Manage it with
`sudo systemctl restart agent2mind` on the server; details and the tunnel fallback are in
`docs/REMOTE.md` §5.

## 8. CLI (no browser needed)

```bash
node src/cli.mjs scan                  # one line per agent: ready, model, health, dispatches
node src/cli.mjs plan                  # what Apply would change
node src/cli.mjs apply --yes           # write it (backups first)
node src/cli.mjs apply --yes --claude-md   # also update the lane table in ~/.claude/CLAUDE.md
node src/cli.mjs export > docs/STRATEGY.md   # run as the service user for accurate machine/project fields
node src/cli.mjs ladder sim-koreksi          # ordered fallback rungs per task type, with citations
node src/cli.mjs ladder sim-koreksi --write  # → <project>/docs/agents/LADDER.md (needs local history)
node src/cli.mjs context sim-koreksi         # scan one project's docs, then lint them
node src/cli.mjs assign sim-koreksi --task tasks/T-1.json  # delegation/preparation gate (records the decision)
node src/cli.mjs workplan list               # plan revisions, states, blocking findings
node src/cli.mjs workplan draft --file tasks/plan.json  # save a draft; never dispatches
node src/cli.mjs bootstrap sim-koreksi       # fill missing schema/glossary/setup files (--yes writes)
node src/cli.mjs policy sim-koreksi          # only the orchestration policy + root pointer (--yes writes)
node src/cli.mjs policy --all --yes          # place it in every fleet project
node src/cli.mjs policy --all --yes --refresh  # refresh managed policy bodies; keep project-specific sections
node src/cli.mjs new my-app --stack=python --lanes=codex,pi
node src/cli.mjs stacks                # available stacks
```

Environment overrides: `PORT`, `HOST`, `A2M_TOKEN`, `AGENT2MIND_AGENT_HOME`,
`AGENT2MIND_STATE`, `AGENT2MIND_PROJECT_ROOTS`, `AGENT2MIND_DISPATCH`, `JEV_LOG`.

## 9. What it writes, and how to undo

| file | content | backup |
|---|---|---|
| `~/.config/agent2mind/env.sh` | `export <AGENT>_FLAGS="…"` — source it in the coordinator shell; operator-set exports (e.g. `AZURE_OPENAI_API_KEY`) are kept under a **Preserved** header | `.agent2mind.bak.<ts>` when it already exists |
| `~/.pi/agent/settings.json` | `defaultModel` (+ `defaultProvider` when OpenRouter) | `.agent2mind.bak.<ts>` |
| `~/.codex/config.toml` | `model = "…"` only, and only with a custom `model_provider` (Azure/gateway); `CODEX_FLAGS` then drops `--model` | `.agent2mind.bak.<ts>` |
| `~/.config/goose/config.yaml` | the active provider's `model:` (+ any `*_MODEL`/`*_DEPLOYMENT_NAME` naming the old model) when goose uses a custom provider; fallback providers untouched; `GOOSE_FLAGS` drops `--model` | `.agent2mind.bak.<ts>` |
| `~/.profile`, `~/.bashrc` | muse's `export MUSE_FLAGS=…` line, replaced in place | `.agent2mind.bak.<ts>` |
| `<project>/docs/agents/fleet.json` | lane map, merged into existing | `.agent2mind.bak.<ts>` |
| `<project>/docs/orchestration-policy.md` | plan-first coordination policy: preparation, decision ownership, assignment verification, failure return, escalation; managed body refreshed, project-specific section preserved; hand-written policy left alone | `.agent2mind.bak.<ts>` on refresh |
| `~/.claude/CLAUDE.md` | lane table between `agent2mind:lanes` markers (opt-in) | `.agent2mind.bak.<ts>` |
| `data/agents.json`, `data/strategy.json` | the roster and the strategy (versioned) | git |

**Undo one file:** `cp <file>.agent2mind.bak.<ts> <file>`.
**Undo everything:** `git revert` the strategy change, then `node src/cli.mjs apply --yes`. Or delete
`~/.config/agent2mind/env.sh` — the dispatcher falls back to its own defaults.
Edits are saved to `data/strategy.json` as you make them (debounced); **Apply** is the only step that
writes the agent configuration files. Preview reads the saved strategy and builds a plan; it does not
write a target file.

## 10. Troubleshooting

| symptom | cause | fix |
|---|---|---|
| `refusing to bind 0.0.0.0 without A2M_TOKEN` | safety, by design | set `A2M_TOKEN`, or keep loopback |
| every agent says "not on PATH" | running as the wrong account | run as the account that owns the agents; `A2M_RUN_AS=orca ./bin/serve.sh` for Orca |
| `Provider not registered` | the shared registry is empty | register the provider again; removing it deletes the record |
| key missing only in the dashboard | key saved in another account's vault | save the key in the account that runs the server (or run the server as that account) |
| `EADDRINUSE :7317` | an older instance | `ss -lptn 'sport = :7317'` then `kill <pid>` |
| dashboard loads, Apply fails | server can't write orca's files | run as orca; check `~/.config` ownership |
| model changed but dispatches unchanged | a stale `*_FLAGS` exported in the coordinator shell now wins over the `env.sh` defaults (T31), or the project's `docs/agents/fleet.json` lane pins another model | `unset` the stale variable (or open a fresh shell) and dispatch through `bin/agent-project`, which passes the project pin; `agent-dispatch` sources `env.sh` itself |
| `opencode` dies: "Go requires a credential" | default provider, no flags | pick an `openrouter/...` model in the card, or pin the default (`sim-koreksi/docs/agents/agent-dispatch.patch`) |
| `pi` 402 with credit left | requested max_tokens > balance | lower max_tokens / cheaper model |
| gate escalates on a docs-only diff | old gate asked `access` of every diff | install the patched gate (`docs/agents/gate-push`) |
| card shows **catalog 30d old** | model list is stale | *Refresh catalog + credits* |
| `chmod: Operation not permitted` on repo files | repo is owned by `mlk`, you're `orca` | expected; run chmod as mlk |

## 11. File map

```
agent2mind/
  bin/serve.sh          run the server as the current account (or A2M_RUN_AS=orca)
  bin/tunnel.sh         print the ssh tunnel line
  deploy/agent2mind.service
  src/server.mjs        HTTP + auth + routes
  src/agents.mjs        roster (reads data/agents.json)
  src/scan.mjs          machine + projects + probe
  src/health.mjs        routing-log parsing, failure taxonomy, spend, gate stats
  src/strategy.mjs      strategy, plan, apply, export
  src/scaffold.mjs      new-project bootstrapper
  src/context.mjs       project scan + CLAUDE/AGENTS/CONTEXT generators + lint
  src/ladder.mjs        routing-log evidence → ordered rungs + LADDER.md
  src/tooling.mjs       RTK + jCodeMunch project files, status and apply
  src/tokeneconomizer.mjs  TokenEconomizer detection, agent install plan and apply
  src/stack.mjs         shared stack detector
  src/docs.mjs          shared document-presence map
  src/backup.mjs        shared 600-mode backup helper
  src/exec-file.mjs     spawn-based execFile replacement that keeps output after a blocked event loop and bounds the wait
  src/role-config.mjs   global role model config (Settings page schema + persistence/rollback)
  src/role-apply.mjs    role model → config target routing (orchestrator/hermes)
  src/role-validate.mjs role validation + connection/model-availability test
  src/role-runtime.mjs  model-usage + fallback-transition logging
  docs/LLM-WIKI.md      LLM-wiki pattern, key map and log-entry pattern
  src/openrouter.mjs    catalog + credits + prices
  src/cli.mjs           headless commands
  public/               dashboard (GSAP + Anime.js, CDN, CSS fallback)
  data/agents.json      roster  (versioned)
  data/strategy.json    strategy (versioned)
  data/openrouter-*.json  caches (gitignored)
  docs/STRATEGY.md      generated strategy
  docs/REMOTE.md        remote access detail
  docs/CONTEXTS.md      Claude Code TUI vs Orca: roots, MCP config, JEV key, checks
  docs/TOKEN-STRATEGY.md  token layers, agent coverage, dispatch budget plan
  docs/TOOLING-INSTALL.md clean-machine install: RTK, jCodeMunch, TokenEconomizer
  docs/THIRD-PARTY.md   credits, sources and licences for those tools
  bin/install-tooling.sh  dry-run-by-default installer for the current account
```

## 12. Limits (on purpose)

- **Money is never invented.** Tokens are real; dollars only appear when a selected model has a listed price.
- **`claude` is excluded** from model management by policy, though it stays the only dispatcher.
- **Dispatch stays with the coordinator.** The assessment supervisor dispatches Orchestrator-authorized
  packages through Hermes and retries per the recovery policy; ad-hoc runs stay with `agent-dispatch` +
  the coordinator. The explicit **Deploy** action can start Orca onboarding workers.
- **Health is retrospective.** A lane with no history shows no score, and that is correct.
- **`/usr/local/bin/agent-dispatch` is not writable** by this account: its defaults are proposed as
  sudo commands, never written. `env.sh` overrides them once the coordinator sources it.
