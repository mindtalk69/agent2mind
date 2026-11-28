# Fleet audit — sim-koreksi

Generated 2026-11-28T16:01:45.405Z · agent evidence 2026-11-28T16:01:40.414Z · credits 2026-11-28T16:01:33.886Z

Summary: 5 lanes · 3 ok · 2 stale · 0 not routable · flags changed 2026-11-28T10:37:13.691Z

| Lane | Pin | Live | Last run used | External | Credit | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| codex / core implementation | gpt-5.6-sol | gpt-6.1-sol | — | matched (artificial-analysis, openrouter, modelgrep) | — | stale |
| opencode / API & integration | opencode/nemotron-3.5-lightning-free | opencode-go/glm-5.3-flash | — | none (artificial-analysis, openrouter, modelgrep) | ok (50 USD) | stale |
| muse / UI & frontend | muse-spark-1.3 | muse-spark-1.3 | — | matched (artificial-analysis, openrouter, modelgrep) | — | ok |
| dsh / long-tail fixes | deepseek-v4-pro | deepseek-v4-pro | — | matched (artificial-analysis, openrouter, modelgrep) | ok (2.64 USD) | ok |
| pi / tests & CI | nvidia/nemotron-3-ultra-550b-a55b:free | nvidia/nemotron-3-ultra-550b-a55b:free | — | matched (artificial-analysis, openrouter, modelgrep) | ok (50 USD) | ok |

## codex / core implementation — stale
- **pin-live-drift** (warn): pinned gpt-5.6-sol differs from live gpt-6.1-sol; lane flags pass a model flag for gpt-5.6-sol, so the pin is enforced
- **verification-missing** (warn): verifiedAt is missing
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## opencode / API & integration — stale
- **pin-live-drift** (warn): pinned opencode/nemotron-3.5-lightning-free differs from live opencode-go/glm-5.3-flash; lane flags pass a model flag for opencode/nemotron-3.5-lightning-free, so the pin is enforced
- **verification-missing** (warn): verifiedAt is missing
- **no-external-evidence** (info): no external evidence matched for opencode/nemotron-3.5-lightning-free: catalog has no matching entry
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## muse / UI & frontend — ok
- no findings

## dsh / long-tail fixes — ok
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## pi / tests & CI — ok
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist
