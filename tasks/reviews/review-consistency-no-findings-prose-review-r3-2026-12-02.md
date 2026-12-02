# Independent re-review R3: RC1-fix2 `review-consistency-no-findings-prose` (grok)

- **task:** `review-consistency-no-findings-prose`
- **reviewer:** `muse/muse-spark-1.3`
- **branch:** `agent/grok/review-consistency-no-findings-prose-fix2-r7cb6c9fa5bcbc526`
- **base:** `f36c63c` · **head:** `810deaa` (RC1 `1bdf934`, fix `8145bc2`, fix2 `810deaa`)
- **briefs:** `tasks/review-consistency-no-findings-prose.md`, `tasks/review-consistency-no-findings-prose-fix.md`,
  `tasks/review-consistency-no-findings-prose-fix2.md`
- **verdict: reject** — 1 blocking (`H1`), 2 notes (`H2`, `H3`)
- Prior rejects (`agent/kimi/review-consistency-no-findings-prose-b` B1/B2/N1,
  `agent/dsh/review-consistency-no-findings-prose-r2` D1–D4) were read only after the findings
  below were drafted; see Cross-check. No other review report for this revision was read.
- **Read-only:** only the two report files were written. No implementation or test file was
  modified, no server was started on 7317/7417, and no external network was used.

## Scope and diff inspected

`git diff --stat f36c63c 810deaa` is exactly the two files on the combined `Files:` list
(**2 files, +47/−1**); `git diff --check` is clean. No `package.json`/lockfile change, no new
dependency, no secret. `node --check src/review-gate.mjs` passes at head. The change is surgical
(karpathy): one `hidesFinding` helper plus two call sites (declaration trailing prose, later
non-heading lines), and three additive test blocks. No existing assertion was adjusted.

I read the whole of `consistent()` at head (`src/review-gate.mjs:80-144`). Because this checkout's
`HEAD` differs from the reviewed head, all behavioral checks and test runs used temporary
`git archive` extractions of the exact refs (`/tmp/rc1-head` = `810deaa`, `/tmp/rc1-base` =
`f36c63c`, `/tmp/rc1-fix1` = `8145bc2`); nothing was pushed, merged, or switched.

## Lead questions

### 1. Can a report that declares findings still pass with `findings: []`?

**Yes — one class still passes.** Direct `consistent()` probes importing head `src/review-gate.mjs`,
verdict `{"findings": []}`:

| report (under `## Findings`) | `810deaa` | expected |
|---|---|---|
| `No findings. But B1 below is blocking.` | `false` | `false` |
| `No findings! [N1]` | `false` | `false` |
| `No findings.` + `### B1 — bad (blocking)` | `false` | `false` |
| report with `### B1 — bad (blocking)`, verdict `[]` | `false` | `false` |
| `No findings.` + `- B1: bad` | `false` | `false` |
| `No findings.` + `\| B1 \| blocking \| x \|` | `false` | `false` |
| `No findings. See B1, which is blocking.` | `false` | `false` |
| `No findings.` + `See B1; it matters.` | `false` | `false` |
| `No findings. See B1!` / `See (B1).` / `See 'B1'.` / `See B1's details.` | `false` | `false` |
| **`None. See S-1.`** | **`true`** | `false` |
| **`No findings. See B-1.` / `See SEC-12.` / `See N-12.` / `See SE-12.`** | **`true`** | `false` |
| `No findings.` + `See S-1 for details.` | **`true`** | `false` |
| multiple clean declarations (`No findings.` + `None.`) | `true` | `true` (benign) |
| declaration outside `## Findings` + listed `### B1` with matching verdict | `true` | `true` (correct) |

The bold rows are finding `H1`: hyphenated IDs whose hyphen-separated parts are single-class
(letters then digits) evade `hidesFinding`, so a report citing a finding by ID passes against an
empty verdict. `N-R1`-shaped IDs are caught only incidentally (via the trailing `R1` substring);
single-letter-prefix hyphen IDs (`S-1`, `B-1`, `N-12`) all pass. `None. See S-1.` is the lead's
explicit probe, and it passes.

### 2. Does the unanchored ID test reject ordinary prose too often?

**Yes, and that fails closed, so it is acceptable** (fix2 brief §D3; kimi N1 class, out of scope).
`No findings. Tested on node22.`, `Output is utf8.`, `Verified sha256.` → `false`;
`No findings. Nothing blocking this merge.` and `No findings. The note field was updated.` →
`false` (severity words outside a negated list). Conversely `unblocks` (word boundary holds) and
`All 3 checks passed.` (digit-only token) → `true`.

It **would have held the real report in the brief**: the full
`tasks/reviews/capabilities-credit-isolation-codebuddy-review-2026-12-01-d8ec7a4b9db43176.md`
with its `findings: []` verdict returns `consistent() === true` at head — verified against the
actual file, not just the trimmed test line. Its Findings paragraph (backticked
`buildCapabilities`/`scoreRow`, "all six …") contains no letter-and-digit token and no
non-negated severity word.

### 3. Are the new assertions failing on `f36c63c` for the right reason?

**Yes.** Running the head `test/review-gate.test.mjs` against the base implementation, exactly
the three new tests fail and everything else passes:

- Test 26 fails on the motivating line → `true` assertion: base rejects all trailing prose
  (the original RC1 bug the task exists to fix).
- Test 27 fails with `true !== false` on `No findings. Clean prose.\nNone. See B1.` (the B1-class
  hole: base accepts a whole-line declaration, then a mid-line ID on a later line passes).
- Test 28 fails on `No findings.\nSee B1; it matters.` (later-line hole) plus its motivating-line
  `true` assertions.

The four fix2 `false`-assertions that already return `false` on base do so vacuously (base
rejects any prose), which matches dsh's prior D4 observation about test baselines; the
motivating-line assertions are the ones that genuinely discriminate base from head.

## Findings

### H1 — Hyphenated finding IDs evade `hidesFinding` and pass as no-findings reports (blocking)

`src/review-gate.mjs:97`. With `findings: []`, `## Findings\nNone. See S-1.` returns `true` at
head (base `f36c63c` returns `false`; `8145bc2` returns `false`). Same for trailing prose
(`No findings. See B-1.`, `No findings. See SEC-12.`, `No findings. See N-12.`) and later lines
(`No findings.\nSee S-1 for details.`).

**Cause:** the letter-and-digit token test `/\b(?=\w*[A-Za-z])(?=\w*\d)[\w-]+\b/` uses `\w*`
in both lookaheads, and `\w` cannot cross `-`. In `S-1`, from `S` the digit lookahead fails at
`-`; from `1` the letter lookahead fails. Any ID whose hyphen-separated parts are single-class
evades both the declaration-trailing check (`:113`) and the later-line guard (`:121`).

**Why blocking:** the gate's own anchored ID pattern (`:110`, `-?\d+` suffix) treats `S-1` as a
finding ID, heading entries like `### S-1 — … (should-fix)` are recorded as findings, and
hyphenated finding IDs occur in real reports in this repo (`### N-R1`, `### N-R2`, `### N-R3`
under `tasks/reviews/`). So prose can cite a real finding ID while the verdict claims none, and
the loosened fail-closed gate accepts it. This is a **regression within the reviewed change**:
kimi verified `None. See S-1.` → `false` on RC1 (`1bdf934`), and it is still `false` on
`8145bc2`, but `true` on `810deaa`. The fix2 spec's intent ("any token with a letter and a digit,
whatever follows it") is not met for hyphenated IDs even though its regex is implemented
literally. A minimal repair direction is letting the lookaheads see across hyphens (e.g.
`[\w-]*` inside the lookaheads); the repair itself belongs to the implementer.

### H2 — Ordinary prose with letter-and-digit tokens or severity words is rejected (note)

`src/review-gate.mjs:96-97`. `utf8`, `sha256`, `node22`, `v2`, `Nothing blocking this merge.`,
`The note field was updated.` after a declaration all return `false` with `findings: []`. This
fails closed — a reviewer must write a plainer line — and the fix2 brief explicitly accepts it
(§D3), so it is a note, not a blocker. The real motivating report is unaffected (see Q2).

### H3 — Same-level `## B1, …` heading after a declaration still escapes (note)

`src/review-gate.mjs:110` (unchanged anchored lookahead, pre-existing). With `findings: []`,
`## Findings\nNo findings.\n## B1, missing validation` returns `true` at head (and at base):
the comma is outside the anchored lookahead set, so no ID is seen, and the same-level heading
ends the section instead of recording a finding. `## B1 missing validation` (space) is correctly
rejected. This is **pre-existing, in unchanged code, and outside the fix2 "nothing else changes"
scope** — the implementer was right not to touch it here — so it is a note recommending a
follow-up (dsh noted the same escape on `8145bc2`), not a reason to reject this revision.

## Cross-check against reviews B and R2 (read after the findings above were written)

- **Kimi B1** (later declaration hides an ID; `None. See B1.`, `See B1 for details`): literal
  cases are `false` at head — **resolved** for non-hyphenated IDs. The class survives only in the
  hyphenated form (H1), which regresses kimi's verified `None. See S-1.` → `false` on RC1.
- **Kimi B2** (`Blocking: …`, `(should-fix) x`): both `false` at head — **resolved**.
- **Kimi N1** (utf8/sha256/node22 over-rejection): still rejected at head; out of scope per both
  fix briefs — carried as H2, **accepted behavior**.
- **Dsh D1** (ID + `,`/`;`/`'`/`!` punctuation): all prose variants probed (`B1,`, `B1;`, `B1's`,
  `B1!`, `(B1)`, `'B1'`) are `false` at head — **resolved**. The residual same-level-heading
  comma escape dsh mentioned is carried as H3 (pre-existing, unchanged code).
- **Dsh D2** (severity sentences without colon/bracket shape): `Missing validation is blocking.`
  and `Blocking finding: …` are `false` at head — **resolved** by the word-based rule.
- **Dsh D3** (over-rejection incl. `UTF-8`/`OAuth2`/`v2`): confirmed at head; out of scope per the
  fix2 brief — carried as H2.
- **Dsh D4** (only the positive RC1 assertion is red on base for the right reason): my Q3 run
  agrees (see above).

## Checks performed

- Inspected `git diff f36c63c 810deaa` (2 files, +47/−1) and the whole `consistent()` at head.
- Brief's How to verify on the `810deaa` extraction:
  `node --test test/review-gate.test.mjs test/reviewer-gate.test.mjs` → **84 pass, 0 fail**;
  `npm test` → **1615 pass, 0 fail**, 0 cancelled/skipped/todo.
- Base discrimination run: head tests against `f36c63c` → exactly tests 26/27/28 fail, for the
  reasons in Q3; all other tests pass.
- `8145bc2` spot check: all four fix2 D1/D2 reports → `true` (the bug being fixed);
  `None. See S-1.` → `false` (fix2 regresses this case — H1).
- ~30 adversarial `consistent()` probes (matrix in Q1 plus `b1` lowercase, `B-1`/`SEC-12`/
  `N-12`/`SE-12`/`N-R1` hyphen shapes, multiple/outside-section declarations, fenced code,
  `No findings?` → `false`, `unblocks`/`All 3 checks passed.` controls).
- Full motivating real report + its verdict → `true` at head.
- `node --check src/review-gate.mjs` at head: pass. `git diff --check`: clean.

## Areas not verified

- The `gate-push` model stage was not run (external network forbidden by constraints); the offline
  scope facts stand in its place (`git diff --stat` shows only the two `Files:` entries,
  `git diff --check` clean). The lead's `gate-push accept` is taken as given, not as my evidence.
- No live review job / `readVerdicts()` / assessor tick was exercised; verification is at the
  `consistent()` unit and compiled-suite level.
- No exhaustive fuzz of every report shape beyond the matrix above; other real clean reports
  beyond the motivating one were not replayed.
