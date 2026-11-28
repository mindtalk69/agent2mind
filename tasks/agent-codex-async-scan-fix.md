# Fix: async-scan review S1 (explicit refresh must await) + N2 if trivial

Type: core
Base: branch `agent/codex/async-scan` (your branch, head c4b8514). Commit on top of it.
Review: `tasks/reviews/async-scan-review-2026-11-28.md` on branch `agent/codebuddy/review-async-scan` (verdict accept, 1 should-fix).

Files:
- src/server.mjs
- src/scan.mjs
- test/scan-async.test.mjs

## S1 (should-fix; the lead's brief was wrong here)
An explicit `?refresh=1` (and `updateClaudeMd`) must await the in-flight/fresh scan and return it; keep
stale-while-revalidate only for the automatic 15 s TTL path. Other requests during that refresh still get the
cached snapshot immediately (the < 200 ms test must stay green). Update the test that pins the old behaviour
(`test/scan-async.test.mjs` ~180, 'refresh returns last snapshot') and make sure the `REGISTRY.manual(...)` call
in the `/api/state` route uses the fresh capabilities.

## N2 (only if trivial)
`src/scan.mjs` ~130 passes `stdio` to promisified `execFile`, which ignores it, so stderr is buffered. If a
one-line fix exists (e.g. a larger `maxBuffer` on that call, or using `spawn` with stderr ignored), apply it;
otherwise leave it and say so.

## How to verify
```bash
node --check src/server.mjs && node --check src/scan.mjs
node --test test/scan-async.test.mjs
npm test
```

## Constraints
No other changes. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.

<!-- agent2mind: agent=codex branch=agent/codex/async-scan-fix base=agent/codex/async-scan -->
