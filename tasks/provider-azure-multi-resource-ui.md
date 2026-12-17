# Task: show the Azure resource name wherever an Azure provider is shown

Type: ui

## Goal
With more than one Azure Foundry provider the dashboard shows the same "azure" or an opaque id
(`azure-openai-1`), so the operator cannot tell which resource a lane, binding or routing column
uses. Show the resource name (first host label of the endpoint, for example `malky-misqeot6-eastus2`)
next to the provider label for Azure-kind providers, in the Providers routing table headers, the
provider list and the binding dialog.

Files:
- public/provider-display.js
- public/index.html
- public/app.js
- test/provider-display.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: node; no browser needed for the pure helper tests
- Skills to load: none
- Complexity and ambiguity: low
- Incorrect-result impact: low (display only)
- Review depth: routine
- Independent reviewer: separate session, any assigned review lane except the implementer
- Base: main at the commit that adds this brief; this task may run in parallel with the core brief because it does not import `src/`
- Head or immutable artifact: fill at review handoff

## Scope
- In scope:
  - New `public/provider-display.js`, a pure module in the style of `public/run-tree-model.js` (an IIFE attaching `window.PROVIDER_DISPLAY`, importable by `node:test`). Export `azureResourceName(endpoint)` (first host label lowercased; `''` for empty, invalid or non-`.azure.com` hosts) and `providerDisplayName(provider, providers)` returning `label` when the provider is not Azure-kind, otherwise `label · resource` when `resource` is non-empty and differs from the label, else `label`.
  - `public/index.html`: one `<script src="/provider-display.js" defer></script>` next to the `run-tree-model.js` tag.
  - `public/app.js`: use `providerDisplayName` for the routing table column headers (the `columns` map near line 12553, which prints the raw id), the validated providers list name cell and the binding dialog provider logo and title (near line 1390). Keep `esc()` on every value and keep the provider id in `data-` attributes and `title` text so selection still works.
- Out of scope - do NOT touch:
  - `src/`, `data/`, `docs/`, any provider id or stored label (display only, nothing is renamed or saved)

## Acceptance criteria
- [ ] `azureResourceName` returns `malky-misqeot6-eastus2` and `fender-2765-resource` for the two fixture endpoints, and `''` for `''`, `not a url` and `https://api.openai.com/v1`
- [ ] `providerDisplayName` returns `malky-eastus2 · malky-misqeot6-eastus2` for the `azure-foundry` fixture, the plain label for an openrouter fixture, and no duplicate when label equals the resource name
- [ ] Routing table headers show the display name and keep the id as the cell `title`
- [ ] No provider id changes, no network call added, every interpolated value is escaped
- [ ] Existing tests and lint still pass

## How to verify
```bash
node --test test/provider-display.test.mjs
node --check public/app.js public/provider-display.js
npm test
```

## Review evidence
- Actual test results: fill at handoff
- Dependencies, assumptions and known limitations: display only; the resource name is derived from the endpoint, so a custom domain endpoint shows only the label
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)
