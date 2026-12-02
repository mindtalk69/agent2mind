# Task: RC1 fix round 3: hyphenated finding IDs and same-level ID headings after a declaration (RC1-fix3)

Type: core

## Goal
Branch `agent/grok/review-consistency-no-findings-prose-fix2-r7cb6c9fa5bcbc526` (head 810deaa). Re-review (muse,
`agent/muse/review-consistency-no-findings-prose-r3`, `tasks/reviews/review-consistency-no-findings-prose-review-r3-2026-12-02.md`)
**rejects**; read it with `git show`.

- **H1 (blocking):** the letter-and-digit token test in `hidesFinding` (`src/review-gate.mjs` ~97) uses `\w*` lookaheads,
  which cannot cross `-`, so `None. See S-1.` (and `B-1`, `N-12`) passes with `findings: []`.
- **H3 (note, include it):** after a declaration, a same-level heading `## B1, missing check` escapes because the anchored
  `id` lookahead (~110) does not accept `,` `;` `!` `'` after the ID.

Files:
- src/review-gate.mjs
- test/review-gate.test.mjs

## Spec
1. In `hidesFinding`, the token test treats `-` as part of a token: a token is `[\w-]+` and it hides a finding when it
   contains at least one letter and at least one digit anywhere in it.
2. The anchored `id` regex accepts any of `, ; ! '` (in addition to the current set) after the ID.
3. No other change.

## Acceptance criteria
- [ ] Test (fails on 810deaa): `## Findings\nNone. See S-1.`, `## Findings\nNo findings.\nSee B-1 and N-12.` → `false` with `findings: []`.
- [ ] Test (fails on 810deaa): `## Findings\nNo findings.\n## B1, missing check` → `false` with `findings: []`.
- [ ] The motivating line (alone and followed by `All checks passed.`) still → `true`; every other existing test passes unchanged; `node --check src/review-gate.mjs`; `npm test` green.

## How to verify
```bash
node --test test/review-gate.test.mjs test/reviewer-gate.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read `~/.config/agent2mind/`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
