# Task: shared profiles component (role-profiles R5 step 1)

Type: ui

## Goal
Plan `role-profiles` rev 2, task R5, step 1 of 8. The operator approved the R4 design
(`docs/design/2026-12-06-dashboard-refine.md`, §2 and §5 step 1) as written on 2026-12-10.

Today the Settings tab has exactly one profiles list: the Orchestrator profiles section in
`public/roles.js` (`profilesSectionHTML`, `renderProfiles`, `setProfileStatus`, `postProfile`,
`deleteProfile`, and the delegated click/submit handlers near the end of the file). Later steps add
Decision and Reviewer profile sections with the same list + form + status pattern.

Extract that section into **one role-agnostic renderer** inside `public/roles.js`, and make the
Orchestrator section use it. **The Orchestrator section's rendered HTML and behaviour must not
change.**

Shape (names are fixed; later briefs depend on them):

```js
// options: {
//   key,          // 'orchestrator' — used for element ids: `${key}-profiles`, `${key}-profile-form`, `${key}-profiles-status`
//   title, sub,   // heading and sub line
//   columns: [{ label, cell(name, profile) -> html string (already escaped) }],
//   fields:  [{ id, label, render(editing, editName) -> html string }],
//   canDelete(name, state) -> boolean,
//   read(form) -> profile object,   // builds the POST body's `profile`
//   endpoint,     // '/api/roles/orchestrator-profiles'
//   noun,         // 'orchestrator profile' (confirm and status text)
// }
function profilesSection(options) -> { html(state, editName, status), ... }
```

You may choose internal helpers freely, but:
- **Keep the existing element ids** for the orchestrator (`orchestrator-profiles`, `profile-form`,
  `profile-name`, `profile-agent`, `profile-provider`, `profile-model`, `profile-effort`,
  `profiles-status`) and the existing `data-profile-edit`, `data-profile-delete` and
  `data-profile-cancel` attributes. If your generic ids differ, map the orchestrator to these exact
  ids so the markup stays the same.
- The delegated click and submit handlers must dispatch to the right section by the section it
  happens in, so a second section later does not need new global handlers.
- Add three CSS classes to the `CSS` constant in `public/roles.js` (that is where `.rp-*` live, not
  `public/style.css`): `.rp-chips` (inline flex, gap 4px, wraps; children use the `.rp-tag` look),
  `.rp-default` (the ★ marker, `color: var(--amber)`), `.rp-field-error` (12px, `color:
  var(--error)`, under a field). Use only existing tokens. They are unused by the orchestrator for
  now.

Files:
- public/roles.js
- test/orchestrator-profiles-ui.test.mjs
- test/profiles-component-ui.test.mjs
- test/fixtures/orchestrator-profiles-section.html

## Context
- Pattern to copy: the existing Orchestrator section in `public/roles.js` and its test harness in
  `test/orchestrator-profiles-ui.test.mjs` (it loads `roles.js` in `node:vm` with a minimal DOM).
- **Before** you change `roles.js`, capture the current section HTML for the
  `DEFAULT_PROFILES_GET` payload of that test (once with no row being edited, once editing
  `gpt-lead`) and save both into `test/fixtures/orchestrator-profiles-section.html` (separate them
  with a line `<!-- editing gpt-lead -->`). The new test compares against this fixture.
- Vanilla JS, no build step, no framework, no new dependency. Every user-controlled value goes
  through `esc()`.

## Classification and review
- Capabilities: ui. Complexity: moderate (refactor with a byte-identical requirement).
- Incorrect-result impact: moderate (Settings is the operator's control surface).
- Review: independent reviewer through Hermes; orchestrator review before merge.
- Base: main.

## Acceptance criteria
- [ ] `test/orchestrator-profiles-ui.test.mjs` passes **unchanged in its assertions** (you may only
      add tests to it).
- [ ] New `test/profiles-component-ui.test.mjs`:
  - the orchestrator section HTML equals the fixture, both not editing and editing `gpt-lead`;
  - a second section built with the same renderer (a fake `key:'demo'`, two columns, one field)
    renders its own ids, and an edit click inside it does not change the orchestrator section;
  - submitting the demo form POSTs to the demo endpoint, not the orchestrator one;
  - the CSS constant contains `.rp-chips`, `.rp-default` and `.rp-field-error`.
- [ ] `npm test` green; `node --check public/roles.js`.
- [ ] No file outside `Files:` changes.

## How to verify
```bash
node --check public/roles.js
node --test test/orchestrator-profiles-ui.test.mjs test/profiles-component-ui.test.mjs test/roles-ui.test.mjs
npm test
git diff --stat main -- . ':!public/roles.js' ':!test/orchestrator-profiles-ui.test.mjs' ':!test/profiles-component-ui.test.mjs' ':!test/fixtures/orchestrator-profiles-section.html'   # must print nothing
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No API, server or schema change. No visual change to the orchestrator section.
- Do not touch `data/*.json`.
