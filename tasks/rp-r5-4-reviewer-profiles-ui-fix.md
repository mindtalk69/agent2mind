# Task: fix — Reviewer warn line, canParse fallback, stale status on Mode switch (R5 step 4 fix)

Type: ui

## Goal
Review of R5 step 4 (merged on main) by opencode, verdict accept with one should-fix and two notes
(`tasks/reviews/` verdict for review a4b7308d51292b9f):

1. **should-fix:** a successful save or delete replaces the reviewer section's data without the
   `invalid` map, so the "Some stored reviewer profiles are invalid" warn line disappears although
   the server still reports invalid stored profiles (the POST response carries `invalid`). Keep
   `invalid` from the POST response in the section data after every successful save/delete. Do
   it in the shared save path so any section whose response carries extra keys keeps them (copy
   every key the section's GET loader stores), not as a reviewer-only patch.
2. **note:** the Decision endpoint check uses `URL.canParse`, which older browsers lack; there it
   rejects every value. Fall back to `try { new URL(v) } catch {}` when `URL.canParse` is not a
   function.
3. **note:** a Mode switch clears field errors but leaves a stale status line ("Saved profile X" or
   a server 400 message). Clear the status line on a Mode switch too.

The orchestrator section stays byte-identical to `test/fixtures/orchestrator-profiles-section.html`.

Files:
- public/roles.js
- test/reviewer-profiles-ui.test.mjs
- test/decision-profiles-ui.test.mjs

## Context
- Base is main (step 4 is merged). Pattern: the existing save path (`postSectionProfile`) and the
  reviewer GET loader in `load()`.

## Acceptance criteria
- [ ] Reviewer test: GET returns one invalid profile → warn line shown; after a successful save
      whose response still has it in `invalid`, the warn line is still shown; after a response with
      `invalid: {}`, it is gone.
- [ ] Decision test: with `URL.canParse` removed, `https://example.com` passes and `ftp://x` and
      `http://exa mple.com` fail.
- [ ] Reviewer test: after a saved profile, switching Mode clears the status line.
- [ ] Existing UI test assertions unchanged; `npm test` green; `node --check public/roles.js`.

## How to verify
```bash
node --check public/roles.js
node --test test/reviewer-profiles-ui.test.mjs test/decision-profiles-ui.test.mjs test/profiles-component-ui.test.mjs test/orchestrator-profiles-ui.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No server or API change. No new dependency. Do not touch `data/*.json`.
