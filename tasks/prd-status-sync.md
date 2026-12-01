# Task: bring the autonomous-loop PRD task statuses up to date from the evidence (PRD-SYNC)

Type: docs

## Goal
`docs/prd/2026-11-27-autonomous-loop.md` § "Work plan" marks only 16 of its 50 task rows Done, but `tasks/ROUTING-LOG.md`
and `git log main` show about 24 more merged (e.g. T0, T1, T6, T6b, T10a, T10a+, T10b, T13, T13b, T13c, T13d, T13e,
T14, T15, T17c, T17d, T18, T19, T20, T24, T25, T27, T28, T31). The operator asked for the PRD statuses to be correct
before the next tasks are picked. This is a documentation-only change.

Files:
- docs/prd/2026-11-27-autonomous-loop.md

## Spec
1. For every task row in the "Work plan" table, decide its status **only from evidence**:
   - `tasks/ROUTING-LOG.md` lines naming the task id (result column: merged / fixed / dropped / exception / sent back);
   - `git log --oneline main --grep '<id>'` merge and log commits;
   - review reports under `tasks/reviews/` and `docs/HANDOFF.md` ("Backlog", "Open items").
   Use word-boundary matches (`T13` must not match `T13b`).
2. Rows with a merge: start the Task cell with `**Done YYYY-MM-DD**` (date of the merge / routing-log line), then a
   short parenthetical `(agent; merge <sha>; reviewers)` as the existing Done rows do, and keep the original text after
   it. Rows already marked Done/Fixed: leave as they are unless the evidence contradicts them.
3. Rows partly done (some parts merged, some stated as remaining, e.g. T22, T29, T26, T17): start with
   `**Partly done YYYY-MM-DD**` and one sentence naming what remains, citing the source.
4. Rows with no merge evidence (expected: T5, T7, T9, T16, T21, T27b, T30, plus any the evidence shows): start with
   `**Open**` and, where the row has a dependency or decision (D1, D2), keep it visible.
5. Add one line under the table: `Statuses synced from ROUTING-LOG and git log on 2026-12-01 (PRD-SYNC).` Bump the
   header `Status:` revision from `draft r8` to `draft r9`. The T25 row contains unescaped `|` inside code spans, which
   splits it into extra columns; escape those as `\|` (GitHub table syntax) without changing the text otherwise. Change no other section, no task wording beyond the status
   prefix, and do not invent dates, shas or reviewers.
6. In the report at the end of your run (your commit message body), list each row you changed with its new status and
   the evidence (log line date or sha).

## Acceptance criteria
- [ ] Every Work plan row starts with one of `**Done …**`, `**Fixed …**`, `**Code done …**`, `**Partly done …**`,
      `**Open**`.
- [ ] Every Done/Partly done date and sha you added appears in `tasks/ROUTING-LOG.md` or `git log main`.
- [ ] Only `docs/prd/2026-11-27-autonomous-loop.md` changes; the table still parses as a Markdown table (same column
      count per row).

## How to verify
```bash
awk '/^\| *T[0-9]/ { line=$0; gsub(/\\\|/, "", line); n=split(line, c, "|"); if (n != 6) { print "bad columns: " c[2]; bad=1 } if (c[3] !~ /^ \*\*(Done|Fixed|Code done|Partly done|Open)/) { print "no status: " c[2]; bad=1 } } END { exit bad }' docs/prd/2026-11-27-autonomous-loop.md && test "$(git diff --name-only HEAD~1)" = docs/prd/2026-11-27-autonomous-loop.md
```

## Constraints
- Only the file above. Docs only; do not run servers; no external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
