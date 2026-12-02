# Task: RC1 fix round 2: judge no-findings prose by words, not punctuation patterns (RC1-fix2)

Type: core

## Goal
Branch `agent/grok/review-consistency-no-findings-prose-fix-r755afcabaeffac7c` (head 8145bc2, base f36c63c). Re-review
(dsh, `agent/dsh/review-consistency-no-findings-prose-r2`, `tasks/reviews/review-consistency-no-findings-prose-review-r2-2026-12-02.md`)
**rejects**; read it with `git show`. With `findings: []` these pass on 8145bc2 but must be inconsistent:

- **D1:** `No findings. See B1, which is blocking.` — the unanchored `findingId` lookahead does not accept `,` `;` `'` `!`
  after the ID; same on later prose lines.
- **D2:** `No findings. Missing validation is blocking.` and `No findings. Blocking finding: missing validation.` — the
  positive-severity test only knows `word:` and `(word)`.

Pattern-by-pattern patching keeps leaking. Change the rule so it no longer depends on punctuation around IDs or
severity words. Over-rejecting ordinary prose (D3: `UTF-8`, `OAuth2`, `v2`) is acceptable: it fails closed and the
reviewer can write a plainer line.

Files:
- src/review-gate.mjs
- test/review-gate.test.mjs

## Spec
1. Define one helper `hidesFinding(text)` used for (a) the trailing prose of a no-findings declaration and (b) every
   later non-heading line in a section after a declaration. It returns `true` when, after removing `*` and backticks:
   - removing every negated severity list — `no` followed by one or more of `blocking`, `should-fix`/`should fix`,
     `note` (separated by `,`, `or`, `and`) followed by `findings` or `issues`, case-insensitive — the remaining text
     still contains any of the words `blocking`, `should-fix`, `should fix`, `note`, `notes` (word boundaries,
     case-insensitive); or
   - the text contains any token with a letter and a digit (`/\b(?=\w*[A-Za-z])(?=\w*\d)[\w-]+\b/`), whatever follows it.
2. Replace the `findingId`/`positiveSeverity` checks added in 8145bc2 with this helper. Nothing else changes.

## Acceptance criteria
- [ ] Test (fails on 8145bc2): `No findings. See B1, which is blocking.`, `No findings.\nSee B1; it matters.`, `No findings. Missing validation is blocking.`, `No findings. Blocking finding: missing validation.` → each `false` with `findings: []`.
- [ ] Test: the motivating line `**No findings.** There are no blocking, should-fix, or note findings for this diff. The suite is green.` → `true`, alone and followed by `All checks passed.`.
- [ ] Every other test in `test/review-gate.test.mjs` passes (adjust none of the existing assertions); `node --check src/review-gate.mjs`; `npm test` green.

## How to verify
```bash
node --test test/review-gate.test.mjs test/reviewer-gate.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read `~/.config/agent2mind/`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
