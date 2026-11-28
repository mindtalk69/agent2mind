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
| selected dispatcher has a branch | `dispatchable: false` / "has no branch" |
| lane has a model | no model |
| the agent advertises that model | unadvertised model, with the advertised list in the error; a headless agent with a private branch may keep its model in agent config (warning, not failure) |
| flags are present | warning + dispatcher defaults |
| agent's model flag is verified | warning only |

It fails **before** creating a worktree or invoking an agent. No silent fallback to a different
agent.

## Private dispatcher (Goose, local branches)

`/usr/local/bin/agent-dispatch` is root-owned and may not have a branch for every CLI. A project can
point at a readable private copy in its fleet:

```json
"runtime": {
  "defaultLane": "core implementation",
  "dispatcher": "/home/orca/bin/agent-dispatch"
}
```

or per call:

```bash
bin/agent-project /path/to/project --dispatcher ~/bin/agent-dispatch   --lane "core implementation" --brief tasks/t.md --dry-run
```

`$AGENT2MIND_DISPATCH` is also honoured; precedence is `--dispatcher`, the environment, the fleet's
`runtime.dispatcher`, then `/usr/local/bin/agent-dispatch`. A fleet `runtime.dispatcher` is
project-controlled, so it must be an absolute path whose real path is the shared dispatcher,
`$AGENT2MIND_DISPATCH` or listed in `$AGENT2MIND_DISPATCH_ALLOW` (`:`-separated; `bin/serve.sh`
forwards it), a regular file owned by root or this user and not group/world-writable; it is
re-checked right before it runs. Otherwise `agent-project` exits 2.

The wrapper reads the chosen file and requires an actual `<agent>)` case branch. A private branch can
make a CLI usable even when the shared dispatcher has no branch, but the agent still has to be
registered (`data/agents.json`) and ready. For Goose: register it through **Fleet → Scan &
register**, then set `runtime.dispatcher` (or pass `--dispatcher`); do not edit the root-owned copy.
`node tools/patch-dispatcher.mjs --out ~/bin/agent-dispatch` builds such a copy for Kimi from the
current shared file; [`docs/KIMI.md`](KIMI.md) has the login, lane and verification steps.

## Model failures

A failed model check names the advertised alternatives, for example:

```text
opencode does not advertise model "openrouter/..." (available: anthropic/..., opencode/...)
```

Use `--json` for the full `agent.models` list. The fix is an advertised model, not a validation
bypass.

## What it sets

- exports `<AGENT>_FLAGS` from the lane (for example `CODEX_FLAGS`), overriding the global value for
  this one dispatch;
- appends `<model-flag> <model>` when a hand-written lane has flags but no model;
- reads `~/.config/agent2mind/openrouter.key` directly for an `openrouter/...` model, without
  sourcing shell code or printing the secret;
- then runs the selected dispatcher:

```text
<dispatcher> run <agent> <branch> <brief> [--base] [--timeout] [--no-setup] [--bg]
```

The raw dispatcher still reads the environment. `agent-project` is the reference layer; it does not
patch either dispatcher copy, and it does not write the fleet.

## Exit codes

| code | meaning |
|---|---|
| `0` | validated/dry-run, or dispatcher succeeded |
| `2` | usage, fleet, lane or validation error |
| other | `agent-dispatch` exit status |

## Limits

- Projects inline assignment and bulk assignment are available on the Projects tab; they write
  `strategy.json`, and you still click Preview/Apply to write `fleet.json` and docs.
- `maxConcurrent` is an optional fleet-wide throttle in `strategy.json`; `null` (the default) means
  no ceiling. Each project's `fleet.json` records the effective limit it may run: by default every
  assigned lane that is both ready and dispatchable; when a numeric ceiling is set, the lower of the
  two. The ceiling is echoed as `policy.maxConcurrentCeiling` (or `null`). An empty project assignment
  means zero lanes and a limit of `0`, never the whole enabled roster. Tooling registrations are not
  lanes and never count.
- Orca Deploy uses its own plan path; it should consume the same fleet, not a second agent list.
- Native agent auth (Codex/Agy/Grok/etc.) stays agent-owned; the wrapper only passes model flags.
