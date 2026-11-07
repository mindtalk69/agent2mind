# Project runtime

`docs/agents/fleet.json` is the project's lane assignment. `bin/agent-project` is the explicit
adapter that makes it usable at dispatch time without hand-editing global flags.

## Use

```bash
# shortcut from the repo
npm run project -- /path/to/project --lane "core implementation" --brief tasks/t.md
# validate a lane without dispatching
node src/cli.mjs lane . --lane "core implementation" --json

# show the exact command, flags and environment
bin/agent-project . --lane "core implementation" --brief tasks/TEMPLATE.md --dry-run

# dispatch
bin/agent-project /path/to/project \
  --lane "core implementation" \
  --brief tasks/agent-codex-fix.md \
  --bg
```

`--lane` accepts the lane name or the agent id. If the fleet has one lane, or declares
`runtime.defaultLane`, it can be omitted. `--agent <id>` is an alternative selector.

## What it validates

| check | failure |
|---|---|
| `docs/agents/fleet.json` exists and has `lanes` | no fleet / no lanes |
| selected lane exists | unknown lane or ambiguous fleet |
| agent is registered in `data/agents.json` | project-only agent such as an unregistered `goose` |
| agent binary is on `PATH` | `ready: false` |
| dispatcher has a branch | `dispatchable: false` |
| lane has a model | no model |
| the agent advertises that model | unadvertised model |
| flags are present | warning + dispatcher defaults |
| agent's model flag is verified | warning only |

It fails **before** creating a worktree or invoking an agent. No silent fallback to a different
agent.

## What it sets

- exports `<AGENT>_FLAGS` from the lane (for example `CODEX_FLAGS`), overriding the global value for
  this one dispatch;
- appends `<model-flag> <model>` when a hand-written lane has flags but no model;
- reads `~/.config/agent2mind/openrouter.key` directly for an `openrouter/...` model, without
  sourcing shell code or printing the secret;
- then runs:

```text
agent-dispatch run <agent> <branch> <brief> [--base] [--timeout] [--no-setup] [--bg]
```

The raw dispatcher still reads the environment. `agent-project` is the reference layer; it does not
patch `/usr/local/bin/agent-dispatch`, and it does not write the fleet.

## Exit codes

| code | meaning |
|---|---|
| `0` | validated/dry-run, or dispatcher succeeded |
| `2` | usage, fleet, lane or validation error |
| other | `agent-dispatch` exit status |

## Limits

- Projects inline assignment and bulk assignment are available on the Projects tab; they write
  `strategy.json`, and you still click Preview/Apply to write `fleet.json` and docs.
- `maxConcurrent` remains global.
- Orca Deploy uses its own plan path; it should consume the same fleet, not a second agent list.
- Native agent auth (Codex/Agy/Grok/etc.) stays agent-owned; the wrapper only passes model flags.
