# Task: review of ST1b (no partial store after a missing file; clean CLI store errors)

Type: review

## Goal
Review branch `agent/codex/store-followups` (head 7b01e3a, base a4dcdff) against `tasks/store-followups.md`. Verdict accept or
reject. Note: gate-push flagged `test_skipped`; the lead found it is a false positive (`process.exit(` matches the gate's
`xit\(` pattern on re-indented lines); confirm no test is skipped. Write your own findings.

Files:
- tasks/reviews/store-followups-review-2026-12-03.md
- tasks/reviews/store-followups-review-2026-12-03.verdict.json

## Scope
- Inspect `git diff a4dcdff 7b01e3a` (store `write` in `src/assessment.mjs`, `src/hermes-cli.mjs`, tests). Run the brief's verify
  (lead run: 64/64 focused, 1684/1684 `npm test`).
- Check: a store that was loaded and then moved away refuses writes with the named error and creates no file; a
  never-loaded store is still created on first write; the supervisor tick reports the error without crashing; every
  `hermes-cli` command prints one `hermes:` line and exits non-zero on a store error, with no stack; the
  `hermes-cli.mjs` re-indentation changed no behavior (submit/decide/list/show/tick exit codes and output).
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"store-followups","base":"a4dcdff","head":"7b01e3a",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict with findings, checks performed and areas not verified.

## How to verify
```bash
test -s tasks/reviews/store-followups-review-2026-12-03.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/store-followups-review-2026-12-03.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read `~/.config/agent2mind/`. No servers. No network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
