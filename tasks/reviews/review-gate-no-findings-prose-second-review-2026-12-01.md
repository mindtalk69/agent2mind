# Second independent review: review gate "No findings." prose + accept after gate hold (RG1)

- Reviewed: branch `agent/codex/review-gate-no-findings-prose-r1d6b62b7622c4095`, head `f25c0b5` against base `69413db`
- Brief: `tasks/review-gate-no-findings-prose.md`
- Verdict: **accept** (no blocking findings; two notes below, both fail-closed or pre-existing)
- This review was written without reading the first reviewer's report.

## Scope inspected

- `git diff 69413db f25c0b5` (4 files: `src/review-gate.mjs`, `src/assessment.mjs`, `test/review-gate.test.mjs`, `test/reviewer-gate.test.mjs`)
- Full `consistent()` in `src/review-gate.mjs:80-144` and base version from `git show 69413db:src/review-gate.mjs`
- `decide({decision:'accept'})` in `src/assessment.mjs:1095-1106` and base version (`~1095-1102`)

## Findings

### N1 — Bare ID-shaped prose outside any Findings section is silently ignored (note)

`src/review-gate.mjs:108-114` — the `if (!entry)` branch only rejects an ID-shaped line when `section` is set.
Concrete scenario: `## Findings\nNo findings.\nSummary.\n## Checks\nB1 — Smuggled` with verdict `findings: []`
returns `true` on both head and base (probe confirmed `base: true head: true`). A `### B1 — ...` heading in the
same position is still caught (parsed as a finding everywhere, then fails the verdict-size check), so exploiting
this requires violating the reviewer format instructions (`### <id> — <summary> (<severity)>` headings), and a
human still reads the report. Pre-existing behavior, unchanged by this diff, fail-open only in a contrived shape:
not blocking, recorded so the lead can decide whether a follow-up should parse prose IDs section-independently.

### N2 — A "None." detail line inside a finding arms declaredNoFindings for the rest of the parse (note)

`src/review-gate.mjs:101-107` — the `declaredNoFindings = true` assignment runs whenever `noFindings` matches,
even while `inFinding` is true. Concrete scenario: `## Findings\n### B1 — x (blocking)\nSome detail.\nNone.\n
### B2 — y (blocking)` with verdict `[B1, B2]` returns `true` on base and `false` on head (probe confirmed).
The head behavior is the fail-closed direction the brief requires ("keep it fail-closed for everything not
listed"), and the input is contrived (a standalone `None.` detail line between two real findings), so this is not
a spec violation — recorded so the lead can decide whether the flag should only be set when `!inFinding`.

## Why the lead's two questions resolve to accept

1. `consistent()` after "No findings.": every non-prose line shape still fails in the same section — verified by
   probe: `B1 — ...` prose-ID, `- bullet`, `1.`/`2)` ordered items, `| table |`, `> quote`, `---`/`***` rules,
   `### nested heading`, fenced block, `- N1` bullet and `### N1` heading even when the verdict names `N1`, and
   prose with no "No findings." at all. Section/heading resets (`src/review-gate.mjs:118-122,125-132`) only clear
   the prose tolerance; they cannot smuggle a finding past the verdict because any parsed finding still lands in
   the findings map and the final size/equality check (`src/review-gate.mjs:142-143`) requires `findings: []`.
   The only gap is N1 above, which predates this change.
2. `decide` accept from `awaiting-orchestrator`: the else-branch requires all three of state
   `awaiting-orchestrator`, truthy non-Hermes `by`, and `steps.reviewGate.jobs` as an array containing the
   `review:<id>` from the note — verified by probe: `hermes (review gate)`, bare `Hermes`, missing/empty `by`,
   unknown review id, `reject` instead of `accept`, a note with no ref, and a JEV-held job without `reviewGate`
   are all refused with the job left untouched. `verifying`/`dispatched` behavior is byte-for-byte the base
   semantics (first ref wins; explicit authority alone suffices with `reviewRef: null`).

## Checks performed

- `node --check src/review-gate.mjs && node --check src/assessment.mjs` — clean.
- `node --test test/review-gate.test.mjs test/reviewer-gate.test.mjs` — 81 passed, 0 failed.
- `npm test` — 1570 passed, 0 failed.
- Real fixture: `consistent(notices-overlap report, its verdict)` is `false` on base, `true` on head; with an
  extra `N1` finding in the verdict it is `false` on head.
- Throwaway probes (kept outside the repo, `/tmp/rg1-probe-consistent.mjs`, `/tmp/rg1-probe-decide.mjs`,
  `/tmp/rgbase-consistent.mjs`): 21/22 consistent cases as expected (the 1 exception is N1, documented above);
  11/11 decide cases as expected.
- No implementation or test files touched; only the two files below were written.

## Areas not verified

- The first reviewer's report (deliberately unread before writing this verdict).
- A live end-to-end gate hold through Hermes/JEV dispatch (no servers per constraints; covered at unit level).
- No external evidence lookups; none apply to this change.

## Files

- tasks/reviews/review-gate-no-findings-prose-second-review-2026-12-01.md
- tasks/reviews/review-gate-no-findings-prose-second-review-2026-12-01.verdict.json
