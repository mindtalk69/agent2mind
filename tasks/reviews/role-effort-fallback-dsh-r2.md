# Independent re-review: role-effort-fallback RV1 r2 (fix f40245f)

- **Reviewer:** `dsh/deepseek-flash` (RV1 r2)
- **Task:** `role-effort-fallback-r2` (RV1 r2), base `0d7d44e` → head `f40245f`
- **Diff:** `git diff 0d7d44e f40245f` = 10 files, +170/−10. Production: `src/role-apply.mjs`, `src/role-validate.mjs`, `src/role-capabilities.mjs`. Tests: `test/role-apply.test.mjs`, `test/role-validate.test.mjs`, `test/role-capabilities.test.mjs`. The rest is the plan, routing log and the two RV1 reports.
- **Verdict:** **ACCEPT** — B1, S1 and S2 are closed on the checked paths, with regression tests and independent probes; the capability change is correct. N1 was deliberately left as follow-up F7 and is not reachable from `/api/roles/apply`. One **new non-blocking should-fix** was found in the same held-line logic: a top-level key that `isTop` does not recognise (a quoted or digit-initial key) is swallowed as if it were a comment when it follows the replaced `fallback_providers` block.

Read-only review. Only `tasks/reviews/role-effort-fallback-dsh-r2.md` and `tasks/reviews/role-effort-fallback-dsh-r2.verdict.json` were written. No implementation or test file was touched, no server was started on 7317/7417, no external network was used, and every probe ran on a temporary home. The live `~/.hermes/config.yaml` was **read only** to shape two temp-copy probes; `~/.claude`, `~/.hermes` and the provider vault were never written. The independent RV2 (`codebuddy`) report was not read.

## Closure of the RV1 findings

| Finding | Status | Evidence |
|---|---|---|
| **B1** — blank line / column-0 comment inside `fallback_providers` corrupts config.yaml | **Closed** | The replaced block now runs to the next top-level key (`src/role-apply.mjs:111-126`); list lines are dropped and blanks/comments are held until a list line clears them or a top-level key (or EOF) flushes them. Every B1 probe below parses with PyYAML after Apply and keeps the next key. The new test `hermes: a blank line or comment inside an old fallback_providers list does not orphan entries (RV B1)` covers a blank line plus a comment between entries, a banner before the next key, and removal at EOF. |
| **S1** — malformed fallback entry silently dropped, Apply returns 200 and deletes the stored fallback | **Closed** | `validateEffortAndFallback` now names every malformed entry (`src/role-validate.mjs:78-82`). Route probe: malformed entries (space in model, empty model, `null`, missing model, second entry malformed) all return **400 `blocked:true`** with `fallback entry N: model must be a non-empty id without spaces`, and `settings.json` is byte-identical; a valid fallback still returns 200 and writes it. Non-array fallback still returns `fallback must be a list`. New test covers string/empty/`null`/missing/whitespace models. |
| **S2** — `writeHermesModel` throws on a null/undefined fallback entry | **Closed** | `src/role-apply.mjs:99` refuses `null`, missing model, empty model and non-object entries before any values/foreign access: `{ok:false, error:"every fallback entry needs a model"}`, no throw, file byte-identical. Valid string fallbacks still work. New test covers `[null]` and `[{provider:'deepseek'}]`. |
| **N1** — `writeClaudeRole` string fallback skips the Anthropic-only check | **Not re-raised** (follow-up F7) | The route passes `v.fallback` from `fallbackList`, which always yields `{provider, model}` objects (`src/server.mjs:799-805`), so the direct-call string gap is not reachable from `/api/roles/apply`. F7 remains `proposed` in `tasks/role-effort-fallback.plan.json`. |
| **N3 / capability** — any `deepseek-v*` was treated as thinking-capable | **Fixed** | `src/role-capabilities.mjs:15-16` now requires a numeric major version ≥ 4. Probe: `deepseek-flash`, `deepseek-v4-pro`, `deepseek-v4.1`, `deepseek-v10`, `DEEPSEEK-V5` → effort list; `deepseek-v3`, `deepseek-vl2`, `deepseek-v`, `deepseek-v2.5` → `null`. New test covers it. |

## New finding

### S3 — a top-level key that `isTop` does not match is swallowed after the replaced block (should-fix)

**File:** `src/role-apply.mjs:123` (with `isTop` at `:65` and the held flush at `:111-112`)

The new rule is "the replaced block runs to the next top-level key", but the code only recognises a top-level key through `isTop = /^[A-Za-z_]/`. A valid YAML top-level key that starts with a quote or a digit is therefore not a top-level key to this loop: while `inFallback` it falls into `held.push(line)` (`:125`), and the first indented child line matches `/^(\s+\S|-)/` (`:124`), which clears `held` and drops the key line too. The child is dropped as a list continuation, and the key is lost with it. The write still returns `ok:true` and the remaining file still parses, so the loss is silent.

**Concrete scenario (reproduced on a temp config):**

```yaml
model:
  default: "deepseek-chat"
  provider: "deepseek"
fallback_providers:
  - provider: "deepseek"
    model: "deepseek-chat"
"gateway":
  port: 7317
```

`writeHermesModel({provider:"deepseek", model:"deepseek-v4-pro", fallback:[{provider:"deepseek", model:"deepseek-flash"}]}, {home})` → `ok:true`; PyYAML parses the before file with keys `model, fallback_providers, gateway`, and the after file with keys `model, fallback_providers` only. The `"gateway"` key and its `port: 7317` are gone. The same happens with `fallback: []` (removal). Digit-initial keys such as `1password:` behave the same way; the class is "any top-level key not matched by `/^[A-Za-z_]/`".

**Impact:** silent deletion of valid config content in a high-impact file, but not reachable from the current Hermes config: all 29 top-level keys in the live `~/.hermes/config.yaml` are plain `[A-Za-z_]` keys, and Hermes' own writer emits plain keys. This is why it is should-fix rather than blocking. It does not reopen B1: the blank/comment cases that B1 named are fixed and parse cleanly. Suggested fix: treat a column-0 line that is neither blank, a `#` comment, nor a `-` list marker as a top-level boundary (or extend `isTop` to quoted/digit keys), or add a probe for a quoted key to the B1 regression test.

## Verification performed

| Check | Result |
|---|---|
| `npm test` (full suite at head) | **pass** — `1..1542`, `# tests 1545`, `# pass 1545`, `# fail 0`, `# cancelled 0`, `# skipped 0`, `# todo 0`, exit 0 (~28 s) |
| Focused `node --test test/role-apply.test.mjs test/role-validate.test.mjs test/role-capabilities.test.mjs test/roles-routes.test.mjs` | **pass** — 31/31, 0 fail |
| `node --check` on `src/role-apply.mjs`, `src/role-validate.mjs`, `src/role-capabilities.mjs` | **pass** (exit 0 each) |
| `git diff --check 0d7d44e f40245f` | **clean** |
| `git diff f40245f HEAD -- src test public` | **empty** — the worktree code is exactly f40245f; only task/report files differ, so the suite result is the head's result |
| B1 reproduction: blank line between entries, column-0 comment between entries, blank immediately after `fallback_providers:` | **closed** — `writeHermesModel` `ok:true`; PyYAML parses before and after; exactly one `fallback_providers:`; no orphan `- provider` lines; readback is the new single fallback |
| B1 variants: list at EOF (replace and remove), comment banner directly before the next key, blank+banner before the next key, CRLF input, no trailing newline | **closed** — all parse after; the banner and next key survive; removal leaves the next key and the held banner; CRLF input is normalised to LF as before and parses |
| B1 on a temp copy of the live config with an injected middle `fallback_providers` (blank + comment between entries) | **closed** — replace: old entries removed, `gateway` kept, new list at EOF; remove: list gone, `gateway` kept; PyYAML parses both |
| New finding probe: `"gateway":` (quoted key) and `1password:` after the replaced block, with and without an indented child | **reproduced** — the key and its indented child are deleted for replace and removal; the file still parses |
| S1 route probe (temporary registry/server on an ephemeral loopback port, token set) | **closed** — five malformed-entry variants return 400 `blocked:true` with `fallback entry N: model must be a non-empty id without spaces`, `settings.json` SHA-256 unchanged; non-array returns `fallback must be a list`, unchanged; a valid fallback returns 200 and writes `["claude-sonnet-5-5"]` |
| S2 direct probe | **closed** — `[null]`, `[{provider:'deepseek'}]`, `[{provider:'deepseek',model:''}]`, `[42]` and `['']` all return `{ok:false, error:"every fallback entry needs a model"}` with no throw and the file unchanged; `['deepseek-flash']` still writes |
| Capability probe | **correct** — v4+ and `deepseek-flash` get effort; v2/v3/vl2, bare `deepseek-v` and `deepseek-v2.5` get `null` |
| Live config shape | read-only: 29 top-level keys, all plain; temp copies with `effort:"high"` + fallback add/remove/keep parse with PyYAML and change only `model.default`, `agent.reasoning_effort` and the fallback block |

## Areas not verified

- No Apply was run against the real `~/.claude/settings.json` or `~/.hermes/config.yaml`; all writes were to temporary homes. The live config was only read and copied.
- The installed Hermes runtime was not executed; the capability lists still rest on R0's recorded schema evidence. The new `v>=4` rule is a code-level correctness check, not a live plugin probe.
- The dashboard was not exercised in this round (the UI is unchanged by f40245f); CSS/layout and live network behaviour were not rendered.
- The quoted/digit-key regression was reproduced on synthetic temp configs, not on a real Hermes config (none exists with that shape); its real-world reachability is therefore inferred from the fixed Hermes schema, not observed.
- The full `npm test` suite uses temp state/env overrides and does not prove live provider behaviour.
- The independent RV2 (`codebuddy`) report was deliberately not read.

## Checks (summary)

- Reviewed the full `0d7d44e..f40245f` diff, the new tests, `src/role-config.mjs` (`fallbackList`), `src/server.mjs:787-833` (Apply/capabilities route), and the current plan follow-ups F1-F7.
- Confirmed B1, S1 and S2 closed with independent probes on temporary homes; confirmed N1/F7 is not reachable from the route; confirmed the N3 capability fix.
- Found one new non-blocking should-fix (quoted/digit-initial top-level key swallowed after the replaced block) in the same held-line logic.
