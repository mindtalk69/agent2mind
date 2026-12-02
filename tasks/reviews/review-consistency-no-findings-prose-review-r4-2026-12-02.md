# Independent re-review R4: RC1-fix3 `review-consistency-no-findings-prose` (grok)

- **task:** `review-consistency-no-findings-prose`
- **reviewer:** `muse/muse-spark-1.3`
- **branch:** `agent/grok/review-consistency-no-findings-prose-fix3-rd4b38021183af72b`
- **base:** `f36c63c` · **head:** `8eba3b0` (RC1 `1bdf934`, fix `8145bc2`, fix2 `810deaa`, fix3 `8eba3b0`)
- **briefs:** `tasks/review-consistency-no-findings-prose.md`, `tasks/review-consistency-no-findings-prose-fix.md`,
  `tasks/review-consistency-no-findings-prose-fix2.md`, `tasks/review-consistency-no-findings-prose-fix3.md`
- **verdict: accept** — no blocking findings; 2 notes (`N1`, `N2`)
- Prior rejects (kimi B `agent/kimi/review-consistency-no-findings-prose-b` B1/B2/N1,
  dsh R2 `agent/dsh/review-consistency-no-findings-prose-r2` D1–D4,
  muse R3 `agent/muse/review-consistency-no-findings-prose-r3` H1/H2/H3) were read only after the
  findings below were drafted; see Cross-check. No other review report for this revision was read.
- **Read-only:** only the two report files were written. No implementation or test file was modified,
  no server was started on 7317/7417, and no external network was used.

## Scope and diff inspected

`git diff --stat f36c63c 8eba3b0` is exactly the two files on the combined `Files:` list
(**2 files, +63/−2**); `git diff --check` is clean. No `package.json`/lockfile change, no new
dependency, no secret. `node --check src/review-gate.mjs` passes at head. The change is surgical
(karpathy): RC1 lets the first sentence of a findings line be a no-findings declaration; fix adds
trailing-ID and positive-severity guards; fix2 replaces them with one word-based `hidesFinding`
helper applied to declaration trailing prose and to later lines; fix3 (this round) makes exactly
the two spec changes — `[\w-]*` inside the token lookaheads and `,;!'` added to the anchored ID
lookahead — plus one regression test. No existing assertion was adjusted.

I read the whole of `consistent()` at head (`src/review-gate.mjs:80-144`). Because this checkout's
`HEAD` differs from the reviewed head, all behavioral checks and test runs used temporary
`git archive` extractions of the exact refs (`/tmp/r4full` = `8eba3b0`, `/tmp/r4base` = `f36c63c`,
`/tmp/r4fix2` = `810deaa` with head tests); nothing was pushed, merged, or switched.

## Lead questions

### 1. Can a report that declares findings still pass with `findings: []`, or a report with findings pass against a verdict with none?

**No — every adversarial form I tried fails closed.** Direct `consistent()` probes importing head
`src/review-gate.mjs`, verdict `{"findings": []}` unless noted:

| report (under `## Findings`) | `8eba3b0` | expected |
|---|---|---|
| `No findings. But B1 below is blocking.` | `false` | `false` |
| `None. See S-1.` | `false` | `false` |
| `No findings! [N1]` | `false` | `false` |
| `No findings.` + `## B1 blocking issue` (heading-level finding) | `false` | `false` |
| `No findings.` + `## B1, missing check` (H3 shape) | `false` | `false` |
| `No findings.` + `- B1: bad` (bullet) | `false` | `false` |
| `No findings. Clean prose.` + `\| B1 \| blocking \| x \|` (table row) | `false` | `false` |
| `No findings.` + `> quoted` / fenced code block (block syntax) | `false` | `false` |
| `No findings.` + `None.` (multiple clean declarations) | `true` | `true` (benign) |
| `No findings.` + `None. See B1.` (second declaration hides ID) | `false` | `false` |
| `No findings. Clean prose.` + `See B1 for details.` (later prose) | `false` | `false` |
| `No findings. S1 was considered and rejected.` | `false` | `false` |
| `No findings. See B1, which is blocking.` / `See B1; it matters.` / `See B-1 and N-12.` / `See SEC-12.` / `See N-R1.` / `see s-1` / `See N-12!` / `See B1?` | `false` | `false` |
| `No findings. Missing validation is blocking.` / `Blocking finding: missing validation.` | `false` | `false` |
| `### B1 - x (blocking)` or `- B1: missing check` with verdict `[]` (findings against empty verdict) | `false` | `false` |
| motivating line with verdict holding one finding | `false` | `false` |
| `No findings see B1` (no sentence boundary) / `None, see B1` | `false` | `false` |

A declaration outside `## Findings` has no effect on that section (the `section &&` guard): hostile
prose there is ignored, but so is any legitimate text — the gate judges the Findings section only
(see N2).

### 2. Does the unanchored ID test reject ordinary prose too often?

**Yes, and that fails closed, so it is acceptable** (fix2 brief §D3; kimi N1 class, out of scope).
`No findings. The fixture is utf8.` / `The digest is sha256.` / `Tested on node22.` /
`OAuth2 is wired.` → `false`; `No findings. Nothing blocking this merge.` and
`No findings. The note field was updated.` → `false` (severity words outside a negated list).
Conversely `unblocks` (word boundary holds), `All 3 checks passed.` (digit-only token), and lone
digits (`See section 2 for details.`, `See phase 1 results.` → `true`) are not flagged — benign,
since a lone digit is not ID-shaped under the gate's own anchored ID pattern.

It **would not have held the real report in the brief**: the full
`tasks/reviews/capabilities-credit-isolation-codebuddy-review-2026-12-01-d8ec7a4b9db43176.md`
with its `findings: []` verdict returns `consistent() === true` at head and `false` at base —
verified against the actual file and verdict, not just the trimmed test line. This is note N1,
not a blocker.

### 3. Are the four new assertions failing on `f36c63c` for the right reason?

**Yes.** Running the head `test/review-gate.test.mjs` against the base implementation, exactly the
four new tests fail and everything else passes:

- `a no-findings first sentence may continue with prose that has no finding id` fails on the
  motivating line → `true` (the original RC1 bug the task exists to fix).
- `prose after a no-findings declaration cannot hide a finding` fails with `true !== false`
  (B1/B2-class holes: base accepts whole-line declarations and lets later IDs through).
- `no-findings prose is judged by severity words and letter-digit tokens` fails on
  `No findings.\nSee B1; it matters.` (later-line punctuation hole).
- `hyphenated ids and same-level id headings contradict a no-findings declaration` fails with
  `true !== false` — and, more to the point of the fix3 brief, it also fails on `810deaa`,
  where `None. See S-1.` and `## B1, missing check` pass against `findings: []` (the H1/H3
  holes this round closes).

As dsh noted in D4 for the earlier rounds, the negative assertions pass on base partly vacuously
(base rejects any trailing prose); the motivating-line assertions and the `810deaa` run are the
ones that genuinely discriminate. The fix3 brief requires failure on `810deaa`, which holds.

## Findings

### N1 — Ordinary prose with letter-and-digit tokens or severity words is rejected (note)

`src/review-gate.mjs:90-99` (`hidesFinding`). `utf8`, `sha256`, `node22`, `OAuth2`, and plain
sentences containing `blocking`/`note` outside a negated list (e.g. `No findings. Nothing blocking
this merge.`) all return `false` with `findings: []`. This fails closed — a reviewer must write a
plainer line — and every fix brief explicitly accepts it, so it is a note, not a blocker. The real
motivating report is unaffected (full file + verdict → `true` at head, `false` at base; see Q2).

### N2 — Benign boundary forms pass but cannot hide a finding (note)

`src/review-gate.mjs:113-114,121`. Three probed behaviors, each verified harmless:

- `## Findings\nNo findings!!` returns `true` with `findings: []`: the `declared` regex reads the
  first `!` as the sentence end and `!` as trailing prose, which `hidesFinding` scans — any ID or
  severity word after it still fails closed (e.g. `No findings!! See B1.` → `false`).
- Lone-digit prose (`See section 2 for details.`) returns `true`: the token test needs a letter
  *and* a digit in one token, and a lone digit is not ID-shaped under the gate's own anchored ID
  pattern, so nothing citable as a finding can hide there.
- A hostile line outside `## Findings` (e.g. `No findings. B1 hidden here.` before the section)
  is ignored by design — the gate judges the Findings section only, and legitimate reports cite
  old IDs elsewhere (e.g. "fixed B1 from the previous round" in a summary), so checking it would
  break clean reports.

## Cross-check against reviews B, R2, R3 (read after the findings above were written)

- **Kimi B1** (later declaration hides an ID; `None. See B1.`, `See B1 for details`): all `false`
  at head — **resolved**.
- **Kimi B2** (`Blocking: …`, `(should-fix) x`): both `false` at head — **resolved**.
- **Kimi N1** (utf8/sha256/node22 over-rejection): still rejected at head; out of scope per all
  fix briefs — carried as N1, **accepted behavior**.
- **Dsh D1** (ID + `,`/`;`/`'`/`!` punctuation): all prose variants probed are `false` at head —
  **resolved**.
- **Dsh D2** (severity sentences without colon/bracket shape): both `false` at head — **resolved**
  by the word-based rule.
- **Dsh D3** (over-rejection): confirmed at head; out of scope — carried as N1.
- **Dsh D4** (base-discrimination caveat): my Q3 run agrees; the fix3 brief's operative baseline
  is `810deaa`, where the new test fails for the right reason — noted above.
- **Muse H1** (hyphenated `S-1`/`B-1`/`N-12` evade `hidesFinding`): all `false` at head, plus
  `SEC-12`, `N-R1`, lowercase `s-1`, `N-12!`, `B1?` — **resolved** by the `[\w-]*` lookaheads.
- **Muse H2** (over-rejection): confirmed at head; out of scope — carried as N1.
- **Muse H3** (`## B1, missing check` same-level heading escapes): `false` at head — **resolved**
  by the extended `,;!'` lookahead.

## Checks performed

- Inspected `git diff f36c63c 8eba3b0` (2 files, +63/−2), `git diff 810deaa 8eba3b0` (exactly the
  two fix3 spec items + one test), and the whole `consistent()` at head.
- Brief's How to verify on the `8eba3b0` extraction:
  `node --test test/review-gate.test.mjs test/reviewer-gate.test.mjs` → **85 pass, 0 fail**;
  `npm test` → **1616 pass, 0 fail**, 0 cancelled/skipped/todo. Matches the lead run.
- Base discrimination run: head tests against `f36c63c` → exactly the four new tests fail, for
  the reasons in Q3; all other tests pass. New fix3 test also fails on `810deaa`.
- ~35 adversarial `consistent()` probes (matrix in Q1 plus hyphen shapes, multiple/outside-section
  declarations, block syntax, `No findings!!`, lone-digit controls, findings-against-empty-verdict
  in heading/bullet/table form).
- Full motivating real report + its verdict file → `true` at head, `false` at base.
- `node --check src/review-gate.mjs` at head: pass. `git diff --check f36c63c 8eba3b0`: clean.

## Areas not verified

- The `gate-push` model stage was not run (it needs a writable brief file, which this task's
  read-only constraint forbids); the offline scope facts stand in its place (`git diff --stat`
  shows only the two `Files:` entries, `git diff --check` clean). The lead's `gate-push accept`
  is taken as given, not as my evidence.
- No live review job / `readVerdicts()` / assessor tick was exercised; verification is at the
  `consistent()` unit and compiled-suite level.
- No exhaustive fuzz of every report shape beyond the matrix above; other real clean reports
  beyond the motivating one were not replayed.
