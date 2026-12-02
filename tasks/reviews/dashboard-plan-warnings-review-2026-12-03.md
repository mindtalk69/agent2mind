# Review: dashboard-plan-warnings (DSH1d)

- **Reviewer:** `kimi/k3.1-pro`
- **Base:** `c0d3c12`
- **Head:** `b194105`
- **Brief:** `tasks/dashboard-plan-warnings.md`
- **Verdict:** **ACCEPT** — no blocking or should-fix findings.

## Scope and findings

The full diff contains exactly the three brief-listed files: `public/app.js` (+10/−3), `public/style.css` (+3), and new `test/plan-warnings-ui.test.mjs` (+41). Total: **54 insertions, 3 deletions**. `git diff --check c0d3c12 b194105` passes. No plan-request code, Apply logic, other view, dependency, or unrelated file changed.

**Findings: none.** The source-text assertions in the new test match the test pattern explicitly requested by the brief; they are not a defect. I also exercised the extracted `esc`/`renderPlan` functions directly rather than relying only on those assertions.

## Requirement checks

- **Escaping:** `public/app.js:9910` maps every warning through `esc(w)`; `esc` at `public/app.js:251` escapes `&`, `<`, `>`, double quotes, and single quotes. A direct warning containing an `<img onerror=...>` payload rendered only escaped text, with no raw `<img` in the HTML.
- **Ordering:** the warning block precedes the empty-state note at `public/app.js:9914` and precedes both changes and syncs at `public/app.js:9930`. Direct change and sync fixtures confirmed the DOM-string order.
- **Empty state:** with warnings and no changes, `public/app.js:9912-9914` renders “No file changes. Review the warnings above.” The original “Nothing to change — the strategy matches every writable target.” remains only in the no-warnings else branch at `public/app.js:9915-9917`. Both paths passed direct smoke checks.
- **Apply enablement:** the expression at `public/app.js:9933` is byte-for-byte unchanged. Base/head parity passed for six fixtures: null, empty, warning-only, change, symlink, and skip-only plans. Warnings alone do not enable Apply.
- **Styling:** `public/style.css:608-609` adds only `.plan-warn` and its line spacing, reusing the `.priv` border, background, radius, padding, color, and font size. The light/preset theme rule at `public/style.css:1921` reuses `--status-waiting-border`, `--status-waiting-bg`, and `--status-waiting-fg`.
- **Regression test:** `test/plan-warnings-ui.test.mjs:8-41` follows the requested source-reading pattern and covers warnings, `esc(`, revised empty text, `.plan-warn`, and its light-theme tokens.

## Verification

Run from a temporary `git archive` of `b194105` because this reviewer worktree's own HEAD does not contain the implementation; the archive was removed afterward.

```text
node --check public/app.js                         PASS
node --test test/plan-warnings-ui.test.mjs         4 tests, 4 pass, 0 fail
npm test                                           1666 tests, 1666 pass, 0 fail
                                                   0 cancelled, 0 skipped, 0 todo
                                                   exit 0, 45.863 s
direct renderPlan smoke                           PASS (escaping, ordering, both empty states,
                                                   Apply parity across 6 fixtures)
git diff --check c0d3c12 b194105                   PASS
```

## Unverified

- No real-browser visual inspection of dark/light themes or interaction with a live `/api/plan` response was performed; no server was started on 7317/7417 and no external network was used.
