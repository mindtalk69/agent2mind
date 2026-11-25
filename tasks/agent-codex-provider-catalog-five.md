# Task: Five named provider registration choices

Type: core
Plan: provider-catalog-five / revision 3; task PC1. User requested Qwen instead of queued Codex; original filename retained as the durable brief reference. Revision 3 resolves the revision-2 amendment pause with the completed Qwen assignment and readiness evidence.
Base: 7de6cd3698998930637af1b4b6de0beba2e1410a.

## Goal
Add the user-requested Qwen (Alibaba Model Studio), Z.ai (GLM API), Kimi.ai (Moonshot), dsh (DeepSeek), and Tencent (Hunyuan API) as named provider kinds. Reuse the existing Providers form, registry, API-key auth, validation and discovery. They are catalog choices, not automatically registered/authenticated accounts.

Files:
- src/provider-kinds.mjs
- src/provider-discovery.mjs
- src/provider-vault.mjs
- test/providers-five.test.mjs
- README.md
- GUIDE.md
- docs/HANDOFF.md

## Classification and review
- Required capabilities: core, docs; local filesystem/git/Node and official public documentation only.
- Complexity: moderate, bounded metadata and read-only endpoint routing. No auth implementation or credential storage changes.
- Impact: moderate; wrong URL can reject a legitimate key. Never fabricate model ids or validation.
- Worker: qwen; project pin Qwen3.8-Flash (advertised CLI identifier for the configured Flash model), configured flags in docs/agents/fleet.json. Do not change model/config. CLI 1.0.0-preview.2 supports --permission-mode, not the older --approval-mode; shared dispatcher already uses the supported flag. A no-tools API smoke returned READY on 2026-11-25.
- Independent review: muse/muse-spark-1.3 in a separate task after your immutable result exists.
- JEV: unavailable; user explicitly authorized proceeding with tests and independent review after the blocker was presented. No probability claimed.
- Hermes: backend plan validation must qualify the assignment; do not self-dispatch other workers.
- External capability evidence: unavailable. Endpoint documentation below is API documentation, not model capability evidence.
- Skills: lean-build, source /home/orca/.agents/skills/lean-build/SKILL.md; plan/brief prepared by lead.

## Scope and design
Use src/provider-kinds.mjs existing sumopod/openai entries and test/providers-go-sumopod.test.mjs as patterns. Add ids qwen, zai, kimi, deepseek, tencent-hunyuan with clear labels (DeepSeek / dsh; Tencent Hunyuan; Kimi / Moonshot). API-key auth only. Registration can retain existing portal/browser/CLI key setup presentation, but browser login is NOT credential validation; reuse existing actual API probe. Do not add OAuth, cookie extraction, auth modes, dependencies, registry instances, agent compatibility claims or branded artwork. Existing letter-icon fallback is sufficient.

Qwen: DASHSCOPE_API_KEY. Current official docs (fetched 2026-11-25): https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope. Workspace-specific base https://{WorkspaceId}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1; other regions differ. The key must match the region. Require an explicit actual endpoint; use a placeholder only, no guessed fixed default. Do not autofill {WorkspaceId} or store that template. Document regional/workspace setup.
Z.ai: https://docs.z.ai/api-reference/introduction and https://docs.z.ai/guides/develop/openai/python ; standard base https://api.z.ai/api/paas/v4. GLM Coding Plan uses a different base https://api.z.ai/api/coding/paas/v4; support explicit override, do not conflate billing plans. Env ZAI_API_KEY.
Kimi: https://platform.moonshot.ai/docs/api and https://platform.moonshot.ai/docs/guide/use-kimi-api/openai-compatible-api ; base https://api.moonshot.ai/v1, env MOONSHOT_API_KEY. Distinct from Kimi Code subscription/OAuth.
DeepSeek: https://api-docs.deepseek.com/api/list-models.md ; base https://api.deepseek.com, GET /models, env DEEPSEEK_API_KEY.
Tencent Hunyuan: https://cloud.tencent.com/document/product/1729/111007 ; base https://api.hunyuan.cloud.tencent.com/v1, env HUNYUAN_API_KEY. Docs state new model purchases/capabilities are moving to TokenHub; preserve the explicitly requested Hunyuan choice and document that limitation, do not implement TokenHub as extra scope.

For discovery/probes, extend existing route switches narrowly, use canonicalEndpoint and kind metadata defaults (explicit operator endpoint wins), GET base + /models via existing fetchWithAuth. If a provider does not publish a model list, fail closed and report the existing explanatory error; do not make paid inference calls or invent a list. Keep secret/auth code unchanged except adding provider URL routing cases. No changes to src/provider-http.mjs, secrets or config homes. Read before editing. Follow zero runtime dependencies and ESM/node:test style.

## Acceptance criteria
- All five kinds are exposed by providerState().kinds, so existing Providers UI shows them.
- Four fixed endpoints have concrete defaults; Qwen has an endpoint requirement and region/workspace hint, no concrete guessed default.
- Existing registry normalization validates all five with valid config; missing Qwen endpoint rejected. Template endpoints rejected using the existing validation pattern or a narrow kind-specific requirement if necessary (ask lead before widening Files).
- Tests prove correct GET URLs and Bearer headers for success, no success on rejected credentials, explicit endpoint overrides, no real network/credentials, model parsing and state kind exposure. Keep all existing tests.
- Existing adapter support is NOT broadened just because APIs are compatible. State that registration support does not imply worker binding compatibility.
- Update README/GUIDE/HANDOFF concisely and honestly; no generated orchestration/template changes unless the provider names actually occur there (report if needed).

## How to verify
```bash
PATH=/usr/bin:/bin node --test test/providers-five.test.mjs test/providers-go-sumopod.test.mjs test/provider-registry.test.mjs test/provider-http.test.mjs
git diff --check
PATH=/usr/bin:/bin npm test
```
Record actual counts and limitations. Lead previously ran full suite at this base with 937 tests, 936 passed, 0 failed, 1 cancelled: test/architecture-view.test.mjs:432 provider authorization test timed out after 60 s. Do not delete/skip/weaken it; if reproduced distinguish that baseline limitation, not a passing suite.

## Delivery and constraints
Work only in the isolated assigned worktree. Do not touch data/strategy.json, src/capacity.mjs, src/delegation.mjs or test/capacity.test.mjs (user work in coordinator checkout). No push, merge, restart or live registration. Report exact changed files, test outputs, diff reference and questions. Commit only your allowlisted changes if full npm test is green; if full suite not green leave the diff for review and report. Record actual base before editing in /srv/orca/briefs/agent2mind/<dispatch>.base and exact brief in <dispatch>.md when your Dispatch id is known; if permission denied report, never invent a base. No autonomous retry/reassignment (budget 0); return blockers to lead.
Placement: this machine (local), this project's current execution host.
