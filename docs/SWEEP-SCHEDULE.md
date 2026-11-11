# Project sweeps on a schedule

A sweep is a bounded, recurring project review carried out by Hermes. It is **not** the dashboard
supervisor: agent2mind's supervisor monitors coordination records and reports overdue handoffs; a
Hermes cron job actually runs the sweep brief.

## Make it per-project, not sapa-bnn-specific

Each project opts in with a brief:

- preferred: `<project>/docs/agents/SWEEP.md` (versioned with the project, readable by the gateway account);
- fallback: `/srv/orca/briefs/<project>/sweep.md` (existing external layout).

Start from `docs/SWEEP-BRIEF-TEMPLATE.md` and copy it to the project as `docs/agents/SWEEP.md`.
Do not share one mutable brief across projects; a sweep needs its project's paths and acceptance rules.

Plan every project without creating anything:

```bash
node src/cli.mjs sweeps                 # all scanned projects
node src/cli.mjs sweeps sapa-bnn        # one project
node src/cli.mjs sweeps --json
node src/cli.mjs sweeps --script > /tmp/hermes-sweeps.sh
```

A ready row prints the exact create and pause commands, for example:

```bash
hermes cron create --name sapa-bnn-sweep --workdir /home/orca/projects/sapa-bnn \
  --deliver local "20m" "Read …/docs/agents/SWEEP.md and carry out one sweep exactly as it says. …"
hermes cron pause sapa-bnn-sweep
```

Apply only after reviewing the dry run:

```bash
node src/cli.mjs sweeps --all --apply --yes
```

`--apply` is deliberately explicit: it creates persistent jobs in Hermes' cron store. It does not
work around any client safety prompt; the operator authorizes the schedule.

## Account and path correctness

Run the planner **as the account that hosts the Hermes gateway**. Readability is checked by that
process; `/srv/orca/briefs` may be unreadable to `mlk`, and `/home/orca/projects` may be unreadable to
another account. The project-local brief avoids both path problems and keeps the brief under the same
review/commit process as the project.

## Load, overlap and restart

- A 20-minute interval for every project creates a large number of autonomous runs. Start with the
  projects that need it, or use a longer interval; Hermes deduplicates a still-running job per profile
  but separate project jobs can run in parallel.
- Keep the brief idempotent: a restart can interrupt a run. The gateway is restarted by the dashboard
  restart helper; cron jobs are persisted by Hermes and reload with the gateway.
- If a sweep is running during a service restart, treat its report as interrupted. Do not assume it
  completed; check `hermes cron runs`/status and the coordination records.
- Pause a job with `hermes cron pause <name>`; remove it with `hermes cron remove <name>` if supported
  by the installed Hermes build.

## Relationship to coordination

The sweep brief must record `objective.submitted` / `result.reported` (or a failure) through
`coordination_record`. That is what makes the run visible in the dashboard's Hermes/JEV panels and
timeline. A scheduler tick or a gateway heartbeat is connectivity evidence, never proof that the sweep
made progress or that its result was accepted.
