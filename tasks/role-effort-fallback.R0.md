# R0 — role effort/fallback: verified runtime keys (2026-11-29)

Evidence for plan `role-effort-fallback`. Every value here was read from the installed runtime, not remembered.

## Orchestrator — Claude Code 2.1.332 (`~/.local/share/claude/versions/2.1.332`)

Settings schema (zod, in the binary):

- `effortLevel`: enum `low | medium | high | xhigh`, "Persisted effort level for supported models."
  `max` is accepted by `claude --effort` (CLI) but is **not** a persisted settings value.
- `fallbackModel`: array of strings, "Fallback model(s) tried in order when the primary model is overloaded or
  unavailable. Each element accepts a model name or alias; "default" expands to the default model. CLI
  --fallback-model takes precedence."
- (`maxEffortLevel` also exists; out of scope.)

Apply target: `~/.claude/settings.json` keys `effortLevel`, `fallbackModel` (global; per-project is T22).
Fallback entries must be Anthropic models (Claude Code runs Anthropic models only — 2026-11-27 incident).

## Hermes — `~/.hermes/hermes-agent`

- Effort: `agent.reasoning_effort` (live value `"medium"`). The config.yaml comment "(OpenRouter and Nous Portal)"
  is **out of date**: `plugins/model-providers/deepseek/__init__.py` maps effort for `deepseek-flash` and
  `deepseek-v4+` (V3 ignored). Accepted levels `DEEPSEEK_V4_EFFORTS = low, medium, high, max`
  (`xhigh` → `max`), plus `none` = thinking disabled (`agent/reasoning_effort.py:82`).
  Current Hermes model `deepseek-flash` → effort is effective.
- Fallback: top-level `fallback_providers: [{provider, model}, ...]` in order (`hermes_cli/fallback_config.py`
  `get_fallback_chain`; default `[]` in `config_defaults.py:24`). Legacy `fallback_model` is appended after it.

## JEV — `src/jev.mjs:75`

Model hard-coded `jev-latest`; provider catalog `jev` lists only `jev-latest`. No effort parameter.
Fallback is the existing JEV → MS Decision chain in `src/assessor.mjs:40` (fixed, not a model list).

## MS Decision — `src/mai-decision.mjs`

Deployment hard-coded `decision-1.1` (`config.deployment` default), timeout fixed 60 s. Catalog: provider
`azure-openai` lists one Decision model, `Decision-1.1`. Key comes from vault id `azure-foundry-1`
(present in `~/.config/agent2mind/providers/`), which is not a registry provider; unchanged by this plan.
No effort parameter in the request. Fallback picker therefore has no candidates today; the UI says so.

## Reviewer — `src/review-gate.mjs:27`

Reviewer role picks the lane whose model matches; no fallback order. Current reviewer `hy3` (codebuddy): no
known effort flag → no effort select. Known flags: claude `--effort`, codex `-c model_reasoning_effort=`.

## Drift found

`~/.claude/settings.json` `"model": "opus"`; `data/roles.json` `claude-opus-5-5`; `DEFAULT_ROLES.orchestrator`
`sonnet`. R2's readback reports this; no change made in R0.

## Only `reviewerPolicy` is read at runtime today

`roleConfig()` callers: `assessment.mjs`, `review-gate.mjs`, `cli.mjs` — all for `reviewerPolicy`/reviewer model.
JEV and MS Decision ignore `roles.json` entirely.
