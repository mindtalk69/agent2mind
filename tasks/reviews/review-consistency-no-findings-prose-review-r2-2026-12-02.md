# Independent re-review — RC1-fix (grok) `review-consistency-no-findings-prose` (round 2)

- **task:** `review-consistency-no-findings-prose`
- **reviewer:** `dsh/deepseek-flash`
- **branch:** `agent/grok/review-consistency-no-findings-prose-fix-r755afcabaeffac7c`
- **base:** `f36c63c` · **head:** `8145bc2` (RC1 `1bdf934` + fix round)
- **brief:** `tasks/review-consistency-no-findings-prose.md`
- **fix brief:** `tasks/review-consistency-no-findings-prose-fix.md`
- **review B (kimi):** `agent/kimi/review-consistency-no-findings-prose-b` (read only after my own
  findings below; see the cross-check section)
- **verdict:** **reject** — 1 blocking (`D1`), 1 should-fix (`D2`), 2 notes (`D3`, `D4`)
- **read-only:** only the two report files were written. No implementation or test file was modified,
  no server was started on 7317/7417, and no external network was used.

## Scope and diff inspected

`git diff --name-status f36c63c 8145bc2` is exactly the two files on the combined `Files:` list:

- `src/review-gate.mjs`
- `test/review-gate.test.mjs`

`git diff --stat f36c63c 8145bc2` = **2 files, +28/−1**; `git diff --check` is clean. No
`package.json`/lockfile change, no new dependency, no secret. `node --check src/review-gate.mjs`
passes.

The two commits are surgical and follow the karpathy rules: RC1 (`1bdf934`) lets the first sentence
of a findings line be a no-findings declaration; the fix (`8145bc2`) adds one unanchored ID test, one
positive-severity test, and a whole-line guard for lines after a declaration. There is no unrelated
refactor and no widened `Files:` scope.

## What the fail-closed check now does

In `consistent()` at head:

- `src/review-gate.mjs:89` — `findingId`, the unanchored copy of the existing ID pattern:
  `/\[?([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-?\d+)\]?(?=\s|[|:.)—–-]|$)/i`.
- `src/review-gate.mjs:90` — `positiveSeverity`: a severity word (`blocking`, `should-fix`,
  `should fix`, `note`/`notes`) immediately followed by `:`, or a bracketed `(severity)` /
  `[severity]` (case-insensitive).
- `src/review-gate.mjs:106-107` — a declaration line counts only when its trailing prose has no ID
  and no positive severity.
- `src/review-gate.mjs:114` — once `declaredNoFindings` is set, every later non-heading line must
  pass both tests on the whole line.

The declared severity-path itself (`:116-144`) is unchanged.

## Lead questions

1. **Can a report that declares findings still pass with `findings: []`?** Yes. All five specific
   adversarial forms named in the brief are now rejected (see the matrix below): `No findings. But B1
   below is blocking.`, `None. See S-1.`, `No findings! [N1]`, a `### B1 — …` heading after the
   declaration, and a declaration outside `## Findings` before a finding; multiple clean declarations
   still return `true` (they declare no finding). **But** an ID followed by ordinary prose punctuation
   other than the narrow lookahead set is still missed — `No findings. See B1, which is blocking.`
   (comma), `See B1; …` (semicolon), `See B1's …` (apostrophe), `B1!` (exclamation) all pass with
   `findings: []`; so do natural severity-only sentences without the exact `Blocking:` /
   `(should-fix)` shape (`Missing validation is blocking.`, `Blocking finding: …`). These are findings
   `D1` (blocking) and `D2` (should-fix).
2. **Does the unanchored ID test reject ordinary prose too often?** Yes, fail-closed. Mid-line
   `UTF-8`, `OAuth2`, `v2`, `node22` and `sha256`-style tokens match `findingId`, so a clean line
   such as `The UTF-8 decoder is fine.` after a declaration is rejected. It would **not** have held
   the motivating real report: that report's only findings line is the brief's line, it has no
   digit-bearing token, and the full
   `capabilities-credit-isolation-codebuddy-review-2026-12-01-d8ec7a4b9db43176.md` + `findings: []`
   returns `consistent() === true` at head. This is note `D3`, not a blocker (the fix brief puts
   kimi N1 out of scope).
3. **Are the four new RC1 assertions failing on `f36c63c` for the right reason?** Not all four.
   Only the positive assertion (`accepted` → `true`) is red on `f36c63c`; it fails because the
   whole-line declaration regex does not recognise the accepted line. The three negative assertions
   (`No findings. S1 …`, `accepted + '- item'`, `accepted` + one verdict finding) already return
   `false` on `f36c63c`, because the accepted line itself is rejected as unsupported prose — so they
   pass on base for the wrong reason and do not independently prove the new guard. They do guard the
   new path on `1bdf934`/head. The fix-round `Blocking:` / `(should-fix)` cases are green on
   `f36c63c` and red on `1bdf934`, which is exactly the baseline the fix brief names. This is note
   `D4`, not a blocker (the RC1 brief only requires the positive assertion to fail on main).

## Findings

### D1 — an ID followed by comma/semicolon/apostrophe still passes as a no-findings report (blocking)

`src/review-gate.mjs:89` (the `findingId` lookahead), consumed at `:107` and `:114`.
**Concrete scenario, verdict `{"findings": []}`:**

```markdown
## Findings
No findings. See B1, which is blocking.
```

`consistent()` returns `true` at head. The same report returns `false` at `f36c63c` (the line was
not recognised as a declaration at all), so the loosening introduces this acceptance. It is exactly
review B's B1 class — prose after a declaration hiding a finding — surviving one punctuation mark
over. The same applies to a **later** line:

```markdown
## Findings
No findings.
See B1, which is blocking.
```

which returns `true` at head (`f36c63c` also `true`, so B1's class was not fully closed), and to
`See [B1], which is blocking.`, `See B1; …`, `See B1's …`, and the bare line `B1!`. A same-level
heading also escapes: `## Findings\nNo findings.\n## B1, missing validation` returns `true`
(`## B1 — missing validation` is correctly rejected).

**Cause:** the ID regex is the base regex whose lookahead `(?=\s|[|:.)—–-]|$)` was written for IDs
anchored at the start of a heading/bullet/table cell. Used unanchored on prose, it does not treat
`,`, `;`, `'`, `?`, `!` or `/` as the end of an ID. `B1,` is not matched, `hidesFinding` is false,
and the declaration is accepted. The fix brief does name the `1bdf934` regex, but its own Spec 2
requires the declaration to count only when the trailing prose has **no ID**; reusing the anchored
delimiter set unanchored is what leaves the hole. **Suggested fix:** end the ID with a
non-ID-character boundary (for example `(?![A-Za-z0-9])`) or extend the lookahead with comma,
semicolon, apostrophe, question mark, exclamation mark and slash, and add regression cases for the
comma and apostrophe forms.

**Reproduction matrix** (direct import of each worktree's `src/review-gate.mjs`, `findings: []`):

| report | `f36c63c` | `1bdf934` | `8145bc2` |
|---|---|---|---|
| motivating accepted line | **false** | true | true |
| `No findings. See B1, which is blocking.` | false | true | **true** |
| `No findings.\nSee B1, which is blocking.` | true | true | **true** |
| `No findings. Missing validation is blocking.` | false | true | **true** |
| `No findings. Blocking: missing input validation.` | false | true | false |
| `No findings. (should-fix) x` | false | true | false |
| `No findings.\nSee B1 for details.` | true | true | false |
| `No findings. Clean prose.\nNone. See B1.` | false | true | false |
| motivating real report (full file + verdict) | false | true | true |

### D2 — the positive-severity test only recognises `severity:` and bracketed severity (should-fix)

`src/review-gate.mjs:90`, consumed at `:107` and `:114`. **Concrete scenario, verdict
`{"findings": []}`:**

```markdown
## Findings
No findings. Missing validation is blocking.
```

returns `true` at head (and on `1bdf934`); `f36c63c` returned `false` because it did not accept the
declaration at all. `No findings. Blocking finding: missing validation.` also returns `true`,
because the regex needs the colon immediately after the severity word, while `Blocking: …` is
correctly rejected. This is a residual of review B's B2 ("trailing prose positively declares a
severity-only finding"): B2's two literal examples are fixed, but a positive severity sentence
without the exact colon/bracket shape is still hidden. The fix brief defines only the narrow test, so
this is a should-fix follow-up rather than a brief violation; it still matters because the same-line
form was fail-closed at base. A negation-aware rule or a wider positive set (with the accepted
motivating line's negated `no blocking, should-fix, or note findings` still accepted) plus a test is
the follow-up.

### D3 — the unanchored ID test over-rejects ordinary digit-bearing prose (note)

`src/review-gate.mjs:89`. Fail-closed, so not blocking, but it is new reach compared with the
anchored parser: `The UTF-8 decoder is fine.`, `OAuth2 is wired.`, `the v2 endpoint is fine.`,
`Requires Node22 or newer.` and `sha256 is used for hashing.` all make a later clean-prose line fail
after a declaration. `All six tests pass.` and `buildCapabilities and scoreRow are wired.` pass.
The motivating report is unaffected: its findings line has no digit-bearing token and the full
report+verdict returns `true`. This is the kimi N1 class; the fix brief explicitly leaves it out of
scope, so I note it rather than block on it. If the fix later widens the ID boundary, it should keep
this over-rejection in mind (fail-closed is the safe direction, but it can hold legitimate reports).

### D4 — only one of the four RC1 assertions is red on `f36c63c` (note)

`test/review-gate.test.mjs:349-355` (the four assertions) and `:357-367` (the fix cases). On
`f36c63c` the three false-expecting RC1 assertions already return `false` for the wrong reason (the
accepted declaration is unrecognised, so the whole report is rejected before the bullet/verdict
checks matter). They therefore do not demonstrate the fail-closed path on main, though they are
useful guards on `1bdf934`/head. The fix brief's `Blocking:` / `(should-fix)` tests are red on
`1bdf934` (correct baseline) and green on `f36c63c`; the required "fails on main" assertion (the
accepted line) is red on `f36c63c` and fails for the right reason (whole-line declaration regex).
No change required for the brief's acceptance; this is a test-quality note for the follow-up.

## Cross-check against review B (read after the findings above were written)

I wrote `D1`-`D4` and the verdict before opening
`agent/kimi/review-consistency-no-findings-prose-b/tasks/reviews/review-consistency-no-findings-prose-review-b-2026-12-02.md`.
The cross-check does not change them.

- **B1 (an earlier declaration lets a later declaration hide an ID) — literal case closed, class
  open.** The two named forms (`No findings. Clean prose.\nNone. See B1.` and
  `No findings.\nSee B1 for details.`) are `false` at `8145bc2` (they were `true` at `1bdf934`).
  The same class still passes when the ID is followed by punctuation outside the lookahead (D1):
  `See B1, which is blocking.`, `See B1; …`, `See B1's …`.
- **B2 (trailing prose positively declares a severity-only finding) — literal case closed, class
  open.** `No findings. Blocking: missing input validation.` and `No findings. (should-fix) x` are
  `false` at `8145bc2` (`true` at `1bdf934`). A severity sentence without the exact colon/bracket
  shape still passes (D2), e.g. `No findings. Missing validation is blocking.` and
  `No findings. Blocking finding: …`.
- **N1 (ordinary tokens rejected as IDs) — confirmed and extended; out of scope per the fix
  brief.** Kimi's `utf8` / `sha256` / `node22` forms are still `false` at head, and the unanchored
  scan now also rejects mid-line `UTF-8`, `OAuth2` and `v2`; the motivating report is unaffected
  (D3).
- **Test baseline — agrees.** Kimi's separate evaluation of the four RC1 assertions on `f36c63c`
  (all four return `false`; only the positive one fails its expectation) matches my D4.
- **Counts differ only by the new test:** kimi measured `1bdf934` at 82/82 focused and 1613/1613
  full; `8145bc2` adds one test in the fix round, and I measured 83/83 and 1614/1614.

## Checks performed

- `git diff --name-status f36c63c 8145bc2` → exactly `src/review-gate.mjs`,
  `test/review-gate.test.mjs`; `git diff --stat` → 2 files, +28/−1; `git diff --check` → clean.
- `node --check src/review-gate.mjs` → exit 0.
- Brief's focused verify: `node --test test/review-gate.test.mjs test/reviewer-gate.test.mjs` →
  **83 tests, 83 pass, 0 fail** (matches the lead's 83/83).
- `npm test` in the head worktree → **1614 tests, 1614 pass, 0 fail**, 0 cancelled, 0 skipped,
  0 todo, exit 0 (matches the lead's 1614/1614).
- `gate-push -C <head worktree> tasks/review-consistency-no-findings-prose-fix.md f36c63c 8145bc2
  --dry` → `{"verdict":"dry-ok","mode":"questions","asked":"tests","files":["src/review-gate.mjs",
  "test/review-gate.test.mjs"]}`; the model stage (which calls `https://api.typesafe.ai`) was not
  run because this review forbids external network. The lead's reported `gate-push accept` is taken
  as given.
- Direct `consistent()` probe importing the base (`f36c63c`-identical workspace file), `1bdf934`,
  and `8145bc2` modules; ran the lead's adversarial lines plus comma/semicolon/apostrophe variants,
  multiple declarations, a declaration outside `## Findings`, `### B1` heading, `## B1,` heading,
  `Blocking:`, `(should-fix)`, `Note:`, `UTF-8`, `OAuth2`, `v2`, `node22`, `sha256`, `B1 (blocking)`,
  `[B1]`, and clean-prose controls. The matrix above records the three-way results; the fix literals
  (`No findings. Clean prose.\nNone. See B1.`, `No findings.\nSee B1 for details.`,
  `No findings. Blocking: …`, `No findings. (should-fix) x`) are all `false` at head.
- The four RC1 assertions on `f36c63c`: accepted → `false` (red, right reason); `No findings. S1 …`
  → `false`; `accepted + '- item'` → `false`; `accepted` + one verdict finding → `false` (the last
  three already false on base, hence D4).
- Full motivating report `tasks/reviews/capabilities-credit-isolation-codebuddy-review-2026-12-01-d8ec7a4b9db43176.md`
  + its `findings: []` verdict → `consistent() === true` at head.
- Read the whole of `consistent()` at head (`src/review-gate.mjs:80-144`), both commit diffs
  (`f36c63c..1bdf934`, `1bdf934..8145bc2`), and both new tests.
- Karpathy rule 10: surgical change, no new abstraction/dependency, no unrelated edits; the added
  tests are the goal-driven verify step and the suite is green. The fail-open in D1 is the
  substantive exception.

## Areas not verified

- The `gate-push` model stage was not run (external network forbidden); only the offline scope stage
  was executed. The lead's `gate-push accept` is unverified here.
- No live review job / `readVerdicts()` / assessor tick was exercised; the change was verified at
  the `consistent()` unit and compiled-suite level only.
- No exhaustive fuzz of every report shape; I used the lead's cases plus punctuation, severity,
  version-token, heading-level and multiple-declaration probes. Other real clean reports beyond the
  motivating one were not replayed.
- The exact `positiveSeverity` bracket form and the rest of the unchanged parser (`:116-144`) were
  read but not independently re-derived for every severity/heading combination; the existing test
  suite covers those.
