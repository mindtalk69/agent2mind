# Task: R1 decision profiles, fix 2: no-profile behaviour must stay identical (role-profiles R1)

Type: core

## Goal
These are the orchestrator review findings on `agent/goose/rp-r1-decision-profiles-fix`, your
5 commits. B1 (deleted assertions) is fixed, thank you. Merged onto current `main`, however,
`npm test` gives **8 failures**:
- `test/assessment-jev-policy.test.mjs`:
  - "JEV advisory routine policy: routine API error / timeout / missing key / no answer dispatches";
  - "high-impact API error holds";
- "JEV unsure policy: unavailable JEV";
- "JEV receives the real values from the snapshot, and the request names it";
- "pipeline persists identity, nullable probability and timestamp, including policy reuse".

Example: routine API error expected `jevOutcome === 'unavailable'`, actual `'escalate'`.

**Root causes:**
1. `resolveDecisionProfile()` always returns a profile, the implicit `default`, so `assessment.mjs`
   always passes `profile`, and **every** assessment takes the new `assessWithProfile` path, even
   with nothing configured. The original brief required behaviour with no configured profile to stay
   exactly as on `main`.
2. The profile path ignores what the old path honours (`src/assessor.mjs`, old lines 89–124):
   - `config.fallback === false` and `process.env.A2M_ASSESSOR_FALLBACK === 'off'` (no fallback);
   - the injected `config.assessMai` (tests inject it; the profile path calls the real one);
   - the same `primary` / `fallbackDetail` / `detail` shape on double failure.

**Change:**
1. `resolveDecisionProfile(policy, roles)`: when `roles.decisionProfiles` is absent or empty **and**
   `policy.decision` is unset, return
   `{ ok: true, implicit: true, name: 'default', provider: 'jev', fallback: ['mai-decision'], options: {} }`.
2. `src/assessment.mjs`: pass `profile` to `deps.jev` **only when `!profile.implicit`**. An implicit
   profile means the call is exactly as on `main`.
3. `assessWithProfile`:
   - honour `config.fallback === false` and `A2M_ASSESSOR_FALLBACK === 'off'` by trying only
     `profile.provider`;
   - use `config.assessMai || assessMai` and `config.checkDecision || checkDecision`;
   - on all-unavailable, return the same fields the old path returns (`outcome: 'unavailable'`,
     `primary`, `detail`, `fallbackDetail`), plus `profile: name`.
4. Add tests:
   - an explicit profile with `fallback: false` does not call MS Decision;
   - an explicit profile uses the injected `assessMai`;
   - an implicit profile leaves `deps.jev` called without `profile`.

Files (unchanged):
- src/decision-profile.mjs
- src/role-config.mjs
- src/assessor.mjs
- src/assessment.mjs
- test/decision-profile.test.mjs
- test/assessor-fallback.test.mjs

## Context
- Skills to load: none.
- **Run the full suite merged onto current main before you report**, not only on your branch:
  `git fetch . main:refs/tmp/main 2>/dev/null; git merge --no-commit --no-ff main && npm test; git merge --abort`.
  Your branch's base predates current main.
- Commit after each numbered change.
- Never use the real `~/.config` in tests.

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: moderate.
- Incorrect-result impact: high. Every routing assessment goes through this path.
- Review depth: high-impact. An independent reviewer through Hermes, plus an orchestrator line
  review.
- Base: `agent/goose/rp-r1-decision-profiles-fix`.

## Acceptance criteria
- [ ] `npm test` gives 0 fail on the branch **and** merged onto main. Report both counts.
- [ ] `git diff main -- test/assessor-fallback.test.mjs test/assessment-jev-policy.test.mjs` has no
      removed lines.
- [ ] `~/.config/agent2mind/env.sh` is unchanged by your test runs.

## How to verify
```bash
for f in src/decision-profile.mjs src/role-config.mjs src/assessor.mjs src/assessment.mjs; do node --check $f || exit 1; done
node --test test/assessment-jev-policy.test.mjs test/assessor-fallback.test.mjs test/decision-profile.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
