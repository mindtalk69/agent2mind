# Handoff — state of agent2mind

_Last updated 2026-10-26. Written so a fresh session (or a human in three months) can pick this up
without re-deriving anything. Read this first, then `GUIDE.md`._

## What this project is

The master strategy + dashboard for the coding-agent fleet on `mlk-server`. It observes every agent,
explains why it fails, sets model/flags in one place, and writes that decision back to the files the
dispatcher reads. Built after the sim-koreksi fleet review, which found the fleet's problem was never a
missing model — it was that the decision lived in a PNG, a bash script and one person's memory.

Repo: `github.com/mindtalk69/agent2mind` (private). Zero dependencies; Node ≥ 20; GSAP + Anime.js from
CDN with a CSS fallback when offline.

## Run it

```bash
cd ~/projects/agent2mind
./bin/serve.sh                 # runs `sudo -u orca node src/server.mjs`; http://127.0.0.1:7317
```

**It must run as `orca`** — every agent config (`~/.pi`, `~/.profile`, `~/.bashrc`, the installed CLIs)
lives in orca's home, which is `750 orca:orca`. As `mlk` it renders but every agent reads "not on PATH".

Remote access: `docs/REMOTE.md`. Best path is Tailscale Serve
(`sudo tailscale serve --bg --https=8444 http://127.0.0.1:7317` → https://mlk-server.tailabef2d.ts.net:8444/)
— **not yet enabled on the tailnet** as of this writing. Any non-loopback bind requires `A2M_TOKEN`;
without it the server refuses to start.

## Architecture

| file | role |
|---|---|
| `src/server.mjs` | HTTP, token auth, routes, caches, static |
| `src/agents.mjs` | roster; reads `data/agents.json` (data, not code) |
| `src/scan.mjs` | machine state: PATH, catalog, flags, projects, `probeBin` |
| `src/health.mjs` | ROUTING-LOG parsing, 8-class failure taxonomy, spend, gate stats |
| `src/strategy.mjs` | strategy, plan, apply, export, `laneBlock` |
| `src/scaffold.mjs` | new-project scaffolder + existing-project bootstrap |
| `src/openrouter.mjs` | catalog, credits, prices, key handling |
| `src/cli.mjs` | `scan · plan · apply · export · new · bootstrap · key · stacks` |
| `public/` | dashboard (picker modal, GSAP animations) |

Routes: `/api/state`, `/api/strategy`, `/api/plan`, `/api/apply`, `/api/export`,
`/api/openrouter/{refresh,key}`, `/api/agents`, `/api/agents/probe`, `/api/scaffold`, `/api/bootstrap`.

## Decisions and why (do not silently reverse these)

| decision | reason |
|---|---|
| `env.sh` is the apply target, not the dispatcher | `agent-dispatch` reads `${VAR:-default}`, so an exported var wins; the dispatcher is owned by another user and unwritable |
| `baseFlags` is **derived** from the working flags minus the model token | dropping it once lost muse's `--disable-sandbox` and silently broke its shell |
| one worktree per **task**, not per lane | the tooling already does this; two tasks in a lane would share a checkout |
| lanes are per project, and a lane needs ~3 logged dispatches | `grok` was a declared lane for days with zero dispatches; a hypothesis is not a lane |
| briefs are tracked in git | the gate scores a diff against the brief, so the brief must outlive the machine (sim-koreksi's `tasks/*` gitignore is the counter-example) |
| money is never invented | tokens are parsed from real session logs; dollars appear only when a model has a listed price |
| OpenRouter offered only where it can work | `pi` native, `opencode` supported; `codex` needs a provider block; `agy`/`grok`/`muse`/`dsh` are vendor-locked |
| the key is referenced, never copied | `env.sh` does `$(cat ~/.config/agent2mind/openrouter.key || jq -r .openrouter.key ~/.pi/agent/auth.json)` |
| bootstrap never runs `git init/add/push` | it lands in working trees with uncommitted work; it creates only what is missing and appends between markers |
| gate questions routed by diff type | asking `access` of a docs diff produced 0.02 → escalate, which made escalate meaningless |

## Machine facts

- `orca` uid 999; **no sudo** (`no new privileges`). Install/write outside orca's home is `mlk`'s job.
- `/home/orca` is `750` — readable by root only. Code in `/home/mlk/projects/agent2mind` is mlk-owned
  with an ACL giving `orca` rwX, so both can work; `chmod`/`chown` from orca will fail (expected).
- Ports 443 and 8443 are Caddy/ruang-koreksi. **7317** is ours.
- Tailnet: `mlk-server` = `100.91.241.104` = `mlk-server.tailabef2d.ts.net`; LAN `192.168.18.88`.
  `mlk-ai-desktop` (Windows) is the active desktop; the iMac is usually offline.
- `agent-dispatch` = `/usr/local/bin/agent-dispatch`, owned by `nobody:nogroup` (unmapped root) — propose
  patches, never edit.
- Jev: the gate in use is `/usr/local/bin/gate-push` (logs to `/var/log/jev/gate.jsonl`); `jev-gate` is a
  newer variant nothing calls. A patched gate lives in `sim-koreksi/docs/agents/gate-push`.

## Landmines already hit (cheap to avoid now)

- **My `/tmp` is a private tmpfs**, wiped between tool calls — never hand the user a `/tmp` path.
- `pkill -f "node src/server.mjs"` matches its own shell; kill by port (`ss -lptn 'sport = :7317'`).
- In `String.replace`, a replacement containing `$'` expands to the suffix — it duplicated `app.js` once.
  Use a function replacer.
- Top-level `return` in an ESM module is a syntax error (the `key set` path).
- A datalist of 467 models is unusable → modal picker with search/filter/sort.
- `gate-push` wants `Files:` at **column 0** and stops at the first line not starting with `-`; a comment
  between the label and the bullets silently empties the scope list.
- OpenRouter requires the key to afford the requested `max_tokens`; a 402 can happen with credit left.
- Seeding rule bug (fixed): projects with zero history were marked `apply: true`.

## Open items

1. **`smartlib-basic` bootstrap** — dry run is clean (creates `.agent-setup.sh` for python, appends the
   lane table; `tasks/` and `fleet.json` already exist). Apply with
   `node src/cli.mjs bootstrap smartlib-basic --yes`. Its 24 dispatches ran with *no* Python deps installed.
2. **Flutter repos** (`bedool`, `bestindo_app`) — same class of problem, hook = `flutter pub get`.
3. **sim-koreksi docs are unpushed** — `docs/agents/{REVIEW.md,fleet.json,gate-push,agent-dispatch.patch}`
   live only in `/home/orca/projects/sim-koreksi`. Pushing that repo also publishes its 22 unpushed
   agent commits — needs an explicit decision.
4. **Tailscale Serve not enabled** on the tailnet (`https://login.tailscale.com/f/serve`).
5. **systemd unit not installed** (`deploy/agent2mind.service`), so the dashboard dies with the shell.
6. `opencode` still points at `opencode/minimax-m3.1-flash-free`, removed 2026-10-25 → switch to
   `openrouter/minimax/minimax-m3.1-flash` ($0.15/$0.60, 1M ctx).
7. `codex` on OpenRouter — needs a `model_providers` block; deliberately not offered yet.

## Next session, first three commands

```bash
cd ~/projects/agent2mind && node src/cli.mjs scan     # is it still healthy?
./bin/serve.sh &                                      # dashboard
node src/cli.mjs bootstrap smartlib-basic             # dry run, then --yes
```
