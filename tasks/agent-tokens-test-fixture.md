# Task: make the T1 token guard independent of git history (CI is red on main)

Type: tests

## Goal
`test/tokens.test.mjs` reads the base stylesheet with `git show faf6bbcbba7251a34c478ad2b7b45e642981243c:public/style.css`. CI checks out with `actions/checkout@v4` at depth 1, so that commit is absent and the test fails there ("path 'public/style.css' exists on disk, but not in 'faf6bbc...'"); main's CI has been red since the T3 merge `a62ff0d`. Commit that exact base file as a fixture and have the test read the fixture. The assertion itself must not change.

Files:
- test/tokens.test.mjs
- test/fixtures/style.base.css
- tasks/agent-tokens-test-fixture.md

## Classification and review
- Required capabilities: edit a test, run node, run git. Tools: shell. Permissions: none.
- Skills to load: none
- Complexity and ambiguity: low; the fixture must be byte-exact.
- Incorrect-result impact: low (test code), but a weakened guard would let a lost CSS declaration through, so the mutation check below is required.
- Review depth: moderate
- Independent reviewer: a separate session and agent, not the author
- Base: main at a62ff0d (branch agent/claude/tokens-fixture-base)
- Head or immutable artifact: fill at review handoff

## Scope
- In scope:
  - Create `test/fixtures/style.base.css` with exactly `git show faf6bbcbba7251a34c478ad2b7b45e642981243c:public/style.css` (byte for byte; do not reformat, trim or add a header).
  - In `test/tokens.test.mjs`: read that fixture with `readFileSync(new URL('./fixtures/style.base.css', import.meta.url), 'utf8')` instead of `execFileSync('git', ['show', ...])`. Remove the now-unused `execFileSync` import and `BASE` constant, or keep `BASE` only inside a comment that says the fixture is `public/style.css` at that commit. Change nothing else in the file: same helpers, same other tests, same assertion and failure message.
- Out of scope - do NOT touch: `public/`, `src/`, `.github/`, any other test, `data/`, `package.json`.

## Acceptance criteria
- [ ] `git show faf6bbcbba7251a34c478ad2b7b45e642981243c:public/style.css | cmp - test/fixtures/style.base.css` prints nothing (identical).
- [ ] `test/tokens.test.mjs` no longer imports `node:child_process` and runs no git command.
- [ ] The test passes in a depth-1 clone of your committed head with no network and no history (see verify).
- [ ] Mutation check, reported in your final message with the failing test names: (a) delete one declaration from `public/style.css` in a scratch copy, the "base declarations keep their selectors, values and multiplicity" test must fail; (b) change one value in `public/tokens.css`, the same test must fail. Restore both afterwards; the commit must not contain either mutation.
- [ ] Existing tests still pass: the full `node --test` has no new failures. (One test, "bound project resolves its strategy decision profile through the assessor roles (opencode F1)" in `test/assessment-strategy.test.mjs`, may fail in a checkout whose `data/` has uncommitted edits; in your clean worktree it must pass.)

## How to verify
```bash
git show faf6bbcbba7251a34c478ad2b7b45e642981243c:public/style.css | cmp - test/fixtures/style.base.css && echo identical
node --test test/tokens.test.mjs
node --test
# after committing, prove it works with no history:
rm -rf /tmp/shallow-tokens && git clone -q --depth 1 "file://$(git rev-parse --show-toplevel)" /tmp/shallow-tokens
cd /tmp/shallow-tokens && git checkout -q "$(git -C - rev-parse HEAD 2>/dev/null || true)"; node --test test/tokens.test.mjs
```
(In the shallow clone the checked-out head must be your commit, so clone the branch: `git clone -q --depth 1 --branch <your-branch> file://<worktree> /tmp/shallow-tokens`.)

## Review evidence
Fill at review handoff.
