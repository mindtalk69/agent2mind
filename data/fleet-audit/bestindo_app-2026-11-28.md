# Fleet audit — bestindo_app

Generated 2026-11-28T16:01:45.405Z · agent evidence 2026-11-28T16:01:51.824Z · credits 2026-11-28T16:01:33.886Z

Summary: 7 lanes · 2 ok · 5 stale · 0 not routable · flags changed 2026-11-28T10:37:13.691Z

| Lane | Pin | Live | Last run used | External | Credit | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| codex / core implementation | gpt-6.1-sol | gpt-6.1-sol | — | matched (artificial-analysis, openrouter, modelgrep) | — | ok |
| agy / UI & frontend | — | gemini-3.8-flash-high | — | none (artificial-analysis, openrouter, modelgrep) | — | stale |
| dsh / long-tail fixes | — | deepseek-v4-pro | — | matched (artificial-analysis, openrouter, modelgrep) | ok (2.64 USD) | stale |
| pi / tests & CI | nvidia/nemotron-3-ultra-550b-a55b:free | nvidia/nemotron-3-ultra-550b-a55b:free | — | matched (artificial-analysis, openrouter, modelgrep) | ok (50 USD) | ok |
| grok / perf & refactor | grok-4.6 | grok-4.7 | — | matched (artificial-analysis, openrouter, modelgrep) | — | stale |
| muse / docs & migration | muse-wonder-1.0 | muse-spark-1.3 | — | none (artificial-analysis, openrouter, modelgrep) | — | stale |
| opencode / API & integration | openrouter/nvidia/nemotron-3-ultra-550b-a55b:free | opencode-go/glm-5.3-flash | — | matched (artificial-analysis, openrouter, modelgrep) | ok (50 USD) | stale |

## codex / core implementation — ok
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## agy / UI & frontend — stale
- **verification-missing** (warn): verifiedAt is missing
- **no-external-evidence** (info): no external evidence matched for agent agy: catalog has no matching entry
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## dsh / long-tail fixes — stale
- **verification-missing** (warn): verifiedAt is missing
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## pi / tests & CI — ok
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## grok / perf & refactor — stale
- **pin-live-drift** (warn): pinned grok-4.6 differs from live grok-4.7; lane flags pass a model flag for grok-4.6, so the pin is enforced
- **verification-missing** (warn): verifiedAt is missing
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## muse / docs & migration — stale
- **pin-live-drift** (warn): pinned muse-wonder-1.0 differs from live muse-spark-1.3; lane flags pass a model flag for muse-wonder-1.0, so the pin is enforced
- **verification-missing** (warn): verifiedAt is missing
- **no-external-evidence** (info): no external evidence matched for muse-wonder-1.0: catalog has no matching entry
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## opencode / API & integration — stale
- **pin-live-drift** (warn): pinned openrouter/nvidia/nemotron-3-ultra-550b-a55b:free differs from live opencode-go/glm-5.3-flash; lane flags pass a model flag for openrouter/nvidia/nemotron-3-ultra-550b-a55b:free, so the pin is enforced
- **verification-missing** (warn): verifiedAt is missing
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist
