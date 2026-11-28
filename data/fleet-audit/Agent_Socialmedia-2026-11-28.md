# Fleet audit — Agent_Socialmedia

Generated 2026-11-28T16:01:45.405Z · agent evidence 2026-11-28T16:01:51.824Z · credits 2026-11-28T16:01:33.886Z

Summary: 11 lanes · 4 ok · 4 stale · 3 not routable · flags changed 2026-11-28T10:37:13.691Z

| Lane | Pin | Live | Last run used | External | Credit | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| codex / core implementation | gpt-5.6-sol | gpt-6.1-sol | — | matched (artificial-analysis, openrouter, modelgrep) | — | stale |
| agy / UI & frontend | gemini-3.8-flash-high | gemini-3.8-flash-high | — | none (artificial-analysis, openrouter, modelgrep) | — | ok |
| dsh / long-tail fixes | deepseek-flash | deepseek-v4-pro | — | none (artificial-analysis, openrouter, modelgrep) | ok (2.64 USD) | stale |
| pi / tests & CI | nvidia/nemotron-3-ultra-550b-a55b:free | nvidia/nemotron-3-ultra-550b-a55b:free | — | matched (artificial-analysis, openrouter, modelgrep) | ok (50 USD) | ok |
| grok / perf & refactor | grok-4.7 | grok-4.7 | — | matched (artificial-analysis, openrouter, modelgrep) | — | ok |
| muse / docs & migration | muse-spark-1.3 | muse-spark-1.3 | — | matched (artificial-analysis, openrouter, modelgrep) | — | ok |
| opencode / API & integration | openrouter/nvidia/nemotron-3-ultra-550b-a55b:free | opencode-go/glm-5.3-flash | — | matched (artificial-analysis, openrouter, modelgrep) | ok (50 USD) | stale |
| codebuddy / review & second opinion | — | hy3 | — | matched (artificial-analysis, openrouter, modelgrep) | — | stale |
| kimi / review & second opinion | — | kimi-code/k3.1-pro | — | matched (artificial-analysis, openrouter, modelgrep) | — | not-routable |
| goose / core implementation | — | gpt-6-luna | — | matched (artificial-analysis, openrouter, modelgrep) | — | not-routable |
| minimax-code / core implementation | minimax/MiniMax-M3.1-Flash | — | — | matched (artificial-analysis, openrouter, modelgrep) | — | not-routable |

## codex / core implementation — stale
- **pin-live-drift** (warn): pinned gpt-5.6-sol differs from live gpt-6.1-sol; lane flags pass a model flag for gpt-5.6-sol, so the pin is enforced
- **verification-missing** (warn): verifiedAt is missing
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## agy / UI & frontend — ok
- **no-external-evidence** (info): no external evidence matched for gemini-3.8-flash-high: catalog has no matching entry
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## dsh / long-tail fixes — stale
- **pin-live-drift** (block): pinned deepseek-flash differs from live deepseek-v4-pro; lane flags do not pass a model flag, so dispatch runs the live model
- **verification-missing** (warn): verifiedAt is missing
- **no-external-evidence** (info): no external evidence matched for deepseek-flash: catalog has no matching entry
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## pi / tests & CI — ok
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## grok / perf & refactor — ok
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## muse / docs & migration — ok
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## opencode / API & integration — stale
- **pin-live-drift** (warn): pinned openrouter/nvidia/nemotron-3-ultra-550b-a55b:free differs from live opencode-go/glm-5.3-flash; lane flags pass a model flag for openrouter/nvidia/nemotron-3-ultra-550b-a55b:free, so the pin is enforced
- **verification-missing** (warn): verifiedAt is missing
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## codebuddy / review & second opinion — stale
- **verification-missing** (warn): verifiedAt is missing
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## kimi / review & second opinion — not-routable
- **verification-missing** (warn): verifiedAt is missing
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist
- **not-ready** (block): lane is not ready

## goose / core implementation — not-routable
- **verification-missing** (warn): verifiedAt is missing
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist
- **not-ready** (block): lane is not ready

## minimax-code / core implementation — not-routable
- **live-unknown** (block): no live model is known for agent minimax-code
- **verification-missing** (warn): verifiedAt is missing
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist
- **not-ready** (block): lane is not ready
