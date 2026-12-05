# Independent review: PRD-SYNC status sync

- Task: `prd-status-sync`
- Reviewer: codebuddy/hy3
- Base: `0024da30821c71d10da6d78867187afe46f074b8`
- Head: `248be68caacfd91960e5a005bd689b308c2f00f5`
- Diff reviewed: `git diff 0024da30821c71d10da6d78867187afe46f074b8 248be68caacfd91960e5a005bd689b308c2f00f5`
- File under review: `docs/prd/2026-11-27-autonomous-loop.md` only

Verdict: **accept** — no blocking findings. Two non-blocking findings below.

## Scope and assumptions

The deliverable is a documentation-only status sync: prefix every Work plan row with
`Done` / `Partly done` / `Open`, cite only dates and SHAs backed by `tasks/ROUTING-LOG.md`
or git history, keep the four table columns, and touch only the PRD. I treated the PRD's
pre-existing status prefixes (T2–T4, T8, T10b+, T10c, T10d, T11, T11b, T12, T32, T33)
as out of scope for rewriting, and judged the changed rows against the routing log and
the cited commits. I did not attempt to re-decide reviewer verdicts recorded elsewhere.

## Checks performed

1. **Original acceptance verification passed.** The supplied `awk` check over
   `docs/prd/2026-11-27-autonomous-loop.md` exited 0: no `bad columns` and no
   `no status` lines. All 48 Work-plan rows (including the 12 unchanged rows) start
   with `**Done**`, `**Fixed**`, `**Code done**`, `**Partly done**` or `**Open**`.
2. **Only the PRD changed.** `git diff --name-only <base> <head>` and
   `git diff --name-only HEAD~1` both return exactly
   `docs/prd/2026-11-27-autonomous-loop.md`. Diff stat: 1 file, 40 insertions, 38 deletions.
3. **Columns intact / surgical edit.** A per-row Python comparison of base vs head
   confirmed all 48 row IDs are identical, the Capability and Depends-on cells are
   byte-identical on every row, and for each of the 36 changed rows the head's Task cell
   is exactly the base Task cell with a status prefix prepended. The only other changes
   are the header (`draft r8` → `draft r9`) and one provenance footer line.
   The T25 row also escapes two pipes inside inline code (`accept|reject` →
   `accept\|reject`, `blocking|should-fix|note` → `blocking\|should-fix\|note`);
   this preserves the rendered table and is consistent with the `awk` check.
4. **Every added SHA is real.** Extracted all 30 seven-hex SHAs from added diff lines;
   `git cat-file -e <sha>^{commit}` succeeded for all 30, and each `git log -1` subject
   matches the task it is attributed to (e.g. `680c397` = codex T0+T18,
   `d07dd26` = copilot T1, `85bb70d` = codex T6, `b808d33` = codex T13,
   `f1e61c0` = copilot T13c, `9847991`/`f90e35f` = T14/T15 reviews,
   `d6dd02b`/`801c993` = role-effort-fallback, `222bbc0` = T10d+).
   28 are found only via git log, 2 (`34f89d1`, `d6dd02b`) are also in the routing log;
   the criterion allows either source.
5. **Every added date is evidenced.** Added dates `2026-11-21`, `2026-11-27`,
   `2026-11-28`, `2026-11-29`, `2026-11-30`, `2026-12-01` all occur in
   `tasks/ROUTING-LOG.md`.
6. **Status assignments cross-checked.** For every changed row the cited merge subject
   and routing-log entry agree with the assigned status: the `Done` rows all have a
   merged commit and reviewer acceptance; `T27b` is correctly `Partly done` —
   `git log -1 --format=%B 8133b57` states "PRD T27b for the other assessor test files";
   `T20`/`T22` are `Partly done` behind the partial R5a merges; `T5`, `T6b`, `T7`, `T9`,
   `T16`, `T21`, `T30` are `Open` with no completion record found in the routing log or
   git history; `T24` is `Done` on the routing-log operator fix plus the workaround.

## Findings

### S1 — T13e is marked Done on a merge that does not contain its requested work (should-fix)

`docs/prd/2026-11-27-autonomous-loop.md:114` marks T13e
`**Done 2026-11-29** (codex; merge 0c231b5; muse + dsh accept)` while the row itself
still asks to "add a compaction that writes a new file and renames it".
`git show --stat 0c231b5` touches only `src/audit-schedule.mjs`, `src/scan.mjs`,
`src/server.mjs` and `test/scan-async.test.mjs` — the yields/inventory/OpenRouter
startup work described in `tasks/ROUTING-LOG.md:143`. It does not touch the assessment
store cache, and no compaction implementation exists in `src/` or `test/`
(`git log --all --grep=T13e` finds only the T13e brief and this merge). The cited
evidence therefore supports the flaky-test/startup portion, not the store-cache
compaction. `Partly done` with the outstanding item named would match the evidence
standard applied to T27b and T20. This is not blocking: the structural acceptance
criteria all pass and the routing log does label the merge "+ T13e".

### N1 — T20's "no merge evidence" parenthetical is imprecise about runtime fit (note)

`docs/prd/2026-11-27-autonomous-loop.md:124` lists "runtime-fit/live-test/minimum-class/
JEV gate plus the Settings caveat card, with no merge evidence" as remaining for T20.
`src/role-validate.mjs:78-82` does implement an orchestrator runtime-fit check, tied in
a comment to the same 2026-11-27 incident, and the reviewer-native-role work that
touched this file was merged (`8a492a8`, `tasks/ROUTING-LOG.md:220-223`,
`d6dd02b`-lineage integration). The `Partly done` status itself is correct — grep finds
no JEV or minimum-class gate — but the blanket "runtime-fit ... no merge evidence"
wording overstates what is outstanding. Worth a small correction so the PRD stays a
reliable evidence index.

## Unverified areas

- I did not re-run the reviewers' own verdicts or re-execute the merges; agreement was
  checked at the level of commit subjects, commit contents for the two questionable rows,
  and routing-log entries.
- `T5` remains `Open` although downstream `T6` (`Depends on T5`) is `Done`; no T5
  completion record exists in the log, so the sync is internally consistent with its
  stated evidence, but the dependency column still reads oddly.
- The full `npm test` suite was not run: the reviewed change is documentation-only and
  no source or test file changed. The supplied acceptance verification was run and passed.
