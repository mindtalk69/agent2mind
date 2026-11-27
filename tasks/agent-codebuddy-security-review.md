# Task: security review of the server surface (PRD T14)

Type: review

## Goal
agent2mind will run autonomously and may later run root actions through a helper. Before that, an
independent read-only review of its attack surface: what an unauthenticated caller, a malicious
project file or a poisoned agent output could make it do.

Files:
- tasks/reviews/security-review-2026-11-27.md

## Classification and review
- Required capabilities: review (read code, run read-only commands). No code changes.
- Incorrect-result impact: high if a real hole is missed; findings are evidence for the orchestrator.
- Base: 2fa36d1

## Scope
- In scope, with file:line evidence for every finding:
  - src/server.mjs: token check on every route (which routes skip it, and why); CORS/Host checks;
    request body size limits; static file serving and any path built from request input (traversal).
  - POST routes: input validation, writes they perform, whether backups happen.
  - Every child-process call in src/ and bin/ (63 sites): argument origin, any user/project/agent
    data reaching argv, `shell` use, timeouts.
  - Secrets: provider vault (src/provider-vault.mjs, src/keys.mjs), anything that could log or return
    a key (API responses, coordination logs, errors).
  - Files read from project repos (fleet.json, briefs, AGENTS.md) that could steer behavior.
- Out of scope - do NOT touch:
  - Any implementation file. Write only the report file above.

## Acceptance criteria
- [ ] Each finding: severity (blocking / should-fix / note), file:line, concrete scenario, suggested fix.
- [ ] A list of checks performed and areas not verified.
- [ ] No implementation file changed (`git diff --stat` shows only the report).

## How to verify
```bash
git diff --stat 2fa36d1 -- . ':!tasks/reviews/security-review-2026-11-27.md' | tail -1
test -s tasks/reviews/security-review-2026-11-27.md
```

## Recovery
- Budget: project default (maxAttempts 2). Unknown cause with no commits: reassign.

## Constraints
- Read-only; do not run the server on 7317 or 7417; no network calls to external services.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md` (state assumptions; no speculative findings).

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/security-review base=2fa36d1 -->
