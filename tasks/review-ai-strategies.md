# Task: independent review of AI Strategies (commit 1942950, written by muse)

Type: review

## Goal
Commit `1942950` ("AI Strategies: versioned role+policy revisions with per-project assignment") was
written by muse in an operator session and committed straight to main. It has had no quality gate and
no independent review. Review it.

- **Base:** `1942950^`
- **Head:** `1942950`
- **Diff:** `git diff 1942950^ 1942950` (15 files, +1095/−5)

Focus, in order of impact:
1. **Scheduler** (`src/assessment.mjs`).
   - A project with no assignment must resolve roles exactly as before (`loadRoles()`).
   - Check the dispatch gate and the review gate call sites, `plan.project` and `job.task.project`.
     Check that a missing or unreadable revision falls back safely.
2. **Write endpoints** (`src/server.mjs`, `src/strategy-store.mjs`).
   - Strategy and project names must be validated before they reach a file path.
   - Revisions must be immutable.
   - The save gate must reuse the role validators.
   - Writes must be atomic.
   - The orchestrator already noted that `index.json` is rewritten without a `.agent2mind.bak`
     backup. Confirm or dispute it.
3. **Migration snapshot** (`data/strategies/balanced/rev-1.json`): it must equal `data/roles.json` as
   committed at `1942950^` (verbatim), apart from provenance.
4. **UI** (`public/strategies.js`): no unescaped HTML from data (XSS); actions call the endpoints above.
5. **Tests:** they must test real behaviour, and none may pass trivially.

Write only the verdict file, `tasks/reviews/ai-strategies-<you>-review-2026-12-08.verdict.json`,
following `docs/review-verdict.md`, with base/head as above. Do not edit implementation files.

Files:
- tasks/reviews/

## Context
- Skills to load: none.
- `npm test` passed at 2454/0 on main after the commit (orchestrator run). Re-run it if you need to.

## Classification and review
- Required capabilities: review. Impact: high (scheduler role resolution).
- Implementer: muse. Do not assign muse.

## Acceptance criteria
- [ ] One verdict file, valid per `docs/review-verdict.md`, with findings ranked blocking,
      should-fix or note, each with file:line.

## How to verify
```bash
ls tasks/reviews/ai-strategies-*-review-2026-12-08.verdict.json
node -e 'for (const f of require("fs").readdirSync("tasks/reviews").filter(f=>f.startsWith("ai-strategies-")&&f.endsWith(".verdict.json"))) JSON.parse(require("fs").readFileSync("tasks/reviews/"+f,"utf8"))'
```

## Recovery
- Budget: maxAttempts 1.
