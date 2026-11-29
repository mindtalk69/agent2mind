# Task (orchestrator exception, provider config): T33 WorkBuddy provider

Type: core

## Goal
PRD T33 (operator decisions 2026-11-29): codebuddy is the CLI/agent; its provider is WorkBuddy (Tencent, keys from
workbuddy.ai). Keep codebuddy on its native login (operator: "keep native"). Rename the provider kind codebuddy ->
workbuddy (an existing kind:codebuddy entry keeps working: same id, key file, binding); env names stay
CODEBUDDY_API_KEY / CODEBUDDY_BASE_URL; endpoint optional; a codebuddy adapter (native default, workbuddy optional);
never call an endpoint with a WorkBuddy/Token Plan key (Tencent terms: supported AI tools only, no automated or
non-interactive API calls, https://www.tencentcloud.com/ind/document/product/1300/81315) and show that warning on the
provider form; codebuddy registry gets --model and its ids from `codebuddy --help`; notices name WorkBuddy.
Also fixes a time-bomb test in test/provider-credit.test.mjs (real clock vs a 2026-11-28 cache).

Files:
- src/provider-kinds.mjs
- src/provider-registry.mjs
- src/provider-vault.mjs
- src/provider-discovery.mjs
- src/provider-adapters.mjs
- src/scan.mjs
- src/agents.mjs
- src/notices.mjs
- public/app.js
- public/catalog.js
- public/icons/providers/workbuddy.svg
- test/providers-six.test.mjs
- test/codebuddy-settings.test.mjs
- test/notices.test.mjs
- test/provider-credit.test.mjs

## How to verify
```bash
node --test test/providers-six.test.mjs test/codebuddy-settings.test.mjs test/notices.test.mjs test/provider-credit.test.mjs
npm test
```
