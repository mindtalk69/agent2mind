# Task: R1 decision profiles, fix and finish (role-profiles R1, attempt 2)

Type: core

## Goal
Continue `agent/goose/rp-r1-decision-profiles-b`, which is your own commit `ce0183f`. The first
attempt timed out at 60 minutes with one commit. These are the orchestrator review findings on that
commit. The original brief is `tasks/rp-r1-decision-profiles.md`; everything in it still applies.

- **B1 (blocking): existing tests were deleted or rewritten.** `test/assessor-fallback.test.mjs`
  lost existing assertions:
  - the `assert.deepEqual(result.primary, ...)` checks;
  - the `assert.equal(received, args)` checks;
  - the no-evidence skip test (`skipped.outcome`, `skipped.error`, `noEvidenceDetail('missing')`,
    `maiCalls === 0`).

  The brief requires existing assessor tests to stay green **with no assertion edits**. Fix:
  1. Run `git checkout main -- test/assessor-fallback.test.mjs`.
  2. Add your new profile tests **after** the existing ones.
  3. If an existing test fails, your source change altered no-profile behaviour. Fix the source, not
     the test.
- **B2 (blocking): no-profile behaviour must stay byte for byte as today.**
  - With no `config.profile`, `assess()` in `src/assessor.mjs` must return exactly what it returns
    on `main`: the same keys, `decidedBy`, `primary`, `fallback`, `via`, and the same `checkDecision`
    arguments.
  - Your rewrite changed about 100 lines of `assess()`. Keep the old code path for "no profile", and
    put the profile chain in a separate function, for example
    `assessWithProfile(input, config)`, called only when `config.profile` is set.
- **B3: the `createAssessor` `jev:` wrapper** (`src/assessment.mjs` around line 1112) is now one very
  long ternary. Make it readable:
  `jev: (input, profile) => (overrides.assess || assess)(input, { ...base, ...(profile ? { profile } : {}) })`,
  where `base` is today's object.

Files (unchanged from the original brief):
- src/decision-profile.mjs
- src/role-config.mjs
- src/assessor.mjs
- src/assessment.mjs
- test/decision-profile.test.mjs
- test/assessor-fallback.test.mjs

## Context
- Skills to load: none.
- Commit early: commit after B1, again after B2, then after the tests pass. A timeout with commits
  can be continued; a timeout without them is lost.
- Never use the real `~/.config` in tests. Set `AGENT2MIND_STATE` and `AGENT2MIND_ROLES` to temp
  paths before a dynamic import.

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: moderate.
- Incorrect-result impact: high. Every routing assessment goes through `assess()`.
- Review depth: high-impact. An independent reviewer through Hermes, plus an orchestrator line
  review.
- Base: `agent/goose/rp-r1-decision-profiles-b`.

## Acceptance criteria
- [ ] `git diff main -- test/assessor-fallback.test.mjs` shows **only added lines** (no `-` lines
      except context).
- [ ] `git diff main -- test/assessor.test.mjs` is empty.
- [ ] `npm test` gives 0 fail. Report the counts.
- [ ] `~/.config/agent2mind/env.sh` is unchanged by your test runs (`wc -l` before and after).

## How to verify
```bash
for f in src/decision-profile.mjs src/role-config.mjs src/assessor.mjs src/assessment.mjs; do node --check $f || exit 1; done
test -z "$(git diff main -- test/assessor-fallback.test.mjs | grep -E '^-[^-]')"
node --test test/decision-profile.test.mjs test/assessor-fallback.test.mjs test/assessor.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
