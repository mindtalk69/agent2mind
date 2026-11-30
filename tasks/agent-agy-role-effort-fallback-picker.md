# Task: Settings effort select and ordered fallback picker (plan role-effort-fallback R6)

Type: ui

## Goal
Each role card's "Advanced settings" today has free-text inputs for reasoning effort and fallback models.
Replace them with controls that only offer values the role's runtime really supports: an effort select
filled from the server, and an ordered fallback picker built from the provider catalog. The backend
already validates and applies both (plan tasks R1a-R2b, R5a-R5b on this branch).

Files:
- public/roles.js
- test/roles-ui.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: ui; node 22; no network in tests (fetch is stubbed).
- Complexity and ambiguity: moderate; interfaces fixed below.
- Incorrect-result impact: moderate - a wrong save is blocked by the server check (R5b), but a picker that
  drops or reorders entries would silently change the operator's fallback order.
- Review depth: moderate.
- Independent reviewer: dsh (RV1) and codebuddy (RV2), separate sessions, after all plan tasks.
- Base: branch claude/role-effort-fallback at dispatch (exact sha in /srv/orca/briefs/agent2mind/<dispatch>.base)
- Head or immutable artifact: fill at review handoff

## Interfaces (fixed - do not change the server)
- `GET /api/roles/capabilities?role=<id>&provider=<id>&model=<id>` (src/server.mjs) returns
  `{ ok, roleId, effort: string[] | null, effortReason: string | null, fallback: 'models' | 'fixed' | null, maxFallback: 3 }`.
  Call it through the existing `api(url)` helper (public/roles.js ~line 180).
- Saved role fallback shape: `fallback: [{ provider, model }]`, ordered, max 3 (src/role-config.mjs `fallbackList`).
- Catalog: `state.providers` (id, label, models) and `modelsFor(providerId)` / `sortedModels(providerId)` in public/roles.js.

## Scope
- In scope (public/roles.js, `roleInner(id)` Advanced settings block ~line 380, `cfg(id)` ~line 276, change handler ~line 782):
  - Effort: replace `<input data-f="reasoning">` with `<select data-f="reasoning">` whose first option is
    "(not set)" (value "") followed by `effort` values. Fetch capabilities on first render of each card and again
    when that card's provider or model changes. When `effort` is null, render no select; render `effortReason` as
    plain text instead. Keep a saved value selected when it is in the list.
  - Fallback: replace `<input data-f="fallback">` with an ordered list of rows, at most `maxFallback`. Each row:
    a provider select (from `state.providers`) and a model select (that provider's models via `sortedModels`),
    plus move up, move down and remove buttons; an "Add fallback" button while fewer than `maxFallback` rows.
    Buttons need accessible labels.
  - When `fallback` is 'fixed' (jev-decision): show read-only text "Falls back to MS Decision" and no picker.
  - `cfg(id)`: emit `fallback` as `[{ provider, model }]` in row order (omit rows with no model);
    emit `reasoningEffort` only when a value is selected; never emit fallback for a 'fixed' role.
  - Remove the R1a bridge helpers `fallbackText` and `parseFallback`, and update their test
    ("fallback round-trip keeps each entry provider") to drive the new picker.
  - Editing effort or fallback marks the card dirty, like the other fields.
- Out of scope - do NOT touch:
  - src/** (server, validation and apply are done), other Advanced fields, the table view layout, CSS outside
    what the new controls need (inline CSS at the top of roles.js only).

## Acceptance criteria
- [ ] No free-text input remains for effort or fallback
- [ ] Effort select values come only from /api/roles/capabilities; when effort is null the reason is shown instead
- [ ] Changing a card's provider or model refetches capabilities for that card only
- [ ] JEV (fallback 'fixed') shows "Falls back to MS Decision", read-only; cfg() sends no fallback for it
- [ ] Saving keeps each fallback entry's provider and order; reorder and remove work; max 3 rows
- [ ] "Test and Test all never save or apply" test still passes unchanged
- [ ] New tests in test/roles-ui.test.mjs cover the criteria above; existing tests pass

## How to verify
```bash
node --test test/roles-ui.test.mjs
npm test
```

## Review evidence
- Actual test results: paste the pass/fail counts.
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files.

## Recovery
- Budget: project default (docs/agents/fleet.json policy.recovery).
- Unknown cause with no commits: reassign (project default).

## Constraints
- No new dependencies
- Do not change public APIs or server routes
- Match existing style; no unrelated refactors, renames or reformatting
- If something is ambiguous, choose the simplest option and note it at the end

<!-- agent2mind: agent=agy branch=agent/agy/role-effort-fallback-picker base=claude/role-effort-fallback -->
