# Task: independent review of the role-effort-fallback integration branch (RV2)

Type: review

## Goal
Review the combined diff of plan `role-effort-fallback` r8 (tasks R1a-R6) on branch `claude/role-effort-fallback`
(base 4e51eba = main, head 0d7d44e) against `tasks/role-effort-fallback.plan.json`, `tasks/role-effort-fallback.R0.md`
and AGENTS.md "Current direction" (karpathy-guidelines). Verdict accept or reject. A second reviewer covers the same diff
independently; do not read its report.

Files:
- tasks/reviews/role-effort-fallback-codebuddy.md
- tasks/reviews/role-effort-fallback-codebuddy.verdict.json

## Classification and review
- Impact high (writes ~/.claude/settings.json and ~/.hermes config.yaml on Apply). Base 4e51eba, head 0d7d44e. Read-only; write only the two report files.

## Scope
- Inspect `git diff 4e51eba 0d7d44e` (23 files) and surrounding code; run `npm test` and report counts. Lead result at head: 1541/1541 pass.
- Focus (runtime behaviour and UI): src/role-config.mjs fallbackList/normalizeRole/roleConfig (legacy string entries, dedupe vs primary, MAX_FALLBACK=3, provider-less entries resolve to the effective provider); src/role-capabilities.mjs vs the R0 evidence in tasks/role-effort-fallback.R0.md; src/mai-decision.mjs deployment walk (retry only on http_error/api_error, never on a parse/auth-style failure if that is wrong, fallback attempts logged, timeout) and src/assessor.mjs withMsRole; src/review-gate.mjs reviewersFor fallback order and implementer-lane skip; public/roles.js effort select + ordered fallback picker: stale capability responses (sequence guard), Save before capabilities load must keep stored effort/fallback, escaping of model ids in HTML.
- Known, already logged as follow-ups (note only if you find them worse than described): backupFile millisecond name collision; Hermes PRIMARY provider not checked against the verified list; JEV request format.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"role-effort-fallback","base":"4e51eba","head":"0d7d44e",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/role-effort-fallback-codebuddy.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/role-effort-fallback-codebuddy.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network; never write to ~/.claude, ~/.hermes or the provider vault (use temp copies / env overrides). Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
