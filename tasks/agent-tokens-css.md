# Task: extract the dashboard design tokens into public/tokens.css (T1)

Plan: `command-deck-shell` r1, task T1 (docs/superpowers/plans/2026-12-14-command-deck-shell.md). Lane: ui.
**Repo: this repo (agent2mind), dispatched from its own project.** You already work in a fresh worktree off a clean base commit; the
main checkout there has uncommitted changes you must never touch or stage.

## Goal
One shared token file. Move the CSS custom-property blocks out of `public/style.css` into a new
`public/tokens.css`, add the motion and border tokens, load it before `style.css`, and change nothing a user
can see. The Tauri shell's bundled connect page will copy this file, so it must be self-contained.

## Context
- Relevant files: `public/style.css` (about 1,675 `var(--` uses; the `:root,html[data-theme="dark"]{…}` block
  starts at line 1 and further theme override blocks exist, for example the "Sunset Gradient" theme near
  line 292), `public/index.html` (stylesheet links at lines 46–47), `public/compact-panel.css`.
- Pattern to copy: none; this is a mechanical move plus additions.
- Skills to load: none.
- Facts you cannot infer:
  - Themes exist and must all keep working: `html[data-theme=...]` blocks and any `prefers-color-scheme`
    blocks that only set variables move as-is, selectors unchanged.
  - Rules that set properties (not only `--*` variables) stay in `style.css`. A block that mixes both is split:
    variables to `tokens.css`, the rest stays under the same selector in `style.css`.
  - The shell's connect page cannot `@import`, so `tokens.css` has no `@import` and no `url()`.

## Scope
- In scope:
  - New `public/tokens.css`: all existing custom-property declarations, moved verbatim, plus these new tokens
    in the dark `:root` block:
    `--dur-fast:120ms; --dur-base:200ms; --dur-slow:320ms; --ease-out:cubic-bezier(.2,.8,.2,1);
    --ease-spring:cubic-bezier(.2,.9,.25,1.15); --border-w:1px;` and a spacing scale
    `--space-1:4px; --space-2:8px; --space-3:12px; --space-4:16px; --space-5:24px; --space-6:32px`.
  - `public/index.html`: `<link rel="stylesheet" href="/tokens.css" />` before `/style.css`.
  - `test/tokens.test.mjs`: the check described below.
- Out of scope — do NOT touch:
  - Any visual change, any new component, any JS, the `0.5px` borders (a later task fixes them), other
    pages, `server.mjs`, `data/*`, `AGENTS.md`, `CLAUDE.md`.

## Acceptance criteria
- [ ] Every custom-property declaration that was in `style.css` at the base commit now exists exactly once
      across `tokens.css` + `style.css`, under the same selector and with the same value (new tokens aside).
- [ ] `tokens.css` contains only custom-property declarations and comments (no rules that set real properties,
      no `@import`, no `url()`).
- [ ] `index.html` loads `tokens.css` before `style.css`; a quick page load in the server shows no visual change
      (state in your report that you ran the server and which pages you looked at).
- [ ] `test/tokens.test.mjs` fails if either of the first two criteria is violated. Compare against the
      base commit's `style.css` (read with `git show <base>:public/style.css`; the base commit is
      `git merge-base HEAD main` at the time you start).
- [ ] `node --test` still passes.

## How to verify
```bash
cd <your worktree>
node --test test/tokens.test.mjs
node --test
```

## Constraints
- No new dependencies; the test uses `node:test`, `node:fs` and `node:child_process` only.
- Do not reformat or reorder declarations beyond moving them; keep comments that explain a token.
- No `git push`, no merge, no branch switch. Commit on your branch only.
- If a block cannot be split mechanically, leave it in `style.css` and say so in the report.


## Plan reference
Orchestrated from open-agent2mind plan `command-deck-shell` r1 (T1). Contract: open-agent2mind docs/superpowers/specs/2026-12-14-shell-ipc-contract.md (not needed for this task).
