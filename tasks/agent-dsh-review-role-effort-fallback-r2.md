# Task: re-review of the RV1 fix on role-effort-fallback (RV1 r2)

Type: review

## Goal
Your RV1 review (tasks/reviews/role-effort-fallback-dsh.md) rejected head 0d7d44e with B1, S1, S2, N1. The lead fixed them
in commit f40245f. Check that the fix closes B1, S1 and S2 without new problems. Verdict accept or reject.

Files:
- tasks/reviews/role-effort-fallback-dsh-r2.md
- tasks/reviews/role-effort-fallback-dsh-r2.verdict.json

## Classification and review
- Impact high (Hermes config.yaml write). Base 0d7d44e, head f40245f. Read-only; write only the two report files.

## Scope
- Inspect `git diff 0d7d44e f40245f` (src/role-apply.mjs, src/role-validate.mjs, src/role-capabilities.mjs + their tests) and run `npm test` (lead: 1545/1545).
- Re-run your B1 reproduction (blank line and column-0 comment inside fallback_providers) on a temp copy and parse the result with PyYAML; also try: list at end of file, comment banner directly before the next key, apply with fallback [] (removal), CRLF input. The new rule: the replaced block runs to the next top-level key; blank/comment lines are held and kept only if the next key follows.
- S1: a malformed entry now gives "fallback entry N: model must be ..." - confirm /api/roles/apply returns 400 and writes nothing.
- N1 (writeClaudeRole string fallback) was deliberately not changed; it is follow-up F7. Do not re-raise it as blocking unless the route can reach it.
- Verdict file: `{"verdict":"accept|reject","reviewer":"dsh/<model>","task":"role-effort-fallback-r2","base":"0d7d44e","head":"f40245f",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (reject needs a blocking finding; accept none). From YOUR OWN findings only.
- Out of scope - do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/role-effort-fallback-dsh-r2.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/role-effort-fallback-dsh-r2.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network; never write to ~/.claude, ~/.hermes or the provider vault. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
