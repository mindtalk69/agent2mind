# Task: independent review of N1 reviewer-native-role (N2)

Type: review

## Goal
Review qwen's N1 (commit 4cf5b6e, merged as 776227d) against `tasks/agent-qwen-reviewer-native-role.md` and plan
`tasks/reviewer-native-role.plan.json` r1. Verdict accept or reject.

Files:
- tasks/reviews/reviewer-native-role-codebuddy.md
- tasks/reviews/reviewer-native-role-codebuddy.verdict.json

## Classification and review
- Impact moderate (the Apply gate). Base 19b9008, head 776227d. Read-only; write only the two report files.

## Scope
- Inspect `git diff 19b9008 776227d` (src/role-validate.mjs, src/server.mjs, public/roles.js + 3 test files); run `npm test` (lead: 1553/1553; gate-push accept 0.92).
- Check: "native" can never reach a file-writing role (orchestrator/hermes Apply) through primary OR fallback; the native test path never calls discovery or reads a key (WorkBuddy terms); an agent with ready !== true or a different model is refused; legacy string fallback entries on a native reviewer resolve to provider native and are checked against the scan; label is escaped; server uses the cached scan, not a fresh scan per request; reviewer fallback lookup in src/review-gate.mjs (lane.provider defaults to "native" in src/lane.mjs) stays consistent.
- Verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"reviewer-native-role","base":"19b9008","head":"776227d",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (reject needs a blocking finding; accept none). From YOUR OWN findings only.
- Out of scope - do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/reviewer-native-role-codebuddy.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/reviewer-native-role-codebuddy.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network; never read a provider key or probe WorkBuddy. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
