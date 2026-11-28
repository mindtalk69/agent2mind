# Fleet audit — smartlib-basic

Generated 2026-11-28T16:01:45.405Z · agent evidence 2026-11-28T16:01:51.824Z · credits 2026-11-28T16:01:33.886Z

Summary: 5 lanes · 3 ok · 2 stale · 0 not routable · flags changed 2026-11-28T10:37:13.691Z

| Lane | Pin | Live | Last run used | External | Credit | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| dsh / long-tail fixes | deepseek-v4-pro | deepseek-v4-pro | — | matched (artificial-analysis, openrouter, modelgrep) | ok (2.64 USD) | ok |
| codex / core implementation | gpt-5.6-sol | gpt-6.1-sol | — | matched (artificial-analysis, openrouter, modelgrep) | — | stale |
| opencode / API & integration | openrouter/nvidia/nemotron-3-ultra-550b-a55b:free | opencode-go/glm-5.3-flash | — | matched (artificial-analysis, openrouter, modelgrep) | ok (50 USD) | stale |
| pi / tests & CI | nvidia/nemotron-3-ultra-550b-a55b:free | nvidia/nemotron-3-ultra-550b-a55b:free | — | matched (artificial-analysis, openrouter, modelgrep) | ok (50 USD) | ok |
| grok / perf & refactor | grok-4.7 | grok-4.7 | — | matched (artificial-analysis, openrouter, modelgrep) | — | ok |

## dsh / long-tail fixes — ok
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## codex / core implementation — stale
- **pin-live-drift** (warn): pinned gpt-5.6-sol differs from live gpt-6.1-sol; lane flags pass a model flag for gpt-5.6-sol, so the pin is enforced
- **verification-missing** (warn): verifiedAt is missing
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## opencode / API & integration — stale
- **pin-live-drift** (warn): pinned openrouter/nvidia/nemotron-3-ultra-550b-a55b:free differs from live opencode-go/glm-5.3-flash; lane flags pass a model flag for openrouter/nvidia/nemotron-3-ultra-550b-a55b:free, so the pin is enforced
- **verification-missing** (warn): verifiedAt is missing
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## pi / tests & CI — ok
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## grok / perf & refactor — ok
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist
