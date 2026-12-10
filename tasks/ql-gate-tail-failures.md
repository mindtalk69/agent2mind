# Task: gate rungs keep the failing test names (quality ladder follow-up)

Type: core

## Goal
On 2026-12-10 three quality gates (rp-r5-6b suite-merged, rp-r5-8b verify, rp-r6-docs verify)
failed with `# fail 1`/`# fail 2`, and each passed when the orchestrator re-ran the same command in
the worktree. The failing tests cannot be identified, because a rung keeps only the last 40 lines
of output: `src/quality-gate.mjs:65`
`const outputTail = (output) => output.trimEnd().split(/\r?\n/).slice(-40).join('\n');`
The node:test TAP summary sits at the end; the `not ok N - <name>` lines and their YAML diagnostic
blocks sit earlier and are cut.

Change `src/quality-gate.mjs`:
1. Add a `failures` field to a rung when its output contains TAP failure lines: an array (at most 20
   entries) of `{ name, detail }`, where `name` is the text after `not ok <n> - ` and `detail` is
   up to 12 following lines of its indented diagnostic block (`---` … `...`), each line trimmed to
   300 chars. Nested subtests: keep the innermost failing name and its parent's name joined with
   ` > ` when the TAP indentation shows nesting. Ignore `# TODO`/`# SKIP` lines.
2. Keep `tail` exactly as today (40 lines) for compatibility.
3. The hold summary that names a failed rung (the text "quality gate failed: <rung>: …") uses the
   first failure name when `failures` is non-empty instead of the last tail line.
4. Export the parser as `tapFailures(output)` for tests.

Files:
- src/quality-gate.mjs
- test/quality-gate-failures.test.mjs

## Context
- Pattern: `outputTail` and the `add()` rung builder in `src/quality-gate.mjs` (around lines 65 and
  101); existing tests in `test/quality-gate.test.mjs` must pass unchanged. Find where the hold
  summary text is built (grep "quality gate failed") — if it is outside `src/quality-gate.mjs`, do
  not change it; report the location in the commit message instead and leave item 3 undone.
- A real sample: `node --test test/exec-file.test.mjs` with a forced failure produces the TAP to
  model the fixture on; write fixtures as inline strings.

## Classification and review
- Capabilities: core. Complexity: moderate. Incorrect-result impact: moderate (diagnostics only;
  the pass/fail decision must not change).
- Review: independent reviewer through Hermes; orchestrator review before merge. Base: main.

## Acceptance criteria
- [ ] `tapFailures` returns names and detail for a top-level failure, a nested subtest failure
      (`parent > child`), ignores TODO/SKIP, caps at 20 entries and 12 detail lines.
- [ ] A rung with a failing command carries `failures`; a passing rung has none; `ok`/`exitCode`
      unchanged for the same inputs.
- [ ] `npm test` green; `node --check src/quality-gate.mjs`; no file outside `Files:` changes.

## How to verify
```bash
node --check src/quality-gate.mjs
node --test test/quality-gate-failures.test.mjs test/quality-gate.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No change to the pass/fail rules, rung order or commands. No new dependency.
