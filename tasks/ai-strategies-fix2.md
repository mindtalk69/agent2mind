# Task: AI Strategies, fix 2: the remaining review findings (continue your branch)

Type: core

## Goal
Continue `agent/muse/ai-strategies-fix`, your 6 commits; that is the workspace you start from. The
quality gate passed (2456 → 2467). The independent review: pi rejects, opencode accepts.

**pi B2 is overruled by the orchestrator.** The removed `.source` assertions follow from the B1
design the brief required, and you replaced each with an equivalent `strategySourceForProject` check.
Change nothing for it.

Fix these:

- **pi B1 (blocking).** In `public/strategies.js` `saveSnapshot()` (around line 235), saving into an
  **existing** strategy builds `rolesDoc` from `/api/roles/document`, the global roles, and so
  replaces that strategy's roles with the global ones.
  - Existing strategy: start from the **loaded revision's** stored `roles` document (the one shown in
    the detail panel), with every profile family, and change only the edited policy and description
    fields.
  - New strategy: keep using the global document.
  - Add a UI test: save into `balanced`, whose loaded revision has `roles.hermes.model:
    'rev-model'` while the global document has `'global-model'`; the POSTed body keeps
    `'rev-model'`.
- **pi S1.** `src/strategy-store.mjs` (around line 102): a malformed fallback entry is still dropped
  when the optional role has no primary provider or model. Reject it; never drop it. Add a test.
- **opencode F1.** Strategies apply at two gates only. Also route through
  `deps.readRoles({ project })`:
  - the recovery-path gate-review replacement (`src/assessment.mjs` around line 2153);
  - the decision-profile and owner resolution that reads roles for a job.

  Every remaining `deps.readRoles()` call that has a job or plan in scope passes its project. Add one
  test with a bound project whose strategy sets a decision profile, showing that the bound profile
  is used.
- **Notes (do them, they are small):**
  - F2: the header comment in `public/strategies.js` lists the right endpoints.
  - F3: add the reverse B4 precedence test (role `mandatory`, policy `disabled`); state which one
    wins and why in a code comment.
  - F4: the migration tool's revision description names the actual source file.

Files:
- src/strategy-store.mjs
- src/assessment.mjs
- public/strategies.js
- tools/migrate-roles-to-strategy.mjs
- test/strategy-store.test.mjs
- test/assessment-strategy.test.mjs
- test/strategies-ui.test.mjs

## Context
- Skills to load: none.
- Never touch `data/roles.json`, `data/agents.json`, `data/providers.json` or `data/strategy.json`.
- Never use the real `~/.config` in tests.
- Commit after each finding.

## Classification and review
- Required capabilities: core and ui. Impact: high (scheduler role resolution).
- Review: an independent reviewer through Hermes, plus an orchestrator line review.
- Base: main, continuing from `agent/muse/ai-strategies-fix`.

## Acceptance criteria
- [ ] No existing test line is removed beyond those already removed on your branch:
      `git diff agent/muse/ai-strategies-fix -- test/` has no `-` lines.
- [ ] `npm test` gives 0 fail and 0 todo. Report the counts.
- [ ] `git diff main -- data/roles.json` is empty.

## How to verify
```bash
for f in src/strategy-store.mjs src/assessment.mjs public/strategies.js; do node --check $f || exit 1; done
node --test test/strategy-store.test.mjs test/assessment-strategy.test.mjs test/strategies-ui.test.mjs
test -z "$(git diff agent/muse/ai-strategies-fix -- test/ | grep -E '^-[^-]')"
test -z "$(git diff main -- data/roles.json)"
npm test
```

## Recovery
- Budget: maxAttempts 1.
