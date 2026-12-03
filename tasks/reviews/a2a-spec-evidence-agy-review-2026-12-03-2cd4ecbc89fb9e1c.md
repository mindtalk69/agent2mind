# Independent Review: a2a-spec-evidence (A1)

- **Task:** `a2a-spec-evidence` (A1: sourced A2A protocol evidence for the runtime adapter spike)
- **Implementation branch:** `agent/muse/a2a-spec-evidence`
- **Reviewed base:** `5b8b0388234dd741586780e2c0a07a52fd32663a`
- **Reviewed head:** `aa88f45a219fe4c5135a86416e77557df311b817`
- **Deliverable reviewed:** `docs/research/a2a-2026-12.md` (+448 lines)
- **Reviewer:** `agy/gemini-4-hydrogen-high`
- **Verdict:** **reject** (3 blocking, 3 should-fix, 2 note)

## Summary

`docs/research/a2a-2026-12.md` covers every section requested in `tasks/a2a-spec-evidence.md`, attaches `fetchedAt: 2026-12-03` across 69 evidence lines, and correctly captures many A2A v1.0 fundamentals (`TASK_STATE_*` enum names, terminal/interrupted states, `/.well-known/agent-card.json`, the 8 required `AgentCard` fields, `supportedInterfaces`, `capabilities` flags, and the 5 `securitySchemes` types).

However, the deliverable is **not ready for A3 to implement against**:
1. **Section 4 (`Part` / `Message` / `Artifact`) mixes v0.3 wire names** (`TextPart` | `FilePart` | `DataPart`, `file_with_uri`, `file_with_bytes`, `mimeType`, `name`) into the v1.0 evidence document and marks v1.0 file fields "unconfirmed", even though the primary v1.0 spec (`specification/a2a.proto` and `a2a-protocol.org/latest/specification/`) defines the exact unified `Part` fields (`text`, `raw`, `url`, `data`, `filename`, `mediaType`, `metadata`) and `SendMessageResponse` (`task` | `message`).
2. **Section 2 leaves 3 of the 4 push-notification JSON-RPC method names unconfirmed** and omits HTTP verbs and `{configId}` path parameters on `/tasks/{id}/pushNotificationConfigs`, despite the primary spec defining all of them.
3. **Section 7 claims `agy` has `Native (client)` A2A support** using Google Gemini CLI (`geminicli.com`) docs, whereas in this fleet `agy` is **Antigravity CLI** (`src/agents.mjs`, `src/orca-deploy.mjs`), which implements `acp` and has no documented native A2A client or server mode.

## Findings

### B1 — Section 4 mixes v0.3 Part wire names into the v1.0 reference and marks v1.0 file fields unconfirmed despite the primary spec defining them (blocking)

- **File:** `docs/research/a2a-2026-12.md:170-191` (and `:438-442`)
- **Problem:**
  - Lines 170–179 state that `Part` is a union of `TextPart | FilePart | DataPart` and that `FilePart` carries `file_with_uri` or `file_with_bytes` plus `mimeType` and `name`, citing `https://a2a-protocol.org/v0.3.0/specification/` and secondary blogs.
  - Lines 183–184 and 438–442 then claim that exact v1.0 `FilePart` member naming beyond `text`/`raw`/`url`/`data` is "unconfirmed from the sources read".
  - Against the primary v1.0 specification (`https://a2a-protocol.org/latest/specification/` §4.1.6 and Appendix A.2.1; `https://github.com/a2aproject/A2A/blob/main/specification/a2a.proto` lines 224–242), v1.0 completely replaced `TextPart`/`FilePart`/`DataPart` and the `kind` discriminator with a single unified `Part` message whose `oneof content` is `text` | `raw` (base64 bytes) | `url` | `data` (JSON value), alongside shared camelCase fields `metadata`, `filename`, and `mediaType` (not `file_with_uri`/`file_with_bytes`/`mimeType`/`name`).
  - Section 4 also omits `metadata` on `Task`, `Message`, `Part`, and `Artifact` (which A3 specifically uses to pass `task.id` and `job.id`) and omits `SendMessageResponse` (`oneof payload`: `{"task": ...}` or `{"message": ...}`, `a2a.proto` lines 780–788; spec §9.4.1 & §11.4), which A3 must unwrap on `SendMessage` responses.
- **Fix:** Replace the v0.3 `TextPart`/`FilePart`/`DataPart` (`file_with_uri`/`file_with_bytes`/`mimeType`/`name`) claims in Section 4 with the normative v1.0 `Part` schema (`text` | `raw` | `url` | `data`, `filename`, `mediaType`, `metadata`), document `metadata`/`extensions`/`referenceTaskIds` on `Message` and `metadata`/`description`/`extensions` on `Artifact`/`Task`, document `SendMessageResponse` (`task` | `message`), and remove the v1.0 `FilePart` entry from the unconfirmed appendix.

### B2 — Section 2 leaves three push-notification JSON-RPC method names unconfirmed and omits HTTP verbs and {configId} paths for push-notification REST endpoints (blocking)

- **File:** `docs/research/a2a-2026-12.md:76-88` (and `:432-437`)
- **Problem:**
  - Lines 76–80 and 432–437 record `CreateTaskPushNotificationConfig` and mark the Get/List/Delete JSON-RPC method spellings "unconfirmed".
  - The primary v1.0 spec (`https://a2a-protocol.org/latest/specification/` §5.3 & §9.4.7; `https://a2a-protocol.org/llms.txt` — already cited in Section 1; and `specification/a2a.proto` lines 90–139) explicitly defines all four JSON-RPC/gRPC method names: `CreateTaskPushNotificationConfig`, `GetTaskPushNotificationConfig`, `ListTaskPushNotificationConfigs`, and `DeleteTaskPushNotificationConfig`.
  - Lines 83–86 list `/tasks/{id}/pushNotificationConfigs` without HTTP methods or `{configId}`: the spec (§5.3 & §11.3.3) defines `POST /tasks/{id}/pushNotificationConfigs`, `GET /tasks/{id}/pushNotificationConfigs/{configId}`, `GET /tasks/{id}/pushNotificationConfigs`, and `DELETE /tasks/{id}/pushNotificationConfigs/{configId}`.
  - Note also an upstream discrepancy in the primary spec itself that A1 should record if REST is used: `specification/a2a.proto` line 78 (`option (google.api.http)`) and §10.4.6 define `SubscribeToTask` as `GET /tasks/{id=*}:subscribe`, whereas spec §5.3 and §11.3.2 write `POST /tasks/{id}:subscribe`.
- **Fix:** Cite the primary spec (§5.3, §9.4.7, §11.3.3, and `a2a.proto`) directly for all 11 exact JSON-RPC method names and REST verb/path templates, and remove the push-notification item from the unconfirmed appendix.

### B3 — Fleet support table claims agy has Native (client) A2A support based on Gemini CLI docs without evidence for Antigravity CLI (blocking)

- **File:** `docs/research/a2a-2026-12.md:285` (and `:269`, `:356-368`)
- **Problem:**
  - Lines 269, 285, and 356–368 classify `agy` as `Yes — A2A remote-subagent client` / `Native (client)` based on Google Gemini CLI documentation (`https://geminicli.com/docs/core/remote-agents/`), adding a speculative note (*"if `agy` means Antigravity CLI instead..."*).
  - In this repository, `agy` is explicitly **Antigravity CLI**, not Google Gemini CLI (`src/agents.mjs:14` `id: 'agy', bin: 'agy', catalog: 'antigravity'`; `src/orca-deploy.mjs:6` `agy: 'antigravity'`; `src/fleetgeo.mjs:16` `antigravity: 'agy'`). Even `https://a2aproject.github.io/a2a-serve/guide/supported-agents/` (cited on line 368) distinguishes `agy` as **Antigravity CLI**.
  - Inspecting `agy --help` locally confirms `agy` provides `acp` (Agent Client Protocol) and `--remote-agent`, with no documented native A2A client or server support. Claiming `Native (client)` A2A support for `agy` from Gemini CLI docs violates the brief's "do not guess" rule and claims native A2A support without evidence.
- **Fix:** Change `agy` in Section 7 (`Summary`, table row, and per-agent envelope) to `No evidence found` for native A2A support (noting `agy` is Antigravity CLI, not Gemini CLI) and record `a2aproject/a2a-serve` as an ACP-to-A2A wrapper (`Wrapper-only`, matching `opencode`/`copilot`), moving `agy` out of the native list.

### S1 — SendMessage returnImmediately placement is ambiguous against SendMessageRequest.configuration (should-fix)

- **File:** `docs/research/a2a-2026-12.md:117` (and `:382`)
- **Problem:** Line 117 (`unless the request sets returnImmediately: true`) and line 382 (`SendMessage` with `returnImmediately: false`) read as if `returnImmediately` is a top-level field on `SendMessageRequest`. Per `specification/a2a.proto` (lines 160, 649–659) and spec §3.2.1–3.2.2, `returnImmediately` is nested under `SendMessageRequest.configuration` (`SendMessageConfiguration`), alongside `acceptedOutputModes`, `taskPushNotificationConfig`, and `historyLength`.
- **Fix:** Spell out `configuration.returnImmediately` explicitly in Section 2 and Section 8.

### S2 — Section 1 contradicts itself on latest version (v1.0.0 vs v1.0.1), leaves v1.0.1 date unconfirmed, and cites two 404 governance mirror URLs (should-fix)

- **File:** `docs/research/a2a-2026-12.md:21` (and `:16-26`, `:37-41`)
- **Problem:**
  - Line 16 claims the latest released spec is `v1.0.0` (2026-03-12), while lines 21–24 state `v1.0.1` followed in late May 2026 with the day unconfirmed (2026-05-26 vs 2026-05-28). `https://github.com/a2aproject/A2A/releases` (cited on line 59) confirms `v1.0.1` was published on `2026-05-28T11:34:36Z`.
  - Lines 37–41 cite two `git.ostrn.org` mirror URLs for `GOVERNANCE.md` that both return HTTP 404, leaving TSC seat count as an unconfirmed "8–9" range, whereas the primary `https://github.com/a2aproject/A2A/blob/main/GOVERNANCE.md` returns 200 and lists 9 seats.
  - Across Sections 1–6, most normative protocol claims cite third-party summaries (`getmaxim.ai`, `changegamer.ai`, `rightshold.com`, `futureagi.com`, `tinyfish.ai`, `mnemoverse.com`) rather than `a2a-protocol.org/latest/specification/` and `specification/a2a.proto`, which caused the B1/B2 gaps.
- **Fix:** Replace the 404 mirror URLs and secondary citations for wire rules with primary URLs (`a2a-protocol.org/latest/specification/`, `specification/a2a.proto`, `GOVERNANCE.md`, GitHub Releases), reconcile `v1.0.0` vs `v1.0.1` (`2026-05-28`), and remove those resolved items from the appendix.

### S3 — Section 5 omits optional AgentInterface.tenant and Sections 2/6 omit a few wire field details (should-fix)

- **File:** `docs/research/a2a-2026-12.md:210` (and `:113-116`, `:241-244`)
- **Problem:**
  - `AgentInterface` (`a2a.proto` line 351; spec §4.4.6 & §8.3.2) has an optional `tenant` field; when set, clients MUST copy `tenant` into every request message sent to that interface (and REST paths support `/{tenant}/...`).
  - Section 2 cites only `-32001` (`TaskNotFoundError`) and `-32009` (`VersionNotSupportedError`) out of `-32001..-32009`, omitting `-32002 TaskNotCancelableError` through `-32008 ExtensionSupportRequiredError` (including `-32004 UnsupportedOperationError`, which Sections 3 and 8 reference).
  - Section 6 names the 5 `SecurityScheme` union members without noting that `APIKeySecurityScheme` uses `location` (`"query"|"header"|"cookie"`) and `name` rather than OpenAPI's `in` (`a2a.proto` lines 520–527).
- **Fix:** Add `tenant` to the `supportedInterfaces` summary in Section 5, list the full `-32001..-32009` error table from spec §5.4 in Section 2, and note `APIKeySecurityScheme.location` / `HTTPAuthSecurityScheme.scheme` in Section 6.

### N1 — TASK_STATE_UNSPECIFIED is in the canonical a2a.proto enum and spec §4.1.3, not only typed bindings (note)

- **File:** `docs/research/a2a-2026-12.md:156-160`
- **Problem:** Lines 156–160 attribute `TASK_STATE_UNSPECIFIED` to "typed bindings (Rust/gRPC-mapped enums)", whereas it is value `0` in `specification/a2a.proto` (`enum TaskState`, line 189) and spec §4.1.3 itself. The client guidance not to drive logic on it is accurate.

### N2 — a2a-serve is maintained under the official a2aproject GitHub organization (note)

- **File:** `docs/research/a2a-2026-12.md:328` (and `:281`, `:302`, `:361`)
- **Problem:** `a2a-serve` (`https://a2aproject.github.io/a2a-serve/guide/supported-agents/`) is published by the A2A Project (`github.com/a2aproject/a2a-serve`), not an unrelated third party, though it is an A2A-org ACP wrapper rather than vendor-native support from OpenAI/OpenCode/GitHub/Antigravity. Clarifying "A2A Project ACP wrapper (not agent-vendor native)" would make the table distinction sharper.

## Protocol Verification Matrix (Primary Spec vs. A1)

| Topic | Primary Spec (`a2a-protocol.org/latest/specification/` & `a2a.proto`) | A1 (`docs/research/a2a-2026-12.md`) | Status |
|---|---|---|---|
| Latest version & release dates | `v1.0.0` (2026-03-12), `v1.0.1` (2026-05-28) per GitHub Releases | `v1.0.0` labeled latest; `v1.0.1` date marked unconfirmed | Should-fix (`S2`) |
| JSON-RPC methods (11) | `SendMessage`, `SendStreamingMessage`, `GetTask`, `ListTasks`, `CancelTask`, `SubscribeToTask`, `CreateTaskPushNotificationConfig`, `GetTaskPushNotificationConfig`, `ListTaskPushNotificationConfigs`, `DeleteTaskPushNotificationConfig`, `GetExtendedAgentCard` | Get/List/Delete push-config spellings marked unconfirmed | Blocking (`B2`) |
| HTTP+JSON endpoints | `POST /message:send`, `POST /message:stream`, `GET /tasks/{id}`, `GET /tasks`, `POST /tasks/{id}:cancel`, `POST` (spec §5.3/§11.3.2) vs `GET` (`a2a.proto`) `/tasks/{id}:subscribe`, `POST/GET /tasks/{id}/pushNotificationConfigs`, `GET/DELETE /tasks/{id}/pushNotificationConfigs/{configId}`, `GET /extendedAgentCard` | Push-config verbs and `{configId}` paths omitted | Blocking (`B2`) |
| `TaskState` values & terminals | 8 lifecycle states (`TASK_STATE_SUBMITTED`, `WORKING`, `COMPLETED`, `FAILED`, `CANCELED`, `INPUT_REQUIRED`, `REJECTED`, `AUTH_REQUIRED`) + `TASK_STATE_UNSPECIFIED`; terminals: `COMPLETED`, `FAILED`, `CANCELED`, `REJECTED` | Exact strings and terminals match | Verified |
| `Message` / `Part` / `Artifact` / `SendMessageResponse` | Unified `Part` (`oneof content`: `text`\|`raw`\|`url`\|`data`, plus `filename`, `mediaType`, `metadata`); `metadata` on `Task`/`Message`/`Artifact`; `SendMessageResponse` (`task`\|`message`) | Mixes v0.3 `TextPart`/`FilePart`/`DataPart` (`file_with_uri`, `file_with_bytes`, `mimeType`, `name`), marks v1.0 file fields unconfirmed, omits `metadata` & `SendMessageResponse` | Blocking (`B1`) |
| `AgentCard` well-known & required fields | `/.well-known/agent-card.json`; 8 required fields (`name`, `description`, `supportedInterfaces`, `version`, `capabilities`, `defaultInputModes`, `defaultOutputModes`, `skills`); `AgentCapabilities` (4 flags) | Well-known path, 8 required fields, 4 capability flags, JWS/JCS match (omits optional `AgentInterface.tenant`) | Verified (`S3` note on `tenant`) |
| Auth schemes | `securitySchemes` & `securityRequirements` (5 types: `apiKeySecurityScheme`, `httpAuthSecurityScheme`, `oauth2SecurityScheme`, `openIdConnectSecurityScheme`, `mtlsSecurityScheme`; OAuth flows + `pkceRequired`) | 5 scheme names and OAuth flows match (`APIKeySecurityScheme.location` omitted) | Verified (`S3` note on `location`) |

## Checks Performed

- `git diff 5b8b0388234dd741586780e2c0a07a52fd32663a aa88f45a219fe4c5135a86416e77557df311b817`: inspected the full 448-line addition of `docs/research/a2a-2026-12.md`.
- `test -f docs/research/a2a-2026-12.md && grep -c fetchedAt docs/research/a2a-2026-12.md`: passed (`69` matches).
- Primary A2A spec verification via `curl`:
  - `https://raw.githubusercontent.com/a2aproject/A2A/main/specification/a2a.proto` (812 lines; HTTP 200)
  - `https://a2a-protocol.org/latest/specification/` (HTTP 200)
  - `https://a2a-protocol.org/latest/spec/a2a.json` (1914 lines; HTTP 200)
  - `https://a2a-protocol.org/latest/whats-new-v1/` (HTTP 200)
  - `https://a2a-protocol.org/llms.txt` (HTTP 200)
  - `https://api.github.com/repos/a2aproject/A2A/releases?per_page=10` (`v1.0.1` published `2026-05-28T11:34:36Z`, `v1.0.0` published `2026-03-12T16:34:41Z`)
  - `https://raw.githubusercontent.com/a2aproject/A2A/main/GOVERNANCE.md` (HTTP 200, 9 TSC seats)
- Cited URL spot-checks via `curl` (20+ URLs tested):
  - HTTP 200: `a2a-protocol.org/latest/blog/...` (2026-03-12 and 2026-08-27), `geminicli.com/docs/core/remote-agents/`, `a2aproject.github.io/a2a-serve/guide/supported-agents/`, `workbuddy.ai/docs/cli/release-notes/v2.143.0`, `v2.145.0`, `v2.150.0`, `terminalblog.com/blog/qwen-code-v0-25-...`, `mindpattern.ai/s/2026-10-01-qwen-code-...`, `newreleases.io/project/github/QwenLM/qwen-code/...`, `getmaxim.ai/topics/a2a-specification`, `changegamer.ai/resources/a2a-protocol`, `a2a-wrapper.allsrc.dev/docs/reference/packages/a2a-copilot`, `a2a-wrapper.allsrc.dev/docs/reference/packages/a2a-opencode`, `plugin.dshx.dev/en/item/HanphoneJan/dsh-a2a/`, `pypi.org/project/codex-a2a/1.4.0/`, `pypi.org/project/opencode-a2a/0.5.1/`.
  - HTTP 404 / Not found: both `git.ostrn.org/OSRN/A2A/.../GOVERNANCE.md` mirror URLs.
- Local codebase and CLI verification for `agy`: inspected `src/agents.mjs:14`, `src/orca-deploy.mjs:6`, `src/fleetgeo.mjs:16`, and ran `agy --help`.
- Repository tests (`npm test`) and verdict JSON validation (`parseVerdict` from `src/review-verdict.mjs`): run after writing review artifacts.

## Unverified Areas

- PyPI pages (`https://pypi.org/project/codex-a2a/1.4.0/`, `https://pypi.org/project/opencode-a2a/0.5.1/`) returned an automated "Client Challenge" page over `curl` (HTTP 200), so their package body claims were not verified from PyPI directly.
- Non-checked secondary blog URLs in Sections 1–6 and 7 (`atlan.com`, `codilime.com`, `dev.to`, `rightshold.com`, `futureagi.com`, `tinyfish.ai`, `mnemoverse.com`, `blog.yeyupiaoling.cn`, `dsh.fish`, `layer3labs.io`, `dev.meta.ai`, `followagents.com`, `a2alinker.net`, `claudepluginhub.com`, `bankyblueprints.com`) were not individually fetched; protocol accuracy was verified directly against the primary A2A spec instead.
- No exhaustive search was performed to confirm absence of A2A support in `muse`, `omp`, or `agy` beyond inspecting `agy --help` and the cited `a2a-serve` page.
