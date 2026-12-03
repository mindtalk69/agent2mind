# Task: security review of GW2 (A2A caller authentication)

Type: review

## Goal
Independently review the Orchestrator's own implementation of GW2 (written under a recorded §5
exception, because auth is never delegated). Branch `agent/claude/a2a-caller-auth`, base `main`
(diff: `git diff main...agent/claude/a2a-caller-auth`). Contract: `docs/a2a-gateway.md` §2 and §9,
plan `tasks/a2a-gateway-plan.md` (GW2 row). GW1's `authenticate(req)` interface is in
`tasks/a2a-gateway-core.md`.

Files:
- tasks/reviews/a2a-caller-auth-security-review-2026-12-03.md
- tasks/reviews/a2a-caller-auth-security-review-2026-12-03.verdict.json

## What to check (security first)
- Token handling: generation strength, storage (hash only, 0600 file, 0700 dir), atomic write, no
  plaintext in any file, log or return value except addCaller's one-time return.
- Comparison: constant time; no early exit that reveals which caller matched.
- Loopback trust: `local` only for a true loopback peer with no Authorization and no proxy headers;
  a bad token from loopback is not downgraded to local. Think about IPv6 forms and proxies.
- Rate limiting: per-peer before any token compare, per-caller after; unbounded memory growth of the
  limiter maps under many distinct peers (report if it matters at this scale).
- Failure modes: unreadable/corrupt callers file must never authenticate anyone (expect 503/401).
- Audit log: only whitelisted fields; control characters neutralized.
- Anything in the contract not covered (the 20-open-proposals cap is intentionally left to the gateway).

## Output
Use docs/review-verdict.md. For every finding use a heading `### <id> — <summary> (<severity>)`;
severity blocking, should-fix or note; the JSON lists exactly the same ids and severities. When there
are no findings, write the line `No findings.` under the Findings heading.
verdict JSON: task=a2a-caller-auth, reviewer=<agent>/<model>, base=90218d4cc397e6fc2266dab58a2f9a5bc70fe7e4, head=ee3d289123d34d8553753222f07453106f73bd65.

## How to verify
```bash
node -e 'JSON.parse(require("node:fs").readFileSync("tasks/reviews/a2a-caller-auth-security-review-2026-12-03.verdict.json","utf8"))'
```

## Constraints
- Independent review; never edit implementation files. Do not merge or push.
