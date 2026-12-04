# Task: BP1 — Hermes lists the existing tests a brief's changes touch

Type: core

## Goal
Briefs keep missing existing tests that encode the old behaviour (OV3, JE4, RC3): the worker changes a source file,
an existing test outside `Files:` fails, and the worker must either stop or edit outside scope. The Orchestrator
should see those tests **at submit time**, before any worker runs.

Add an advisory pre-check to Hermes submission: for every non-test source file in the package's `files`, find the
tracked test files in the project that import it, and report the ones that are **not** in `files`. It never blocks,
never changes eligibility, and never changes the task revision.

Files:
- src/brief-precheck.mjs (new)
- src/assessment.mjs
- src/hermes-cli.mjs
- test/brief-precheck.test.mjs (new)
- docs/HERMES.md

## Classification and review
- Incorrect-result impact: moderate. Advisory output only; a wrong list costs a brief revision, not a bad dispatch.
- Base: main.

## Scope
1. **`src/brief-precheck.mjs`** exports `relatedTests({ projectRoot, files, brief = null })` returning
   `{ ok: true, tests: [{ file, imports: [<source paths>], inFiles: bool, mentionedInBrief: bool }], outside: [<file>] }`
   or `{ ok: false, error }` (never throws).
   - Candidate tests: `git -C <projectRoot> ls-files` (use `execFileSync`, no shell), filtered with the `tests`
     patterns of `FILE_RULES` in `src/task-type-lint.mjs` (import them; do not copy the regexes). Skip files over
     1 MiB. Stop after 2000 candidates.
   - Sources: entries of `files` that are not tests by the same patterns and end in `.mjs`, `.js`, `.cjs`, `.ts`,
     `.tsx`, `.jsx`. Ignore everything else (docs, json, css).
   - A test imports a source when one of its `import … from '<spec>'`, `import('<spec>')` or `require('<spec>')`
     specifiers, resolved against the test file's directory (relative specifiers only; add the source's extension
     when the specifier has none), equals the source path relative to `projectRoot`.
   - `inFiles`: the test path is in `files`. `mentionedInBrief`: `brief` is given, the file (resolved against
     `projectRoot` when relative) is readable, and its text contains the test path.
   - `outside`: tests with `inFiles === false && mentionedInBrief === false`, sorted.
   - Not a git repository, or `git` fails → `{ ok: false, error }`.
2. **`src/assessment.mjs` `submit()`** (the public one, ~1647): after the boundary path check and before
   `store.submit`, when the package has no `reviewOf` and `reassess` is false, call `relatedTests` with the task's
   `projectRoot`, `files` and `brief`. Return it as `precheck` on the success result (`{ ok, duplicate, job, precheck }`),
   and add `precheck: { outside }` to the `objective.submitted` event `data`. Do not store it on the job and do not
   pass it to `taskRevision`. A failed pre-check returns `precheck: { ok: false, error }` and the submission proceeds.
3. **`src/hermes-cli.mjs` `submit`**: when `precheck.outside` is non-empty, print one extra line after the job
   line:
   `pre-check: N existing test(s) import changed files but are not in Files: or the brief: a, b, c`.
   `--json` output carries `precheck` as returned.
4. **`docs/HERMES.md`**: one short paragraph in the submit section describing the pre-check and that it is
   advisory.

## Acceptance criteria (each a test in test/brief-precheck.test.mjs, using a temp git repo)
- [ ] `src/a.mjs` in files; `test/a.test.mjs` imports `../src/a.mjs` → listed in `tests` and in `outside`.
- [ ] Same, with `test/a.test.mjs` also in files → `inFiles: true`, not in `outside`.
- [ ] Same, with a brief file that names `test/a.test.mjs` → `mentionedInBrief: true`, not in `outside`.
- [ ] A test importing `../src/ab.mjs` is not listed for `src/a.mjs` (exact path match, not substring).
- [ ] Extensionless specifier `../src/a` and `require('../src/a.mjs')` and dynamic `import('../src/a.mjs')` match.
- [ ] Untracked test files are ignored.
- [ ] Non-git directory → `{ ok: false }`, no throw.
- [ ] `createAssessor(...).submit(pkg, { channel: 'local' })` with an authorized package whose `projectRoot` is the
      temp repo returns `precheck.outside` containing the test; the stored job has no `precheck`; the
      `objective.submitted` event `data.precheck.outside` matches. (Copy the store/record setup pattern from
      `test/assessment-decide-guards.test.mjs`; pass a `record` that collects events.)
- [ ] A package with `reviewOf` gets no `precheck` key.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/brief-precheck.mjs && node --check src/assessment.mjs && node --check src/hermes-cli.mjs
node --test test/brief-precheck.test.mjs
npm test
```

## Out of scope
- Blocking on the pre-check, plan validation (`src/plan.mjs`), JEV inputs, eligibility, the dashboard.
- Non-relative specifiers, package imports, TypeScript path aliases.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. No shell string execution (`execFileSync` with an argument array).
