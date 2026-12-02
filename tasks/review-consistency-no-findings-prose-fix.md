# Task: RC1 fix round: prose after a no-findings declaration must not hide a finding (RC1-fix)

Type: core

## Goal
Branch `agent/grok/review-consistency-no-findings-prose` (head 1bdf934, base f36c63c). Review B (kimi,
`agent/kimi/review-consistency-no-findings-prose-b`, `tasks/reviews/review-consistency-no-findings-prose-review-b-2026-12-02.md`)
**rejects**; read it with `git show`. With `findings: []` these pass on 1bdf934 but must be inconsistent:

- **B1:** `## Findings\nNo findings. Clean prose.\nNone. See B1.` — the second line's ID makes its own `noFindings` false,
  but `declaredNoFindings` is already true, and the anchored `id` check does not see `B1` mid-line, so the prose guard
  (`src/review-gate.mjs` ~113) lets it through. The same hole exists for any later prose line under a declaration
  (`No findings.\nSee B1 for details.`).
- **B2:** `## Findings\nNo findings. Blocking: missing input validation.` — trailing prose positively declares a
  severity-only finding.

The motivating line must stay valid: `**No findings.** There are no blocking, should-fix, or note findings for this
diff. The suite is green.` (negated severity words, no colon). Kimi N1 (`utf8`, `sha256`, `node22` rejected as IDs) fails
closed and stays out of scope.

Files:
- src/review-gate.mjs
- test/review-gate.test.mjs

## Spec
1. Define the unanchored finding-ID test once (the regex added in 1bdf934) and the positive severity-declaration test:
   a severity word followed by a colon, `(blocking|should[- ]fix|notes?)\s*:` (case-insensitive), or a bracketed
   severity `[(\[]\s*(blocking|should[- ]fix|note)\s*[)\]]`.
2. A no-findings declaration line counts only if its trailing prose passes both tests (no ID, no positive severity
   declaration).
3. While `declaredNoFindings` is true, every later non-heading line in that section must pass both tests on the whole
   line; otherwise `consistent()` returns `false`.
4. No other change. Existing tests and the four added in 1bdf934 stay as they are.

## Acceptance criteria
- [ ] Test (fails on 1bdf934): kimi's B1 report → `false`; also `No findings.\nSee B1 for details.` → `false`.
- [ ] Test (fails on 1bdf934): `No findings. Blocking: missing input validation.` → `false`; `No findings. (should-fix) x` → `false`.
- [ ] Test: the motivating line, alone and followed by a second clean prose line, → `true` with `findings: []`.
- [ ] Every other test in `test/review-gate.test.mjs` passes; `node --check src/review-gate.mjs`; `npm test` green.

## How to verify
```bash
node --test test/review-gate.test.mjs test/reviewer-gate.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read `~/.config/agent2mind/`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
