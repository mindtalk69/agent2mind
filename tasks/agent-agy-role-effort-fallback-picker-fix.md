# Task: fix - Save before capabilities load must keep stored effort and fallback (R6 fix 1)

Type: ui

## Goal
Review of 3af594b found one blocking issue. Until GET /api/roles/capabilities has answered for a card,
the card renders "Checking capabilities..." with no effort select and no fallback rows, so cfg(id) emits
neither reasoningEffort nor fallback. A Save in that window (or any Save while that request hangs) sends
the role without them, and the server stores fallback [] and effort null: the operator's saved fallback
list and effort are wiped silently.

Files:
- public/roles.js
- test/roles-ui.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: ui; node 22; no network in tests.
- Complexity and ambiguity: low.
- Incorrect-result impact: high - silent loss of saved settings.
- Review depth: moderate.
- Independent reviewer: dsh (RV1) and codebuddy (RV2) on the combined branch.
- Base: branch agent/agy/role-effort-fallback-picker at dispatch (exact sha in /srv/orca/briefs/agent2mind/<dispatch>.base)
- Head or immutable artifact: fill at review handoff

## Scope
- In scope (cfg(id) in public/roles.js):
  - When the card has no rendered effort select (capabilities not loaded yet, or effort null), emit the
    stored value: `filled(id).reasoningEffort` when it is a non-empty string.
    Exception: when capabilities ARE loaded and effort is null for this provider/model, do not emit it
    (the runtime does not support it; the server would reject it).
  - When the card has no rendered fallback picker because capabilities are not loaded yet, emit the stored
    `filled(id).fallback` unchanged (entries as stored). Once the picker is rendered, keep today's behaviour
    (rows in order; removing all rows clears the list). A 'fixed' role still emits no fallback.
- Out of scope - do NOT touch: src/**, other fields, layout.

## Acceptance criteria
- [ ] Test: capabilities fetch never resolves; Save posts the stored fallback list and effort unchanged
- [ ] Test: capabilities loaded with effort null; Save posts no reasoningEffort
- [ ] Test: picker rendered and all rows removed; Save posts no fallback (clears) - existing behaviour kept
- [ ] All existing roles-ui tests pass

## How to verify
```bash
node --test test/roles-ui.test.mjs
npm test
```

## Constraints
- No new dependencies; match existing style; no unrelated changes.
- If something is ambiguous, choose the simplest option and note it at the end.

<!-- agent2mind: agent=agy branch=agent/agy/role-effort-fallback-picker-fix base=agent/agy/role-effort-fallback-picker -->
