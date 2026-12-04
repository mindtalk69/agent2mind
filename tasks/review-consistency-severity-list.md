# Task: RC3 — "No blocking or should-fix findings." is a valid absence line

Type: core

## Goal
`consistent(reportMd, verdict)` (src/review-gate.mjs:80) recognises an absence line only when it names **one**
severity (`/^(?:(?:there (?:are|were) )?no (?:(blocking|should[- ]fix|note) )?findings|none)…/`, line 113). A line
that lists several severities does not match. It then counts as unexplained prose in the Findings section, and the
check fails (line 131). Hermes holds the gate with "report/verdict findings inconsistent" even though the report
and the JSON agree.

Real reports (worktrees under /home/orca/projects/.worktrees/agent2mind), each under `## Findings`:

| report | absence line | JSON findings | today |
|---|---|---|---|
| a2a-brief-text-fix-opencode-review-2026-12-04-18cb9183e3319cb6 | `No blocking or should-fix findings.` then `### N1 — … (note)` | N1 note | fails (gate held 2026-12-04) |
| provider-env-skipped-bindings-fix2-codebuddy-review-2026-12-02-0cb2182… | `No blocking or should-fix findings. One note:` then `### N1 — … (note)` | N1 note | fails |
| a2a-brief-text-review-a-2026-12-04 | ``No `blocking` or `should-fix` findings. Minor observations:`` then `### N1`, `### N2`, `### N3` (note) | 3 notes | fails |
| t25b-run-templates-fix-kimi-review-2026-11-29 | `No blocking, should-fix, or note findings. The changes stay within …` | none | fails |

`scripts/review-consistency-corpus.mjs` (read-only; committed with this brief) runs `consistent()` over every report
in those worktrees. Baseline 2026-12-04: **342 reports, 80 inconsistent**. Many of the 80 are genuine format errors
from before the report template and must stay failures.

Files:
- src/review-gate.mjs
- test/review-gate.test.mjs

## Classification and review
- Incorrect-result impact: high. This check gates every merge; a false *pass* lets a report hide a finding. Two
  independent reviewers.
- Base: main.

## Scope
1. The absence declaration accepts a **list** of severities: `no <sev>[, <sev>]* [,] (or|and) <sev> findings` and
   `no <sev> findings and no <sev> findings`, with each `<sev>` optionally in backticks or bold (markers are already
   stripped by `clean`). Single-severity and bare "No findings." / "None." behave exactly as today.
2. A list declaration is **qualified by that set**: a structured finding entry whose severity is in the set → fail;
   a JSON finding whose severity is in the set → fail; entries of other severities are allowed, as today's single
   `qualified` case allows them. A list naming all three severities means no findings at all, the same as `all`.
3. The trailing prose rule is unchanged: after the declaration sentence, `hidesFinding` still applies to the rest
   of the line. "One note:" and "Minor observations:" contain no severity word other than "note", which is allowed
   because note is not in the declared set. Make sure a trailing "note" is not treated as hiding a finding when note
   is outside the declared set, and that it **is** treated that way when note is inside the set.
4. No other rule changes: fences, tables, IDs in prose, duplicate ids, and the size/severity match at the end stay
   as they are.

## Acceptance criteria (each a test in test/review-gate.test.mjs)
- [ ] Each of the four excerpts above (copy the Findings section verbatim into the fixture, with a matching verdict)
      → `true`.
- [ ] `No blocking or should-fix findings.` + `### S1 — x (should-fix)` with S1 in JSON → `false`.
- [ ] `No blocking or should-fix findings.` with a JSON finding of severity `blocking` and no entry → `false`.
- [ ] `No blocking, should-fix, or note findings.` + any `### N1 … (note)` → `false`.
- [ ] `No blocking findings and no should-fix findings.` + `### N1 … (note)` / N1 note → `true`.
- [ ] Every existing review-gate test passes unchanged.
- [ ] Corpus: `node scripts/review-consistency-corpus.mjs` after the change → its failing list is a **subset** of the
      baseline list (no report that passed before may fail now). Put the before/after totals in the commit message.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/review-gate.mjs
node --test test/review-gate.test.mjs test/review-gate-replacement.test.mjs
node scripts/review-consistency-corpus.mjs | tail -1
npm test
```

## Existing tests that touch this area
test/review-gate.test.mjs (55 `consistent(` calls across tests) and test/review-gate-replacement.test.mjs. Both must
pass unchanged; if one fails, stop and report.

**Known environment failure (rev 2, 2026-12-04).** Attempt 1 stopped before any change, because
`asynchronous dispatch maps nonzero exits to exit codes and output tails` (test/review-gate.test.mjs:952) got an empty
child-process output tail inside the codex sandbox. The same test passes on main outside the sandbox (77/77,
checked by the Orchestrator). Treat that one test as an environment failure: do **not** stop for it. Name it in your
report and in the commit message. Any other failing test still means stop and report.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
