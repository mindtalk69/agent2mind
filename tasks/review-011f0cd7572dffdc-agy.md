# Independently review a2a-client-adapter-fix: A3 fix: A2A client adapter after codebuddy reject (B1 HTTP+JSON URL) + agy should-fix

Implementation branch: agent/copilot/a2a-client-adapter-fix

Reviewed base: 2d1950a1355342ac1e41f1550e28fd13582c082f
Reviewed head: bd8ce06fc8fb7f968f326f1882231a3c9a018ec2
Review exactly this diff: git diff 2d1950a1355342ac1e41f1550e28fd13582c082f bd8ce06fc8fb7f968f326f1882231a3c9a018ec2

Original deliverable: src/runtimes/a2a.mjs + test/a2a-adapter.test.mjs fixed

Original Files: src/runtimes/a2a.mjs, test/a2a-adapter.test.mjs

Original acceptance criteria:
- B1 fixed with a test that fails on old code
- interface selection, content type, tenant, lane guard addressed
- new tests for HTTP+JSON, JSON-RPC error, token failure, https
- token never leaked; no new dependency; npm test green

Original verification: node --check src/runtimes/a2a.mjs && node --test test/a2a-adapter.test.mjs && npm test && git diff --exit-code package.json

Original constraints:


Inspect the implementation diff and surrounding context. Write only these files:
- tasks/reviews/a2a-client-adapter-fix-agy-review-2026-12-03-011f0cd7572dffdc.md
- tasks/reviews/a2a-client-adapter-fix-agy-review-2026-12-03-011f0cd7572dffdc.verdict.json

Write tasks/reviews/a2a-client-adapter-fix-agy-review-2026-12-03-011f0cd7572dffdc.verdict.json using docs/review-verdict.md: task=a2a-client-adapter-fix, reviewer=agy/gemini-4-hydrogen-high, base=2d1950a1355342ac1e41f1550e28fd13582c082f, head=bd8ce06fc8fb7f968f326f1882231a3c9a018ec2.

Write the verdict from your own findings; never copy another verdict file.

For every finding use a Markdown heading: ### <id> — <summary> (<severity>). Severity must be blocking, should-fix, or note. Include exactly the same finding ids and severities in the JSON. State explicitly when there are no findings.

Record checks performed and unverified areas. Follow .agents/skills/karpathy-guidelines/SKILL.md. Do not merge or push.

## A2A focus — re-review after your accept-with-should-fix and codebuddy reject
Earlier reports: tasks/reviews/a2a-client-adapter-agy-review-2026-12-03-48f0854856231969.md and tasks/reviews/a2a-client-adapter-codebuddy-review-2026-12-03-48f0854856231969.md. Check codebuddy B1 (HTTP+JSON URL) is fixed with a test that would fail on the old code, interface selection, application/json headers, tenant, against the merged docs/research/a2a-2026-12.md (A2A v1.0). A wrong wire name is blocking.