# Hermes capability routing and MCP

Hermes verifies **which agent + model** takes a task from the current capability matrix, then asks JEV
to assess the match. It does not route from a remembered model list. The matrix is rebuilt from live
scan/strategy/health/catalog state whenever the dashboard state refreshes and by the server's
60-second capability timer.

## Assessment pipeline (2026-11-11)

The Orchestrator hands Hermes one authorized task package (`assessment_submit`, `node src/cli.mjs
hermes submit --task <task.json>`, or an `objective.submitted` coordination record whose
`data.taskPackage` holds the package). Hermes then runs, without further prompting:

| stage | what happens | event |
|---|---|---|
| acknowledge | job persisted in `$AGENT2MIND_STATE/assessments.jsonl` (600), revision = hash of the package | `hermes.acknowledged` |
| local eligibility | `<projectRoot>/docs/agents/fleet.json` (assignmentSource `local`) ∩ snapshot readiness/dispatchability/available model ∩ routing policy ∩ permissions; `recommend_model` only ranks; project maxConcurrent and `Files:` overlap queue the task | `assessment.local.checked` |
| external evidence | AA free model list (help first, quota-aware) + modelgrep for up to 3 shortlisted lanes, exact identity only, TTL cache | `evidence.requested` → `evidence.received` / `evidence.unavailable` |
| interpretation | deliverable, acceptance, capabilities/tools, constraints/dependencies, proposed agent/model/mode, evidence, uncertainties | (stored on the job) |
| JEV | fresh `jev_check_decision`, or a valid JEV-reviewed routine policy (`assessment-policies.json`, 24 h, keyed by project/task type/agent/model/fleet hash/availability hash); never for `impact: high` | `jev.check.*`, `assignment.verified` |
| plan gate | a plan-backed package must carry `planId`, `planRevision` and (usually) `planTaskId`; `src/plan.mjs` refuses drafts, cancelled plans, stale revisions, unresolved blocking findings, missing required assessments, dependency waits, workspace conflicts and duplicate dispatch | `plan.task.dispatched` / `assessment.blocked` |
| dispatch | only when `authorization.dispatch` is true, the plan gate passed (when a plan is used), and nothing is queued: `bin/agent-project … --bg`; "assigned" only after the dispatcher returns 0 | `assignment.authorized`, `dispatch.requested`, `dispatch.acknowledged` / `dispatch.failed` |
| report | one line to the Orchestrator: selected agent/model, why, evidence freshness, JEV outcome, dispatch status | `supervision.report` (+ inbox) |

On submit, Hermes checks whether tracked tests directly import a source file listed in `Files:` and
flags any that the package and brief both omit. This advisory leaves eligibility and the task revision
unchanged. Use `hermes submit --no-run --task <task.json>` to see it before running the assessment.

### Plan-first dispatch gate (2026-11-14)

The Orchestrator now prepares a versioned plan and hands it to Hermes for executability validation.
Hermes checks brief completeness, dependency cycles, file conflicts, project lanes, supported
agents/models/flags, capacity, permissions, verification feasibility and prior failure evidence, and
classifies findings as blocking or advisory. JEV reviews decisions the canonical policy requires; the
assessment pipeline records the evidence on the plan task. The Orchestrator resolves blocking findings
and authorizes one revision.

A plan-backed task package adds `planId`, `planRevision` and `planTaskId`. Before dispatch,
`src/assessment.mjs` calls `dispatchGate()` from `src/plan.mjs`. It refuses a draft, cancelled,
needs-revision or obsolete revision; it also refuses missing acceptance criteria, unresolved blocking
findings, a required JEV assessment that was not obtained, unmet dependencies, an overlapping active
workspace, and a duplicate authorization. A repeated authorization returns the existing attempt, not a
second worker. `node src/cli.mjs workplan …` records the lifecycle transitions; the Hermes prompt in
`docs/hermes-supervisor-instructions.txt` carries the runtime rules. The backend evidence is
authoritative: a dashboard label or prompt line alone is not proof.

### Capability-based assignment and independent review (2026-11-14)

The Orchestrator classifies required capabilities, ambiguity, incorrect-result impact, verification and
review depth. Hermes filters assigned, enabled lanes and supported configurations before comparing
outcomes, external evidence, latency and cost. Artificial Analysis remains the preferred external
source; records include source, fetch time, benchmark version and exact model/configuration, and
modelgrep repetition is not independent confirmation.

Required review is a separate session and task in the dependency graph, with reviewer capability
scaled to risk. The brief carries exact base/head revisions or immutable artifacts, the diff and
context, actual test results and limitations. Findings return as bounded corrections; materially
changed code needs re-review. Reviewer selection, rationale, outcome, confirmed defects, false
positives and rework are recorded without treating JEV routing acceptance as code review.

The assessment pipeline creates independent review jobs for the review gate. A fleet lane with
`"advisory": true` and the `review` capability can review alongside the required reviewers. The gate
records advisory verdicts and any verdict errors that are available at decision time. Advisory
reviews never count toward the required reviewer total, block or delay a decision, or get replaced.
Advisory reviews proceed when JEV is unsure or unavailable. Only a JEV `objects` verdict stops an
advisory review; a non-JEV decision fallback (for example MS Decision) has no `objects` class, so
the advisory review proceeds under it. The gate records JEV objections,
dispatch failures, and failed advisory runs as unavailable without requesting an Orchestrator decision.
When the gate decides first, Hermes cancels queued or held advisory jobs and lets running jobs finish.

Holds: JEV escalate / `no_api_key` / error → `awaiting-orchestrator`; no eligible lane → `blocked`;
missing package fields → `needs-clarification` with the missing list; restart between dispatch request
and acknowledgment → `dispatch-unknown` (never re-dispatched). A confirmed worker failure
(`assessment_failure`, `stopped: true`) stores the evidence, ranks recovery with `planRecovery`, asks
JEV, and waits; only `assessment_decide` (Orchestrator/human) starts a recovery assessment.

**Triggers.** The service runs `startAssessmentSupervisor` every 30 s (`A2M_ASSESSMENTS=off` disables
it). A tick only reads files and compares hashes: new task packages in the coordination log, a
qualified job whose fleet.json hash or availability hash changed, an expired assessment (6 h), freed
capacity, a queued job, or an expired lease (restart). Models, JEV and external APIs are reached only
by a job that needs that stage; overlapping ticks are skipped, and the lease (5 min) prevents two
runners from assessing the same revision.

**External evidence rules.** AA is called through its MCP (`https://mcp.artificialanalysis.ai/mcp`,
`x-api-key`), never by scraping account pages. The key's tier is read from each response's usage
line (`mcp_calls=N/100 remaining` on the free tier); paging stops while ≤10 calls remain. Only
`aa_language_models_free` is used: Pro/Commercial tools return 403 below their plan **and still use
quota**. A 200-row page must stay under the 75 000-character MCP limit, so the field projection is
fixed (measured: 15 fields ≈ 96 k → truncated); a truncated page fails as `truncated`. AA lists each
reasoning configuration as its own entry (`gpt-6-1-sol-xhigh/high/medium/low`), so a lane that does not
declare its effort is recorded as `config-unverified`, a different configuration as `unmatched`
(near names listed as candidates). modelgrep matches the exact id (provider prefix aside) and is
marked as derived from AA/OpenRouter — agreement is not independent confirmation. Failures back off
exponentially (10 min → 6 h); nothing is substituted for a failed lookup.

### Runtime audit — four separate facts

`node src/cli.mjs hermes runtime` (as the account that runs Hermes) reports, without printing a key:
credential configured · MCP connected (from `logs/agent.log` registration) · evidence tool called by the
Hermes LLM (session transcripts) · evidence used in an assessment (`assessments.jsonl`).

Observed 2026-11-11 22:58 WIB as `mlk`: gateway pid 1714 (started 2026-11-10 00:59), AA credential in
`/home/mlk/.hermes/.env`, AA MCP connected (15 tools), **0** AA tool calls by the Hermes LLM, 6 AA
records used by assessments run from this checkout; the gateway's agent2mind MCP registered **5** tools
(it predates the coordination/assessment tools → restart needed); **4** coding_instructions, 0 of the
canonical policy lines. A second gateway runs as `orca` (since 2026-11-11 11:53); its profile is not
readable from `mlk` — audit it with
`sudo -u orca -H node /home/mlk/projects/agent2mind/src/cli.mjs hermes runtime`.

### Dashboard admin actions (no shell, no sudo)

**Service → Hermes admin actions** runs a fixed allowlist as the dashboard's own account (orca under
systemd, so these act on `/home/orca/.hermes`): *Audit Hermes runtime*, *Preview Hermes instructions*,
*Apply Hermes instructions*, *Restart Hermes gateway* (`systemctl --user restart hermes-gateway.service`
with that account's `XDG_RUNTIME_DIR`). The browser sends only `{action, confirm, previewToken}` to
`POST /api/admin/run`; there is no command, path or argument field. Writes need a confirmation; Apply
writes only the change a Preview showed (single-use token, 15 min, refused if the profile or the
instructions file changed since), with a 600 backup. Each run is appended to
`$AGENT2MIND_STATE/admin-actions.jsonl` (600). Root-only work stays on the existing root path unit
(Restart agent2mind); the modal also shows **Reinstall restart trigger** — re-running those commands once
with sudo overwrites the units cleanly (the installed `agent2mind-restart.service` contained stray
`EOF` / `sudo systemctl daemon-reload` lines from a paste). Implementation: `src/admin-actions.mjs`,
`src/hermes-runtime.mjs`. If orca's gateway is not an orca *user* unit, the restart action reports the
systemctl error instead of claiming success.

### Applying the instructions

`docs/hermes-supervisor-instructions.txt` now carries `# supersedes: <prefix>` directives; the injector
removes those entries in the same write as it adds the new ones (dry run by default, 600 backup):

```bash
node tools/hermes-instructions.mjs --config ~/.hermes/config.yaml --file docs/hermes-supervisor-instructions.txt          # dry run
node tools/hermes-instructions.mjs --config ~/.hermes/config.yaml --file docs/hermes-supervisor-instructions.txt --apply  # write
```

Then restart that account's gateway and confirm with `hermes runtime` that the policy lines are
present and agent2mind registers the assessment tools.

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

The dashboard's one-time **Restart service** helper can also restart `hermes-gateway.service` for the
`mlk` user after `agent2mind.service`; the copyable unit is generated by `src/service.mjs` and shown in
README/GUIDE. Override `A2M_HERMES_USER`, `A2M_HERMES_UNIT` or `A2M_HERMES_UID` for a different
gateway account/unit, or set `A2M_HERMES_RESTART=off` to install the dashboard-only unit.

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
re-check after model switches, use `fleet_capabilities` for the full matrix, treat Context7 as docs
only, obtain a JEV assessment for each assignment, and return a confirmed failure to the Orchestrator
instead of retrying or reassigning it. The config is backed up as
`config.yaml.agent2mind.bak.<timestamp>`.

### Enforcement instructions (2026-11-10)

`docs/hermes-supervisor-instructions.txt` holds the runtime rules for the Orchestrator-decision,
Hermes–JEV assignment-verification, failure-return, resume and human-escalation policy. It keeps the
compatible supervision rules (cadence, task tracking, deduplicated follow-ups, fleet validation,
reporting) and replaces only the parts that let Hermes recover or replace a worker on its own. In
particular, the old line beginning “When progress stalls … recover or escalate” must not remain in the
profile. It supersedes the earlier text only where the two conflict.

Inject the rules into the active profile with the idempotent tool — dry run by default, 600 backup,
refuses an unexpected YAML shape:

```bash
sudo -u orca -H node /home/mlk/projects/agent2mind/tools/hermes-instructions.mjs \
  --config /home/orca/.hermes/config.yaml \
  --file /home/mlk/projects/agent2mind/docs/hermes-supervisor-instructions.txt \
  --create-key      # only when the profile has no agent.coding_instructions yet
# then repeat with --apply and restart Hermes
```

**The injector only adds lines.** If the profile already contains the 2026-11-10 proactive-supervision
lines, remove the superseded ones from `agent.coding_instructions` — or start from a profile that does
not have them — before re-injecting. Otherwise the old rules remain in context even though the new
policy supersedes them. The prompt itself states the precedence, but it cannot delete the stale text.

The backend pieces are still implementation work. `planRecovery()` ranks recovery options but is not
wired to the external dispatch loop, and the dashboard does not yet expose every display state in the
policy. The prompt is the runtime rule for Hermes; it is not proof that the backend enforces it.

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
