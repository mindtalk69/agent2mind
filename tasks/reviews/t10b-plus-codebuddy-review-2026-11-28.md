# T10b-plus independent review — codebuddy/hy3

- **Task:** T10b-plus — future-dated credit cache, OpenRouter 402, abortable OpenRouter credits fetch
- **Brief:** `tasks/T10b-plus.task.json` (on head f7a0574)
- **Base:** `a48c1f0` **Head:** `f7a0574` (single commit `fix(credit): T10b+ ...`)
- **Reviewer:** codebuddy/hy3 (separate reviewer lane; implementer was the orchestrator/Claude)
- **Standards:** brief acceptance criteria, AGENTS.md rule 10, `.agents/skills/karpathy-guidelines/SKILL.md`
- **Verdict: ACCEPT** (no blocking findings)

## Scope / diff

`git diff a48c1f0 f7a0574` — 5 files, +108/-6:

| File | Change |
|---|---|
| `src/openrouter.mjs` | `refreshCredits()` → `refreshCredits({timeoutMs=15000, fetchImpl=globalThis.fetch}={})`; fetch gets `AbortSignal.timeout`, errors classified (`timeout`/`network`), HTTP 402 → `payment-required` |
| `src/provider-credit.mjs` | default `openrouter` wrapper forwards opts; `openrouter({ timeoutMs })`; `readProviderCredits` rejects future-dated caches |
| `test/openrouter-credits.test.mjs` | new: 402 mapping, abort/timeout, no key in results |
| `test/provider-credit.test.mjs` | new: future-dated cache, 402 → empty, timeout forwarded |
| `tasks/T10b-plus.task.json` | new brief with `orchestratorException` block |

All changed files are inside the brief's `files` allowlist. No implementation file outside scope was touched by this review.

## Acceptance criteria (brief)

1. **Future-dated cache is stale** — `src/provider-credit.mjs:97` adds `now - at >= 0`, so a cache from the future (`now - at < 0`) falls through to the stale branch (`status: 'unknown'`, `error: stale cache from ...`), same as one older than 24h. Covered by `test/provider-credit.test.mjs:130-138` (1h in the future → `unknown`; at `now` → `ok`). **Pass.**
2. **OpenRouter 402 → `payment-required` → `empty`** — `src/openrouter.mjs:75` maps 402; `openrouterCredit` (`src/provider-credit.mjs:63`) propagates the error and `statusFor` (`:25`, pre-existing in base) maps it to `empty`. Covered by both new tests. **Pass.**
3. **Abortable OpenRouter fetch / no late cache write (r2 N1)** — `src/openrouter.mjs:66-83` passes `AbortSignal.timeout(timeoutMs)` to the request, catches abort/network failures and returns before `fs.writeFileSync(CREDITS_CACHE, ...)` at `:82`; `src/provider-credit.mjs:80` calls `openrouter({ timeoutMs })`. A timed-out request therefore aborts the underlying fetch and writes neither `data/openrouter-credits.json` nor a fresh provider-credits entry. Covered by `test/openrouter-credits.test.mjs:12-19` (signal aborted, `error:'timeout'`) and `test/provider-credit.test.mjs:140-151`. **Pass.**
4. **Key never returned or written; npm test green** — success/error objects expose only `source` (env-var name or path), never the key value; the key is used solely in the outbound `authorization` header. Tests assert `JSON.stringify(...)` and raw cache files do not contain the key. `npm test` green (counts below). **Pass.**

## Lead-note checks

- **refreshCredits signature compatibility with server.mjs callers** — new signature has `= {}` default, so no-arg calls still work: `src/server.mjs:1134` (`OR.refreshCredits().catch(...)`), `:1140` (`Promise.allSettled([...])`), `:1447-1448` (function reference `fn()`). The `provider-credit.mjs:74` wrapper passes `{timeoutMs}` and is compatible. All call sites verified; no signature break.
- **Key in results** — verified absent in `refreshCredits` return shape, in error returns, and in `CREDITS_CACHE`/provider-credits JSON (fingerprint/path only).
- **Timed-out request no longer writes openrouter credits cache** — write is gated behind a successful `res.json()`; abort/network failure returns early. Verified in code; see B2 for a nonblocking robustness note about the body-read path.
- **Orchestrator exception** — brief records `taskId`, reason (secrets handling reserved for orchestrator), alternatives (codex/dsh capable but key-handling not delegated), files, acceptance, limits, verification, two-reviewer requirement. Well-formed and consistent with the T10b exception. (Whether the backend actually recorded/accepted this exception is out of the diff; see Unverified.)

## Findings

### B1 — note — `src/provider-credit.mjs:77`

Stale comment: `// openrouter.mjs has no timeout of its own: bound it here so a hung endpoint cannot stall the audit.` is now false — this same diff adds `AbortSignal.timeout` inside `refreshCredits`. The `Promise.race` guard is still useful (defensive against custom/injected `openrouter` implementations that ignore `timeoutMs`), but the comment should be updated to reflect that the default path is now self-aborting and the race is a backstop. Documentation-only; no behavior impact. Concrete scenario: a future maintainer reads the comment, concludes OR has no timeout, and removes the now-redundant-looking race, breaking the timeout contract for injected/mocked `openrouter` functions.

### B2 — note — `src/openrouter.mjs:76`

`const d = (await res.json()).data || {}` sits outside the `try/catch` that classifies failures at `:70-74`. If the endpoint sends headers (200) but the response body stalls, `AbortSignal.timeout` aborts the request and `res.json()` rejects with `AbortError`; that rejection escapes `refreshCredits` instead of becoming `{ ok:false, error:'timeout' }`. It does **not** break the acceptance criterion: `refreshProviderCredits` catches it via `Promise.race`/`catch` (`src/provider-credit.mjs:80`) and reclassifies it as `timeout`, no cache write occurs, and the three `server.mjs` callers all catch/absorb rejections. Nonblocking consistency note — consider moving the body read into the guarded block so direct callers also get the documented error object.

## Karpathy-guidelines assessment

- **Think before coding:** brief states the three r2 notes and the exact fixes; assumptions (402 semantics, future cache, abort) are explicit. Pass.
- **Simplicity first:** minimal edits (one signal option, one timeout param, one date predicate); no speculative features. Pass.
- **Surgical changes:** only the necessary lines changed; files stay within allowlist. One stale comment left behind (B1). Mostly pass.
- **Goal-driven execution with verify step:** one regression test per fix; both verify commands run green. Pass.

## Checks performed

- `git diff a48c1f0 f7a0574` inspected in full; base versions of `statusFor`/`refreshCredits` confirmed via `git show`.
- Brief, AGENTS.md rule 10, and karpathy SKILL.md read.
- `node --test test/provider-credit.test.mjs test/openrouter-credits.test.mjs`: **13 tests, 13 pass, 0 fail** (brief verify step 1).
- `npm test`: **1275 tests, 1275 pass, 0 fail** (~57s) (brief verify step 2). No lint script exists in `package.json` (only `npm test`).
- All `refreshCredits` call sites located via grep and checked for signature compatibility.
- Key-absence and no-late-cache-write verified by code inspection plus the new tests.

## Unverified / limitations

- No live OpenRouter or DeepSeek endpoint was contacted (no external network per task constraints); abort, 402 and timeout behavior are verified only with injected `fetchImpl` mocks.
- Real `AbortSignal.timeout` behavior on a stalled undici body stream was not exercised against a real server (tests simulate by throwing `signal.reason`). Relates to B2.
- The orchestrator-exception decision was reviewed only as the self-declared block in the brief; the backend `src/delegation.mjs` decision log was not inspected.
- Future-dated-cache handling was checked with synthetic `now`, not a real skewed system clock.
