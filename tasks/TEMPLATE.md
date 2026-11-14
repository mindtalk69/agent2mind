# Task: <one-line title>

Type: <ui | api | core | perf | tail | migration | research | tests | review | docs | integration>

## Goal
What must be true when this is done, in 2-4 sentences, and why it matters.

<!-- gate-push reads the bullets under "Files:" to prove the diff stayed in scope.
     The label must sit at column 0, and no comment may sit between it and the bullets. -->
Files:
- path/to/file.ts
- path/to/file.test.ts

## Classification and review
- Required capabilities, tools, permissions and environment: ...
- Complexity and ambiguity: ...
- Incorrect-result impact: <low | moderate | high + concrete impact>
- Review depth: <routine | moderate | high-impact + rationale>
- Independent reviewer: <agent/model in a separate session and task, or pending + reason>
- Base: <exact base revision>
- Head or immutable artifact: <fill at review handoff>

## Scope
- In scope:
  - ...
- Out of scope - do NOT touch:
  - ...

## Acceptance criteria
- [ ] ...
- [ ] Existing tests and lint still pass

## How to verify
```bash
# the exact commands that must pass
npm test
```

## Review evidence
- Actual test results: ...
- Dependencies, assumptions and known limitations: ...
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files.

## Constraints
- No new dependencies unless listed here
- Do not change public APIs or function signatures unless stated above
- Match existing style; no unrelated refactors, renames or reformatting
- If something is ambiguous, choose the simplest option and note it at the end

<!-- agent2mind: agent=<id> branch=agent/<id>/<slug> base=<ref> -->
