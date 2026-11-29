# Independent review: cli-models-cache (claude `d47a19f` vs base `8ea59e4`)

- **Reviewer:** `opencode/glm-5.3-flash`
- **Task:** `cli-models-cache` (brief `tasks/claude-cli-models-cache.md`, committed on main)
- **Base:** `8ea59e4` (`review briefs: T32b live-env follow-up`)
- **Head:** `d47a19f` (`scan: help headings are never model ids; a cli-models cache from another parse mode is ignored`)
- **Verdict:** **ACCEPT** — both brief behaviors are implemented and tested: a line ending in `:` is never parsed as a model id, and a cached list written by a different parse mode is neither served fresh nor used as a failure fallback. Sync and async paths carry identical logic. No blocking or should-fix findings; three notes record accepted tradeoffs.
- Read-only review. Only the two report files were written. No implementation file touched, no server on 7317/7417, no external network.

## Context

Found live 2026-11-29: the pre-restart service line-parsed `codebuddy --help` and cached
`['Arguments:', 'Options:', 'Commands:']` for the 6 h TTL; `agent-project` then refused
codebuddy's real model `hy3`. The brief asks for two fixes in `src/scan.mjs`: help headings are
never model ids, and a cache from another parse mode is ignored. Files: `src/scan.mjs`,
`test/codebuddy-settings.test.mjs`.

## Scope and diff

- `git diff --numstat 8ea59e4 d47a19f` = **2 files, +35/−7**: `src/scan.mjs` (+14/−7) and
  `test/codebuddy-settings.test.mjs` (+21/−0). Both are in the brief's `Files:` allowlist; no
  other file is touched. `git diff --check` is clean.
- The change is three edits in `src/scan.mjs` plus one test:
  1. `parseModelLine` gains a `/:$/` guard (`src/scan.mjs:100-102`);
  2. both `cliModels` (`:125-127`) and `cliModelsAsync` (`:146-148`) compute `last` only when the
     cached `parse` mode matches `def.modelsParse`, gate the fresh-hit on `last.length`, and fall
     back to `last` on failure/empty;
  3. every cache write records `parse: def.modelsParse || 'lines'` (`:134`, `:157`).

## The lead's four checks

### 1. A line ending in `:` is dropped — could a real model id end with `:`? (N1)

`MODEL_ID = /^[A-Za-z0-9][\w.:@/-]*$/` (`src/scan.mjs:96`) allows a trailing `:`, so base
`parseModelLine` accepted `Options:` and `foo:` as ids — that is exactly the live bug mechanism.
I extracted the base function from `git show 8ea59e4:src/scan.mjs` and ran it: `'Options:' →
['Options:']`, `'foo:' → ['foo:']`. On head both return `[]`, while middle-colon ids still parse
(`'llama3:latest' → ['llama3:latest']`, `'vendor/model'` and `Name (id)` rows unaffected).

So yes, the guard narrows acceptance for a hypothetical id that *ends* with `:`. No known CLI
issues such ids: colon-bearing ids (ollama-style `llama3:latest`) put the colon mid-id, where it
still passes. A trailing colon is heading/punctuation-shaped, which is the incident. The
tradeoff is documented in the code comment. Note, not a defect.

### 2. A parse-mode mismatch is a miss AND not a fallback (correct)

`last = hit && (hit.parse || 'lines') === (def.modelsParse || 'lines') ? hit.models || [] : []`
(`:126`, `:147`). A `lines`-parsed heading list is not evidence for `supported-list` mode, and
serving it as a failure fallback would keep the poisoned list alive for another TTL — the test
asserts the fallback is `[]` (`test/codebuddy-settings.test.mjs:126`). Back-compat is right:
entries written before this change have no `parse`, default to `'lines'`, which matches
`parseModelListing`'s default parameter and invalidates exactly the contaminated codebuddy entry.
No cross-def leakage is possible: the cache is keyed by `def.id` and each def has one mode. A
grep shows `cli-models.json` is read/written only in `src/scan.mjs` (plus tests), so the new
`parse` field breaks no other consumer.

### 3. Behavior change: an empty cached list within TTL now re-runs the listing (N2)

Base returned `hit.models || []` immediately for any fresh hit, including an empty list. Head
gates on `last.length` (`:127`, `:148`), so an empty entry re-runs the listing and still returns
`last` (i.e. `[]`) if it fails. This is nearly unobservable: **neither version ever writes an
empty list** — the write happens only after `models.length` is truthy (`:133-134`, `:154-157`) —
so an empty entry is reachable only from a foreign or hand-edited cache file. Worst case is one
extra listing (5 s timeout) per call for a CLI that persistently returns empty output, with no
cache write loop. Acceptable.

### 4. Async and sync paths identical (verified line by line)

`cliModels` (`:125-136`) and `cliModelsAsync` (`:146-160`) compute `last` identically, gate the
fresh hit identically, `return last` on failure/empty identically, and record `parse`
identically. The only structural difference — the async path re-reads the cache file before
writing (`:156`) — is pre-existing concurrency protection, untouched by this diff.

## Checks performed

- `git diff 8ea59e4 d47a19f` inspected in full: scope matches the brief's `Files:` allowlist; no
  unrelated edits, no deleted tests, no `.skip`/`.todo` added.
- `node --test test/codebuddy-settings.test.mjs` → **7 tests, 7 pass, 0 fail** (35.8 s).
- `npm test` → **1495 tests, 1495 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo** (exit 0) —
  matches the implementer's reported 1495/1495.
- Empirical parse check on head (`node --input-type=module`, head `src/scan.mjs`): `'Options:'`,
  `'Commands:'`, `'Arguments:'`, `'Models:'` → `[]`; `'llama3:latest'`, `'vendor/model'`,
  `'Qwen4-Max (qmodel_latest)'` still parse.
- Empirical parse check on base logic (extracted `parseModelLine` + `MODEL_ID` from
  `8ea59e4:src/scan.mjs`): `'Options:'` and `'foo:'` were accepted as ids — confirms the bug
  mechanism the brief describes.
- Line-by-line sync/async comparison of the changed blocks (identical; see check 4 above).
- Cache-file consumer survey: grep for `cli-models.json` across the repo — only `src/scan.mjs`
  and tests read/write it; the `parse` field addition breaks no reader.
- Pre-existing cache tests (`test/scan-cli-models.test.mjs`, `test/scan-async.test.mjs`) use defs
  without `modelsParse`, so mode matching preserves their expectations; all pass under `npm test`.
- The new test covers both behaviors: heading rejection, mode-mismatch re-list, `parse`
  recorded on disk, and no cross-mode fallback on a failed listing.

## Areas not verified

- Real codebuddy 2.187.0 `--help` output: the binary is not available here; I relied on the
  brief's incident description and the test's simulated help text.
- Whether any real CLI issues model ids ending in `:` — no external network; judged by regex
  analysis and known id shapes (see N1).
- `parseModelListing`'s `Currently supported:` marker regex against a live binary (pre-existing,
  unchanged by this diff, out of scope).
- Cross-process races on `cli-models.json` (pre-existing, out of scope, noted by earlier reviews).
