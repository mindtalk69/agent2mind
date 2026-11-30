# Task: independent review of the role-effort-fallback integration branch (RV1)

Type: review

## Goal
Review the combined diff of plan `role-effort-fallback` r8 (tasks R1a-R6) on branch `claude/role-effort-fallback`
(base 4e51eba = main, head 0d7d44e) against `tasks/role-effort-fallback.plan.json`, `tasks/role-effort-fallback.R0.md`
and AGENTS.md "Current direction" (karpathy-guidelines). Verdict accept or reject. A second reviewer covers the same diff
independently; do not read its report.

Files:
- tasks/reviews/role-effort-fallback-dsh.md
- tasks/reviews/role-effort-fallback-dsh.verdict.json

## Classification and review
- Impact high (writes ~/.claude/settings.json and ~/.hermes config.yaml on Apply). Base 4e51eba, head 0d7d44e. Read-only; write only the two report files.

## Scope
- Inspect `git diff 4e51eba 0d7d44e` (23 files) and surrounding code; run `npm test` and report counts. Lead result at head: 1541/1541 pass.
- Focus (config writes and validation): src/role-apply.mjs writeClaudeRole (only model/effortLevel/fallbackModel touched; null effort keeps effortLevel; [] deletes fallbackModel; non-Anthropic fallback refused BEFORE any write; backup 600) and writeHermesModel (line-based YAML edit: model.default/model.provider; agent.reasoning_effort scalar only, dict form refused; existing top-level fallback_providers block removed without eating banner comments or the next key; SAFE_VALUE rejects YAML-injection values like "x\n  evil: 1", "a: b", "#c", quotes; unverified fallback provider refused). Try hostile inputs on a COPY of a config.yaml in a temp dir, never ~/.hermes or ~/.claude. src/role-validate.mjs validateEffortAndFallback + orchestrator Anthropic-only rule; src/server.mjs /api/roles/apply blocked path (400, nothing written) and GET /api/roles/capabilities (unknown role 400).
- Known, already logged as follow-ups (note only if you find them worse than described): backupFile millisecond name collision; Hermes PRIMARY provider not checked against the verified list; JEV request format.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"dsh/<model>","task":"role-effort-fallback","base":"4e51eba","head":"0d7d44e",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/role-effort-fallback-dsh.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/role-effort-fallback-dsh.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network; never write to ~/.claude, ~/.hermes or the provider vault (use temp copies / env overrides). Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
