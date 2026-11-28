# Fleet audit — altrovis-website

Generated 2026-11-28T16:01:45.405Z · agent evidence 2026-11-28T16:01:51.824Z · credits 2026-11-28T16:01:33.886Z

Summary: 3 lanes · 2 ok · 1 stale · 0 not routable · flags changed 2026-11-28T10:37:13.691Z

| Lane | Pin | Live | Last run used | External | Credit | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| pi / tests & CI | nvidia/nemotron-3-ultra-550b-a55b:free | nvidia/nemotron-3-ultra-550b-a55b:free | — | matched (artificial-analysis, openrouter, modelgrep) | ok (50 USD) | ok |
| opencode / API & integration | openrouter/nvidia/nemotron-3-ultra-550b-a55b:free | opencode-go/glm-5.3-flash | — | matched (artificial-analysis, openrouter, modelgrep) | ok (50 USD) | stale |
| agy / UI & frontend | gemini-3.8-flash-high | gemini-3.8-flash-high | — | none (artificial-analysis, openrouter, modelgrep) | — | ok |

## pi / tests & CI — ok
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## opencode / API & integration — stale
- **pin-live-drift** (warn): pinned openrouter/nvidia/nemotron-3-ultra-550b-a55b:free differs from live opencode-go/glm-5.3-flash; lane flags pass a model flag for openrouter/nvidia/nemotron-3-ultra-550b-a55b:free, so the pin is enforced
- **verification-missing** (warn): verifiedAt is missing
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist

## agy / UI & frontend — ok
- **no-external-evidence** (info): no external evidence matched for gemini-3.8-flash-high: catalog has no matching entry
- **no-capabilities** (warn): lane declares no capabilities and is not a generalist
