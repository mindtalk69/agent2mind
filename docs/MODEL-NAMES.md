# Choosing a model name for a lane

Every provider and agent names models its own way. A lane in `docs/agents/fleet.json` can carry
two names, and each is used for one thing only.

| Field | What it is | Used for | Example (dsh) |
|---|---|---|---|
| `model` | The name the **agent sends** to its provider or CLI | dispatch flags, "can this agent run it" | `deepseek-flash` |
| `catalogModel` (optional) | The **exact catalog id** of that model | benchmarks, context, price, tools (capability evidence) | `deepseek/deepseek-v4.1-flash-1017` |

Leave `catalogModel` out when `model` already is a catalog id (for example
`nvidia/nemotron-3-ultra-550b-a55b:free`).

## Why two names

- **Aliases move.** DeepSeek's `deepseek-flash` served DeepSeek-V4.1-Flash-1017 on 2026-11-17
  (api-docs.deepseek.com pricing). The alias is what `dsh` must send; the dated id is what the
  catalogs measured. When the alias moves, update `catalogModel`, not `model`.
- **No guessing.** The registry never matches by a similar name or a display name. A different
  version, quantization, `:free` variant or reasoning setting is a different model.

## Model facts vs provider facts

Mapping a name to a catalog id usually means the catalog's figures come from **another provider**
of the same model (for example `kimi-code/k3.1-pro` through Kimi Code vs `moonshotai/kimi-k3.1-pro`
in the catalogs). So with `catalogModel` set, a lane trusts only facts about the model itself:

| Trusted (model) | Unknown for the lane (provider) |
|---|---|
| benchmarks, tool calling, structured output, reasoning, image input | price, served context, output limit, speed |

Provider facts then show as unknown with that reason, for Hermes, JEV and routing: they never
exclude a worker and are never borrowed. If the lane really uses the catalog's own provider, add
`"catalogFacts": "all"` to trust every fact.

## How to pick `catalogModel`

1. Find what the alias currently serves in the provider's own docs or pricing page.
2. Look up that exact id in a catalog, without an API key:

   ```bash
   curl -s https://openrouter.ai/api/v1/models | python3 -c "import json,sys;[print(m['id']) for m in json.load(sys.stdin)['data'] if 'v4.1-flash' in m['id']]"
   curl -s "https://modelgrep.com/api/v1/models?q=deepseek-v4.1-flash&limit=5"
   ```
3. Put the exact id in `catalogModel`. Keep `provider/` and any suffix such as `:free` or a date.
4. Check it: `GET /api/capabilities/profiles?project=<name>` should show the worker's model with
   sources `matched`, and no "no catalog matches" limitation.

## What you see when it is wrong

A worker whose name no catalog knows shows a limitation like:

> no catalog matches "deepseek-flash"; set catalogModel in this lane to the exact catalog id
> (similar ids: deepseek/deepseek-v4.1-flash-1017)

The similar ids are only what the catalogs returned for that name. Pick the one the provider
documents; the registry never picks for you. Until it is set, the worker's evidence stays
unknown and JEV judges without benchmarks.
