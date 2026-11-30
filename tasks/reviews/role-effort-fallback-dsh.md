# Independent review: role-effort-fallback r8 (R1a–R6)

- **Reviewer:** `dsh/deepseek-flash` (RV1)
- **Task:** `role-effort-fallback`, plan revision 8, `tasks/role-effort-fallback.plan.json`
- **Base:** `4e51eba` (`main`, "add .clinerules")
- **Head:** `0d7d44e` ("log: R6 sent back once, then merged into integration branch")
- **Diff:** `git diff 4e51eba 0d7d44e` = **23 files, +1945/−101**
- **Verdict:** **REJECT** — the feature works on the checked normal paths and the plan's acceptance criteria pass, but the Hermes config writer corrupts a valid `~/.hermes/config.yaml` (invalid YAML, `ok: true`) when an existing `fallback_providers` block contains a blank line or a column-0 comment between entries. One blocking finding (B1), one should-fix (S1), two notes (S2, N1).

Read-only review. Only `tasks/reviews/role-effort-fallback-dsh.md` and `tasks/reviews/role-effort-fallback-dsh.verdict.json` were written. No implementation or test file was touched, no server was started on 7317/7417, no external network was used, and every hostile-input probe ran on a **temp copy** of `~/.hermes/config.yaml` / `~/.claude/settings.json`; the live `~/.claude`, `~/.hermes` and provider vault were never written. The independent RV2 report was not read.

## Scope and what changed

The diff implements the plan's six tasks:

| Task | Change | Review result |
|---|---|---|
| R1a | `src/role-config.mjs`: `fallback` is an ordered `{provider, model}[]`, max 3, deduped, never the primary; legacy strings load as the role's provider | Pass |
| R1b | New `src/role-capabilities.mjs`: effort values from R0; non-covered models get `null` + reason | Pass |
| R1c | `src/server.mjs`: `GET /api/roles/capabilities` (unknown role 400, token required) | Pass |
| R2a | `src/role-apply.mjs`: `writeClaudeRole` writes model/effortLevel/fallbackModel; backup 600; Anthropic-only fallback refused before write | Pass, with N1 |
| R2b | `src/role-apply.mjs`: `writeHermesModel` line-based edit of model/effort/fallback; SAFE_VALUE; verified fallback providers | **B1** and S2 |
| R3 | `src/mai-decision.mjs` + `src/assessor.mjs`: role deployment, timeout, ordered fallback, usage lines | Pass |
| R4 | `src/review-gate.mjs`: reviewer walks primary then fallback, skips implementer | Pass |
| R5a/R5b | `src/role-validate.mjs` + server: effort/fallback check, orchestrator Anthropic-only, 400 blocked path | Pass, with S1 |
| R6 | `public/roles.js`: effort select + ordered fallback picker, fixed fallback, capability refetch, no free text | Pass |

I also read the plan, `tasks/role-effort-fallback.R0.md`, the R4/R6 briefs, and AGENTS.md § "Current direction" (karpathy-guidelines: think before coding, simplicity first, surgical changes, goal-driven verification). No changed line adds a dependency, a secret, or a server. `data/roles.json` is unchanged in the diff.

## Verification performed

| Check | Result |
|---|---|
| `npm test` (full suite at head) | **pass** — `1..1538`, `# tests 1541`, `# pass 1541`, `# fail 0`, `# cancelled 0`, `# skipped 0`, `# todo 0`, exit 0 (~29 s) |
| Focused `node --test` on role-config, role-capabilities, role-apply, role-validate, roles-routes, roles-ui, review-gate, review-policy, mai-decision | **pass** — `1..153`, `# tests 153`, `# pass 153`, `# fail 0` |
| `node --check` on every changed JS file (`role-apply`, `role-validate`, `role-capabilities`, `role-config`, `server`, `mai-decision`, `assessor`, `review-gate`, `public/roles.js`) | **pass** (exit 0 each) |
| `git diff --check 4e51eba 0d7d44e` | **clean** |
| `writeClaudeRole` on a temp copy of the live `settings.json` | Model/effort/fallback written; every other key (`env`, `permissions`, `hooks`, …) kept; null effort kept the stored `effortLevel`; `[]` deleted `fallbackModel`; non-Anthropic object fallback refused with the file byte-identical; backup `0600` |
| `writeHermesModel` on a temp copy of the live `config.yaml` (no active `fallback_providers`; `agent.reasoning_effort` at 2 spaces, line 1013) | Operator selection (`openrouter` primary + 3 fallbacks) and a `deepseek` primary + `effort: max` applied cleanly: only the two model lines changed, one `reasoning_effort` line, no duplicate top-level keys, no key/base_url written, readback matched |
| `writeHermesModel` hostile values | Rejected `"x\n  evil: 1"`, `"a: b"`, `"#c"`, quotes, backslash, tab, leading `-`, and `"high # x"` before any write; unverified fallback provider (`azure-openai`) refused; dict-form `reasoning_effort` refused; missing `agent:` block refused with the file unchanged |
| `writeHermesModel` block replacement | Banner comment at column 0 followed by the next key survives; `fallback_providers` replaced/removed without eating the next key; **blank line or column-0 comment *inside* the list corrupts the file (B1)** |
| `/api/roles/apply` blocked path | Route test asserts 400 with `blocked:true` and the settings file unchanged for non-Anthropic orchestrator, bad effort, bad fallback provider/model, fixed JEV fallback and >3 fallbacks; orchestration check order confirmed in `src/server.mjs:796-801` |
| `GET /api/roles/capabilities` | Route test: orchestrator effort list, Hermes/OpenRouter reason, unknown role 400, no token 401 |
| R6 UI | VM harness: no free-text effort/fallback inputs; null effort shows `effortReason`; `fixed` shows read-only "Falls back to MS Decision" and `cfg()` emits no fallback; provider/model change refetches only that card; reorder/remove/max 3 preserve provider+order; Save before capabilities load preserves stored values; "Test and Test all never save or apply" still passes |
| R3/R4 logic | `assessMai` sends `decision-1.1` for unset/`Decision-1.1`, honors `timeoutMs`, walks fallbacks in order, skips `no_api_key`, logs fallback attempts without a key; `reviewersFor` primary→fallback order, implementer skipped, lane provider compared only when present |
| Operator catalog entries | `openrouter` lists `google/gemini-3.1-flash-lite`, `google/gemini-2.5-flash`, `z-ai/glm-5.1`; `deepseek` lists `deepseek-v4-pro`; the orchestrator's `claude-opus-5-5` is in the `anthropic` row |

### Adversarial probe that produced B1

Temp copy only: a config with a **valid** `fallback_providers` list whose two entries are separated by one blank line (also reproduced with a column-0 comment between entries). `writeHermesModel` → `{ok:true}`. PyYAML parses the file before Apply and **fails** after:

```text
before PARSE OK; fallback_providers= [{'provider': 'deepseek', ...}, {'provider': 'openrouter', ...}]
after  PARSE FAIL: ParserError while parsing a block mapping; line 8, column 3 expected <block end>, but found '-' (line 12, column 3)
```

The emitted file leaves the second old entry as an orphan indented under `agent:`, then appends a new clean `fallback_providers:`. The file no longer parses as YAML, so Hermes cannot load it. The same happens for a blank line immediately after the `fallback_providers:` key.

## Findings

### B1 — blank line or column-0 comment inside an existing `fallback_providers` list corrupts config.yaml (blocking)

**File:** `src/role-apply.mjs:119` (with `:105`, `:110`, `:120`)

`writeHermesModel` decides the existing block is over on any line that is not `/^(\s+\S|-)/`, so a blank line (or a column-0 comment) between list entries ends `inFallback`, leaves that line and the remaining entries in `out`, and then appends a fresh `fallback_providers:` block. Blank lines and comments are legal YAML inside a sequence, so the input is valid; the output is not.

Concrete scenario: `~/.hermes/config.yaml` currently has `fallback_providers:` with entries `deepseek/deepseek-chat` and `openrouter/z-ai/glm-5` separated by a blank line (an operator- or formatter-added blank line; comments between entries behave the same). In Settings, Apply `hermes` = `deepseek/deepseek-v4-pro` with fallback `deepseek/deepseek-flash`. `writeHermesModel` returns `ok:true`, creates a 600 backup, and writes:

```yaml
agent:
  max_turns: 500
  reasoning_effort: "medium"


  - provider: "openrouter"
    model: "z-ai/glm-5"
...
fallback_providers:
  - provider: "deepseek"
    model: "deepseek-flash"
```

The orphan `- provider` lines make the whole file invalid YAML (PyYAML: "expected <block end>, but found '-'"). Hermes then fails to read its config; the Apply reported success. This is worse than the documented follow-ups because it is silent corruption of a valid file, not a naming collision or an unverified provider name.

Suggested fix: do not end the replaced block at a blank/comment line. Look ahead while in `fallback_providers`: collect blank/comment lines, and end the block only at the next top-level key. If the buffered lines are followed by another list item/indented continuation they were inside the list (drop them with it); if the next line is a top-level key, re-emit the buffered comments/blank lines before it so the banner-after-list case still survives. Add a regression test that parses the result (or at least asserts no orphan `  - ` line and one `fallback_providers:` key) for a list with a blank line and for a column-0 comment between entries.

### S1 — a malformed fallback entry is silently dropped, so Apply returns 200 and deletes the stored fallback (should-fix)

**File:** `src/role-validate.mjs:78` (drop happens in `src/role-config.mjs:40` via `fallbackList`)

`validateEffortAndFallback` passes the raw list through `fallbackList`, which skips an entry whose `model` is empty or contains whitespace (`modelId`). The entry never reaches the "provider/model is not registered" loop, so no error is produced and the normalized `fallback` is `[]`. The `/api/roles/apply` route then calls `applyRole` with `fallback: []`, and `writeClaudeRole` deletes the existing `fallbackModel` (or `writeHermesModel` removes `fallback_providers`).

Concrete scenario (reproduced against a temp `settings.json`): settings has `"fallbackModel": ["claude-sonnet-5-5"]`; `POST /api/roles/apply` with `{roleId:"orchestrator", provider:"anthropic", model:"claude-opus-5-5", fallback:[{provider:"anthropic", model:"bad model"}]}`. `validateRoleAssignment` returns `{ok:true, fallback:[]}` and the write removes `fallbackModel`, returning 200. R5a says "each failing value is named in the result" and the blocked path must write nothing; a model with a space is such a failing value, but it is dropped instead of named. The UI's selects cannot currently produce it, so this is an API/hand-crafted-payload hole, not a normal UI path, hence should-fix rather than blocking.

Suggested fix: reject a non-array `fallback`, and reject an entry with a non-string/empty/whitespace `model` (or a missing provider) with a named error instead of dropping it; keep `fallbackList` normalization for stored config, where dropping is acceptable. Add a route test asserting 400 and byte-identical settings/config for this payload.

### S2 — writeHermesModel throws on a null/undefined fallback entry (note)

**File:** `src/role-apply.mjs:102` (values/foreign checks)

`const foreign = (fb || []).filter((f) => !HERMES_PROVIDERS.includes(f.provider))` dereferences every element. A direct call `writeHermesModel({provider:"deepseek", model:"deepseek-flash", fallback:[null]}, {home})` throws `TypeError: Cannot read properties of null (reading 'provider')` instead of returning `{ok:false}`; an entry `{provider:"deepseek"}` without `model` would be written as `model: "undefined"`. Not reachable from `/api/roles/apply` because `validateEffortAndFallback` normalizes first, but `writeHermesModel` is an exported API and the task's hostile-input brief targets it. Guard `null`/missing fields and return a clean error before the write.

### N1 — writeClaudeRole's Anthropic-only check only covers object fallbacks with a provider (note)

**File:** `src/role-apply.mjs:39`

The filter `f && typeof f === "object" && f.provider && f.provider !== "anthropic"` lets a string entry through; `writeClaudeRole({model:"claude-opus-5-5", fallback:["gpt-6.1-sol"]}, {home})` writes `fallbackModel: ["gpt-6.1-sol"]`. The server route converts strings to `{provider: <primary>}` and then the registry check rejects a non-Anthropic id, so this is not reachable from `/api/roles/apply`; it matters for direct callers and for the function's own documented contract ("Fallbacks must be Anthropic models"). Reject string entries or document/validate that only normalized `{provider, model}` input is accepted.

## Known follow-ups re-checked (not new findings)

The task said to note these only if they are worse than described; I found them as described, so they are not verdict findings:

- **F2 backupFile millisecond collision** — confirmed: two writes to the same file in the same millisecond share one backup name. The new tests acknowledge this and only assert `>=1` backup with mode 600.
- **F3 Hermes PRIMARY provider not checked** — confirmed: `writeHermesModel({provider:"listed", model:"dep-a"})` writes `provider: "listed"` (the route accepts it as a registered provider). The fallback providers are guarded; the primary is not, as logged.
- **F1 JEV request format** — untouched by this diff; no new evidence.

## Areas not verified

- I did **not** run Apply against the real `~/.claude/settings.json` or `~/.hermes/config.yaml`; all writes were to temp homes. The live files were only read to shape the probes.
- I did not execute the installed Claude Code 2.1.332 or Hermes runtime; R0's recorded schema/plugin evidence is the basis for the capability lists, not a fresh live-schema check.
- The dashboard was exercised through the repo's VM harness, not a real browser; CSS/layout and real `/api/roles` network behaviour were not rendered.
- Azure Decision deployment-name casing is only verified for the `decision-1.1` / `Decision-1.1` mapping in code; other deployment casings were not tested against Azure.
- The full `npm test` suite uses temp state/env overrides; it does not prove live provider behaviour.
- The independent RV2 (`codebuddy`) report was deliberately not read.

## Checks (summary)

- `npm test` → 1541/1541 pass, 0 fail, exit 0.
- Focused `node --test` on the nine role/reviewer/decision test files → 153/153 pass.
- `node --check` on nine changed JS files → pass; `git diff --check` clean.
- Read the full diff of the eight production files and `public/roles.js`, plus the plan, R0, R4/R6 briefs, AGENTS.md "Current direction", `src/review-policy.mjs`, `src/backup.mjs`, and the live provider registry entries used by the operator selection.
- Hostile-input probes on temp copies: YAML injection, dict effort, missing agent block, unverified fallback provider, blank/comment-inside-list (B1), malformed fallback entry (S1), null fallback entry (S2), string fallback (N1), orchestrator non-Anthropic fallback, null/empty effort, `[]` fallback, backup mode.
- Route-level checks: blocked Apply writes nothing, capabilities 400/401, saved effort/fallback fallback path, Hermes/runtime apply paths.
