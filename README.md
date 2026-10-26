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
./bin/serve.sh           # → http://127.0.0.1:7317
```

The server has to run as **orca**: that account owns `~/.pi`, `~/.profile`, `~/.bashrc` and the
installed agents. As `mlk` the dashboard still renders, but every agent reads as "not on PATH"
because `/home/orca` is `750 orca:orca`.

| env | default | meaning |
|---|---|---|
| `PORT` | `7317` | dashboard port (bind 127.0.0.1) |
| `AGENT2MIND_AGENT_HOME` | `$HOME` | whose agent configs to read/write |
| `AGENT2MIND_STATE` | `$HOME/.config/agent2mind` | where `env.sh` is written |
| `AGENT2MIND_PROJECT_ROOTS` | `$HOME/projects` | where to look for projects (`:` separated) |
| `AGENT2MIND_DISPATCH` | `/usr/local/bin/agent-dispatch` | dispatcher whose defaults are read |


## Which agents can actually use OpenRouter

Verified against each CLI on this machine — not assumed:

| agent | OpenRouter | why |
|---|---|---|
| `pi` | **yes, native** | its model already *is* an OpenRouter slug, and the key is in `~/.pi/agent/auth.json` |
| `opencode` | **yes** | `-m openrouter/<slug>`, key from `OPENROUTER_API_KEY` (env.sh references pi's copy, never duplicates it) |
| `codex` | needs a provider block | OpenAI-native: `--model` alone cannot switch providers; needs `model_providers.*.base_url`. Not offered until proven. |
| `agy` | no | antigravity — Google auth only |
| `grok` | no | xAI auth only |
| `muse` | no | `muse --help`: provider is `meta`, `echo` or `local` |
| `dsh` | no | DeepSeek harness, own provider |
| `claude` | excluded | by policy |

So OpenRouter covers 2 of 7 lanes — and they happen to be the two that kept breaking on billing and
model churn (pi: three 402s; opencode: minimax-free removed, then deepseek-free).

The dashboard reads the key from where it already lives, shows **live credits** from
Key precedence: `OPENROUTER_API_KEY` → `~/.config/agent2mind/openrouter.key` (mode 600, the copy agent2mind
owns) → `~/.pi/agent/auth.json` → opencode's auth. The catalog is public, so the picker and prices work
without any key; credits and real model calls need one. Save it with `node src/cli.mjs key set` (reads stdin,
so it never enters shell history) or in the dashboard. Live credits come from `GET /api/v1/key`; the ~467-model
catalog is cached 6h with real $/1M prices, and OpenRouter ids are offered **only** to agents that can
consume them. Vendor-locked agents show the reason instead of a menu that would fail.

## What it reads (all real, nothing invented)

- **orca's model catalog** `~/.config/orca/agent-model-catalog.json` → model ids per agent + probe age.
- **current flags** from `~/.profile`, `~/.bashrc`, `~/.config/agent2mind/env.sh`.
- **dispatcher defaults** parsed out of `/usr/local/bin/agent-dispatch` (`${CODEX_FLAGS:---approve-for-me}`).
- **pi's model** from `~/.pi/agent/settings.json`.
- **history**: every `tasks/ROUTING-LOG.md` in `~/projects/*` → per-agent score, results, and a failure
  taxonomy (billing, auth, model-gone, timeout, process, left-the-brief, owner-repaired, slow).
- **spend**: token usage parsed from pi / grok / codex / opencode session logs.
- **gate**: `/var/log/jev/gate.jsonl` → accept/escalate and Jev's own token use.

## What it writes

`Apply` writes only what this account owns, each with a `.agent2mind.bak.<ts>` backup:

1. `~/.config/agent2mind/env.sh` — `export <AGENT>_FLAGS="…"` for every enabled agent. This is the
   real lever: the dispatcher reads `${VAR:-default}`, so the env file wins over baked-in defaults.
2. `~/.pi/agent/settings.json` — `defaultModel` (pi keeps its model here, not in flags).
3. `~/.profile` and `~/.bashrc` — muse's `export MUSE_FLAGS=…` line, replaced in place (never duplicated).
4. `<project>/docs/agents/fleet.json` for every project you tick — **merged** into an existing
   hand-written file, so caveats and notes survive.
5. Optionally a marker block in `~/.claude/CLAUDE.md` (the lane table every project reads).

`/usr/local/bin/agent-dispatch` is owned by another account, so its baked-in defaults are **proposed,
never written** — the Apply panel prints the exact sudo commands. You rarely need them: `env.sh` already
overrides those defaults at runtime.

## Money

Token counts are real (parsed from local session logs). **No price is ever guessed.** Add rates to
`data/strategy.json → prices` (`{"gpt-6.1-sol": {"in": 3, "out": 15}}`, USD per 1M tokens) and the
dashboard shows money; until then it shows tokens and the billing failures (`402`, credits) that
actually stopped work.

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
- `AGENTS.md` + `CLAUDE.md` — worker protocol plus the lane table, generated from the strategy
- optional `git init` + first commit, and registration in the strategy with `apply=true`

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
node src/cli.mjs export > docs/STRATEGY.md
```


## Adding or removing an agent

The roster is **data**, not code: `data/agents.json`. The dashboard has an **Add agent** form
(id, bin, lane, model flag, OpenRouter capability) and a **Probe bin** button that runs
`<bin> --help` + `--version` and fills the model flag for you. A `×` on any card removes it.

An agent with no binary on PATH is registered but shown as **not ready** — that is the honest state.
Its history starts at zero, which is the "a lane exists only after ~3 logged dispatches" rule.

**Models vs agents.** Kimi, Qwen and MiniMax are *models*, not agents. You do not need a new CLI to use
them: `pi` and `opencode` reach them through OpenRouter tomorrow. Add a CLI only when it brings
something the model cannot — its own tool loop, sandbox or context handling — because a new agent also
costs an install, an auth flow, a flag probe and a lane with no history.

Cheap options already in the catalog (prices are OpenRouter's, per 1M tokens):

| model | in / out | context | use for |
|---|---|---|---|
| `qwen/qwen3-coder-30b-a3b-instruct` | $0.07 / $0.28 | 262k | cheapest mechanical edits |
| `qwen/qwen3-coder-flash` | $0.195 / $0.975 | 1M | bulk refactors with big context |
| `minimax/minimax-m3.1-flash` | $0.15 / $0.60 | 1M | the model opencode lost, now reachable |
| `moonshotai/kimi-k2.7-code` | $0.671 / $3.35 | 262k | code review / hard diffs |
| `moonshotai/kimi-k3.1-pro` | $2.00 / $10.00 | 1M | rare, highest-stakes review |

## Design rules

- **Observed vs desired is always shown.** The strategy never silently claims a model is set.
- **Derived values are derived.** `baseFlags` comes from the flags that actually work (e.g. muse's
  `--disable-sandbox`); only the model token is swapped. Hand edits are kept via `baseFlagsEdited`.
- **A lane exists only after evidence.** The roster mirrors history, not aspiration.
- **Preview before write.** Every change is listed with its file and line counts.
