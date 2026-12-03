# Independent review: credit-classifier-precise (codex `39bc5d2` vs base `926cd3e`)

- **Reviewer:** `dsh/deepseek-flash` (review & second opinion lane)
- **Task:** `credit-classifier-precise` — briefs `tasks/credit-classifier-precise.md` (CR1b) and
  `tasks/credit-classifier-precise-fix.md` (fixture-only fix round)
- **Base:** `926cd3e` (`brief: CR1b precise credits classifier; cooldown default in ASSESSMENT_DEFAULTS`)
- **Head:** `39bc5d2` (`agent(codex): agent/codex/credit-classifier-precise-fix-r386960cd0c0e2fa3`)
- **Verdict:** **ACCEPT** — the two CR1b follow-ups are implemented: a credits class now needs a
  provider-shaped signal (bare `402` and bare `billing` no longer match), test-output credit
  mentions are downgraded to `task` when failing tests are present, and
  `ASSESSMENT_DEFAULTS.creditCooldownHours: 6` is the advertised default (override still works).
  Every real provider message named by the review scope still classifies `credits`; the new
  regression tests fail on base; `npm test` is 1712/1712. No blocking findings. Two `should-fix`
  gaps and one note record narrower false-negative/false-positive edges.
- Read-only review. Only the two report files were written. No implementation or test file was
  changed, no server was started, no external network was used, and the temporary `git archive`
  trees used for head/base test runs were removed afterwards.

## Context

CR1 (merged `6bbd1ee`) marks a lane dry for 6 h after a `credits` failure. Prior reviews raised:

- **dsh A6:** the credits regex matched bare `402` and `billing` anywhere in the 200 KB log tail,
  so a failing test/review log mentioning them excluded a healthy agent for 6 h.
- **dsh A5 / muse B1:** the 6-hour default lived only in `creditFailureCapacity`'s parameter and
  was not visible in `ASSESSMENT_DEFAULTS`.

Live evidence in the review brief: on 2026-12-03 a kimi review run was classified `credits` from
the word "billing" (signal `billing`) and kimi was marked dry for 6 h. The exact `kimi` log/state
was not available in this checkout (see *Not verified*); the equivalent text was probed directly.

## Scope and diff

`git diff --stat 926cd3e 39bc5d2` = **5 files, +54/−8**:

| File | Change |
|---|---|
| `src/delegation.mjs` | credits rule tightened; `TEST_OUTPUT_RULE` added; `task` computed before the rule loop; test-output guard for credits |
| `src/assessment.mjs` | `creditCooldownHours: 6` added to `ASSESSMENT_DEFAULTS` |
| `test/delegation.test.mjs` | 3 new classifier tests (+33) |
| `test/assessment-recovery-budget.test.mjs` | default/override coverage; exact cooldown boundary |
| `test/assessment.test.mjs` | fix round: one bare-`402` fixture replaced (1 line) |

All five files are inside the two briefs' `Files:` allowlists (`test/assessment.test.mjs` is owned
by the fix brief, which exists because the CR1b brief omitted it). `git diff --check` is clean; no
`package.json`/lockfile change, no new dependency, no secret. The fix commit `39bc5d2` is exactly
the one-line fixture change; it does not touch source.

## What changed

### 1. Credits rule needs a provider shape (`src/delegation.mjs:653`)

Bare `\b402\b` and bare `billing` are gone. `402` now needs a status/HTTP/error/OpenRouter/
`http_status` context (lookbehind) or the phrase `402 Payment Required`; `billing` needs one of
`billing hard limit` / `billing details` / `check your billing` / `billing_not_active`.
`insufficient_quota` (underscore) and `usage balance exhausted` were added. All other existing
phrases (`payment required`, `insufficient credits|funds|balance|quota`, `quota_balance_exhausted`,
`credit balance`, `exceeded your current quota`, `month allocated quota exceeded`, code 20097,
`out of credits`) are retained, as the brief requires.

### 2. Test-output guard (`src/delegation.mjs:659-672`)

`TEST_OUTPUT_RULE` recognises `not ok`, `AssertionError`, `expected`, `actual`, a `test/`-style
path, or a `.test/.spec` filename. When `TASK_RULE` also matches, the credits class is kept only
if some line both matches the credits rule and does **not** look like test output; otherwise the
failure is `task`. `task` was moved above the loop only for this guard; the timeout/killed and
final `task` order is unchanged.

### 3. Cooldown default (`src/assessment.mjs:54`)

`ASSESSMENT_DEFAULTS.creditCooldownHours = 6`. `createAssessor` already merges
`{...ASSESSMENT_DEFAULTS, ...overrides.config}` (`src/assessment.mjs:892`), and both cooldown
call sites now read the merged value: `localEligibility` (`:657`) and the pre-dispatch recheck
(`:1237`). `creditFailureCapacity` keeps its own `= 6` parameter default (`src/capacity.mjs:242`),
which the brief permits.

## Verification

### Brief "How to verify" (head tree from `git archive 39bc5d2`)

| Command | Result |
|---|---|
| `node --check src/delegation.mjs && node --check src/assessment.mjs` | **pass** (exit 0) |
| `node --test test/delegation.test.mjs test/assessment-recovery-budget.test.mjs` | **pass** — `1..53`, `# tests 53`, `# pass 53`, `# fail 0` |
| `node --test test/delegation.test.mjs test/assessment.test.mjs` (same 82 count as the lead's focused run) | **pass** — `# tests 82`, `# pass 82`, `# fail 0` |
| `node --test test/assessment-recovery-budget.test.mjs` | **pass** — `# tests 24`, `# pass 24`, `# fail 0` |
| `npm test` | **pass** — `# tests 1712`, `# pass 1712`, `# fail 0`, `# cancelled 0`, `# skipped 0` (~31 s) |

The brief's exact focused command is 53/53; the lead's 82/82 count matches the observed
delegation+assessment pair, and the full-suite count matches the lead's 1712/1712 exactly.

### The new tests are real regression tests

Head test files were run against a clean `git archive 926cd3e` tree (base source, head tests):

- `test/delegation.test.mjs`: **3 fail** on base — `not ok 27 - classifier: incidental billing and
  402 mentions are not credit failures`, `not ok 28 - credits signals in test output need a
  separate provider line`, `not ok 29 - provider status codes and credits phrases map to credits`.
- `test/assessment-recovery-budget.test.mjs`: **1 fail** on base — `not ok 15 - the assessor
  defaults to a six-hour credit cooldown`.
- The fix-round fixture in `test/assessment.test.mjs:1042` passes on base as well: it is a fixture
  adaptation (base classifies both the old `402` and the new provider line as `credits`), not a
  regression test. The main-brief regression tests above are the ones that fail without the fix.

### Behavioural probes (head vs base `git archive`)

| Scenario | Class |
|---|---|
| grok `API error (status 402 Payment Required): Grok Build usage balance exhausted` | `credits` (`402`) |
| OpenAI `insufficient_quota` JSON (message + `billing details`) | `credits` |
| OpenRouter `OpenRouter 402: requested max_tokens...` / `{"code":402,"message":"Insufficient credits"}` | `credits` |
| DeepSeek `Error: Insufficient Balance` | `credits` (`Insufficient Balance`) |
| Tencent `{"code":20097,"msg":"month allocated quota exceeded"}` | `credits` |
| Tencent `{"error_subcategory":"quota_balance_exhausted","http_status_code":429}` | `credits` |
| Anthropic `Your credit balance is too low...` | `credits` (`credit balance`) |
| kimi incident text `...the billing totals module is wrong` | `unknown` (base: `credits` `billing`) |
| `402`, `Rebuilt billing totals for invoice 402` | `unknown` (base: `credits`) |
| `not ok 12 - billing totals` / `AssertionError: expected 402` / `# fail 1` | `task` (base: `credits`) |
| Clean provider line after failing tests (`# fail 1` + `API error (status 402 Payment Required): usage balance exhausted`) | `credits` |

### Regex validity and cost

- The lookbehind is accepted by Node v22.23.3 (runtime + `node --check`). Its lookbehind width is
  bounded (keyword + up to 12 separator chars), so V8 does not scan unbounded history.
- Four adversarial 200 KB inputs (one 200 KB line of `a`; 30k `status ` tokens; 8k
  `expected/actual/not ok` lines; 50k `402 ` tokens) all completed; the slowest was **~10 ms**.
  No catastrophic backtracking was observed, and the guard's per-line `re.test` is bounded by the
  line lengths.

### Cooldown semantics

- `ASSESSMENT_DEFAULTS.creditCooldownHours === 6` (new test).
- The override test runs with `config: {creditCooldownHours: 2}` and advances to
  `2*3600e3 - 1` (still dry) then `+1` (eligible), so the override and the exact `< cooldown`
  boundary are both proven; the default-6 iteration uses no config.
- Code inspection confirms the merged config reaches `localEligibility` (`:657` and `:929-931`)
  and the pre-dispatch recheck (`:1237`), not just the capacity function's own default.

## Findings

### SF1 — should-fix — `src/delegation.mjs:653` — camelCase status-code forms are no longer credits

The new lookbehind recognises `status`, `http`, `http_status`, `status_code`, `http_status_code`,
`error`, `code`, `errcode`, `openrouter` (optionally with `_code`), but not camelCase
`statusCode`/`httpStatusCode`. Scenario: a raw Node/HTTP-client dump such as
`{"statusCode":402}` (or `HTTPError(402)`, or bare `(402)`) classifies `unknown` on head, while
base classified it `credits`. This is a provider-shaped `402` that the brief's definition
("402 must appear as an HTTP/status/error code") covers. Impact is small because such dumps
normally also carry the provider message (`Insufficient credits`, `Payment Required`, ...), which
still matches, and the failure direction is conservative (no dry mark). Suggested follow-up:
allow `status[_ ]?code`/`http[_ ]?status[_ ]?code` (case-insensitive) in the keyword alternation,
or add `statusCode` explicitly.

### SF2 — should-fix — `src/delegation.mjs:670` (with `:653`) — code/diff/review prose can still trigger credits

The guard only runs when `TASK_RULE` matches and only skips lines that look like *test output*. A
review or diff log that quotes provider-shaped phrases is treated as provider evidence. Concrete
scenario verified: a review log containing the credits rule's own source line (it contains the
literal `payment required`, `credit balance` and `402`) plus an `HTTP 429` failure classifies
`credits` (signal `payment required`) — credits is checked before rate_limit — and the reviewer
lane would be marked dry for 6 h. This is the same *failure class* as the 2026-12-03 incident,
although the exact trigger (`billing` alone) is fixed. The brief explicitly requires keeping
`payment required`/`credit balance`, so this is not a brief violation; a follow-up could recognise
diff/code lines (leading `+`/`-`/`@@`, fenced code) or require a provider/transport context on the
same line, without deleting the mandated phrases.

### N1 — note — `src/delegation.mjs:659` — `expected`/`actual`/test-path markers can hide a real provider line

`TEST_OUTPUT_RULE` treats any line containing `expected`, `actual`, `test/...` or `*.test.*` as test
output. Scenario verified: `# fail 1` plus
`OpenAI API error: insufficient_quota (expected while rebilling)` classifies `task`, and
`# fail 1` plus `POST https://provider.example.com/test/chat -> HTTP 402 Payment Required` also
classifies `task`; the clean provider line (`API error (status 402 Payment Required): usage
balance exhausted`) alongside `# fail 1` correctly stays `credits`. This is the brief's own
"simplest acceptable rule" (it names `expected`/`actual`/test paths as test-output markers) and
the words are uncommon on real provider quota lines, so this is recorded as a limitation of the
heuristic rather than a defect.

## Checks performed

- Read both briefs, `git diff 926cd3e 39bc5d2` in full, and the base/head `classifyFailure` region;
  all changed files are in the two briefs' `Files:` allowlists; the combined change is exactly
  CR1b + the one-line fixture fix, with no unrelated source edit.
- `git diff --check` clean; `node --check` on both changed source files; no dependency change.
- Focused runs 53/53, 82/82, 24/24; full `npm test` 1712/1712 with 0 fail on a `git archive
  39bc5d2` tree.
- Base-tree regression run of the head test files: 3 new delegation tests + the
  `ASSESSMENT_DEFAULTS` test fail on `926cd3e` (they are genuine regression tests).
- Probed all provider messages named in the review scope plus Anthropic credit-balance wording;
  all classify `credits`.
- Probed incidental test/code/review text: bare `402`/`billing`, invoice numbers and the CR1b
  acceptance log now avoid `credits`; found the SF1/SF2/N1 edges above.
- Probed the guard with a clean provider line and with `expected`/`actual`/`test/`-path lines
  alongside failing tests.
- Measured four 200 KB adversarial logs (max ~10 ms) and confirmed the lookbehind is accepted by
  Node; no catastrophic backtracking.
- Checked both cooldown call sites read the merged config and that the default-6 / override-2 test
  proves the exact boundary.
- Verified the fix round is fixture-only and inside the fix brief's `Files` list.

## Not verified

- The exact 2026-12-03 kimi review log and the live credit-outcome state were not available in
  this checkout (no `~/.config/agent2mind/` read, no state-dir read). Equivalent text was probed;
  a kimi log that also quotes `payment required`/`credit balance`/`HTTP 402` in prose would still
  classify `credits` on head (SF2), and a plain `billing`-only log would not.
- No live provider traffic or 200 KB production log tail was exercised; provider probes are local
  fixtures, and the performance measurement is synthetic.
- `gate-push`/JEV were not run (not required by the brief, and no server/network was used); the
  verdict rests on the diff, the code, and the test/probe results above.
- The dashboard/notice rendering of the new signal string was not exercised; consumers only read
  `class`/`signal`, and no consumer changed.
- The exact focused set the lead used for "82/82" is inferred from the observed 82-test
  delegation+assessment pair; the brief's own focused command is 53/53 and the full suite is
  1712/1712 either way.
