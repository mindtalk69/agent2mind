# Cline (`cline`)

Status on `mlk-server`, 2026-11-10. Cline 3.0.74 is installed in the shared tree
(`.agents/bin/cline → .agents/cline/node_modules/.bin/cline`) and registered in `data/agents.json`
(lane *core implementation*, `dispatchable: false`). This file covers the provider binding and the
dispatcher branch needed to turn that flag on.

| fact | value |
|---|---|
| headless | `cline --yolo --json "$prompt"` (prompt is positional, flags come first) |
| config | `~/.cline/data/settings/providers.json` (provider ids, API keys, model, base URL) |
| provider flag | `-P <id>`; model `-m <id>`; key is stored once by `cline auth` or read from its env name |
| Orca | no agent id — Deploy skips Cline; `agent-dispatch` is the dispatch path |

## Provider binding

The agent2mind adapter maps our provider kinds to Cline’s ids:

| kind | Cline id | base URL written | env key Cline reads |
|---|---|---|---|
| `openai` | `openai` | no | `OPENAI_API_KEY` |
| `custom-openai`, `opencode-go`, `sumopod` | `openai-native` | yes (kind/endpoint default) | `OPENAI_API_KEY` |
| `openrouter` | `openrouter` | no | `OPENROUTER_API_KEY` |
| `anthropic` | `anthropic` | no | `ANTHROPIC_API_KEY` |

A binding writes `providers.json` and preserves the `apiKey` that Cline already stored — agent2mind
does not copy the secret there. Store it once per account:

```bash
# as orca (the service account), for OpenCode Go:
cline auth -p openai-native -k <OPENCODE_GO_API_KEY> \
  -m glm-5.3-flash -b https://opencode.ai/inference/go/openai/v1
# SumoPod:
cline auth -p openai-native -k <SUMOPOD_API_KEY> \
  -m <model-id> -b https://ai.sumopod.com/v1
```

Verified against the installed Cline 3.0.74: `cline auth -p openai-native …` writes the same
`providers.openai-native.settings` shape (`provider`, `apiKey`, `model`, `baseUrl`), and an isolated
`--data-dir` run was used to check it without touching the real profile.

An origin-only endpoint for a first-party kind is normalized to its versioned path on write and read
(`https://ai.sumopod.com` → `https://ai.sumopod.com/v1`), so both `providers.json` and the env carry
the OpenAI-compatible URL. A custom gateway on another host is left untouched.

Then choose **Cline → provider** in the dashboard. `providerFlags('cline', …)` adds `-P <id>` to the
lane command; the model comes from the lane/strategy model.

## Dispatcher branch (one root install)

The branch is prepared and validated in `.agents/bin/agent-dispatch-cline` (includes kimi + cline and
the `.agents/bin` PATH prepend). Install it, then flip the roster flag:

```bash
sudo cp -p /usr/local/bin/agent-dispatch /usr/local/bin/agent-dispatch.bak.$(date +%Y%m%d-%H%M%S)
sudo install -m 755 .agents/bin/agent-dispatch-cline /usr/local/bin/agent-dispatch
sudo bash -n /usr/local/bin/agent-dispatch
agent-dispatch run cline probe/branch /nonexistent.md   # → task file not found, not unknown agent
```

After the install, set `cline.dispatchable: true` in `data/agents.json` and restart `agent2mind`
(the roster loads at import). Regenerate the copy when the shared dispatcher changes:

```bash
node tools/patch-dispatcher.mjs --agent cline \
  --source /usr/local/bin/agent-dispatch \
  --out .agents/bin/agent-dispatch-cline \
  --path /home/mlk/projects/agent2mind/.agents/bin
```

## Verify

```bash
cline --version                                             # 3.0.74
cline -P openai-native -m glm-5.3-flash "Reply with exactly: OK"   # as the account with the key
jq '.lastUsedProvider, .providers["openai-native"].settings' ~/.cline/data/settings/providers.json
```

`--yolo` auto-approves a limited tool set; the rest still follows Cline’s approval rules, so a
dispatch that needs a broader tool set may stop — use it only for bounded tasks.
