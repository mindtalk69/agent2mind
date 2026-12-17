# Run Tree recorded plans

Run Tree reads `/api/plans` when the view opens and on the existing 12-second Architecture activity poll. It matches plans by the selected project name and includes all plans in the whole Orca run scope. Updates use the existing in-place repaint, preserving the selected card and expanded branches when their records are still present. An empty or failed response clears the loaded plans silently. Live tasks and coordination remain available.

The plan summary adds the stored `updatedAt` for objective ordering and the model recorded on each task's assignment or dispatch. Existing fields retain their shape and meaning. The tree uses the existing plan ID as the objective ID when needed. Dependencies come from recorded task IDs and `dependsOn`. An assigned plan task without an attempt stays queued when the plan alone reports it as running.

## Fleet-less cases

- A scanned project with no fleet can show a plan-only objective and its dependent tasks. A project with an empty fleet still shows coordination and live task records.
- A former worker and its recorded model still appear on a card after the fleet is removed. The tests also cover identities from coordination and live task records.
- An unresolved orchestrator leaves the objective visible with **orchestrator not recorded**. Orchestrator resolution is unchanged from `main`: an absent fleet changes nothing about it — the implicit default role profile still applies with or without a `fleet`, and only a role profile that cannot be resolved gives "not recorded".
- If the project directory disappears and the project drops out of the scan, Architecture still resets its project selection. The project can no longer be selected by name even if its records remain.

## Verification

The new tests load the named functions from `public/app.js` with stubbed dependencies, following the existing view test approach. The call-site check runs the actual data assembly and refresh functions.

Seven of the nine new tests failed on `main` (`d56bf7893c3c0dc92a8163edd09806759897eb20`). They cover project filtering and malformed input, the plan-only objective and its dependency, the former worker card, the app fetch and scoped data path, the no-attempt state guard, ordering by stored update time, and the activity poll without a project selection. The null-orchestrator and empty-fleet coordination guards passed on `main`.

The orchestrator regression found by review is fixed: `runtreeResolveOrchestrator` no longer bails on a missing `fleet` and reads the policy as on `main`, and `runtreeBuild` resolves the orchestrator in every scope instead of only when a project is selected. The ordering test now also covers this — a fleetless project and the whole-run scope resolve the default orchestrator profile, a fleet naming an unknown profile gives null, and missing role profiles give null. That updated test fails on the pre-fix head (`39f9f49`) with 8 passing / 1 failing, and passes with the fix.

Syntax checks passed for all three JavaScript source files. The focused Run Tree and existing plan tests passed **76/76**. `bash -lc 'npm test'` passed **3004/3004** with `TMPDIR` pointing to a private directory under `/dev/shm` because the host rejected fixture creation under `/tmp`. The package has no lint script. `git diff --check` passed.

The earlier full-suite invocation with the default environment was still active as PID `581869` after the isolated rerun passed.
