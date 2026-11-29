# T12 round-four independent review

**Verdict — reject.** Rescan docs now preserves pending lanes. The new atomic prune can leave a completed removal pending while Apply reports success, and it can widen strategy file permissions.

- Reviewer `codex/gpt-6.2-sol`
- Branch `agent/claude/t12-assignment-source`, base `f4d5f64`, head `1855390`
- Reviewed only `1855390` against `tasks/T12-assignment-source.task.json` and the Codex and dsh round-three reports at `2c54be8` and `6990d3d`

## Findings

### B1 (blocking) — Apply reports success when the removal marker cannot be saved

At `src/strategy.mjs:715`, creating the sibling temporary file requires write access to the strategy directory. At `src/strategy.mjs:744`–`745`, Apply catches the prune error and reports success based on the fleet writes alone.

In a temporary project, I staged removal of `grok`, kept `strategy.json` writable, and set its parent directory to `0555`. At head, Apply returned `applied: true` and removed `grok` from the fleet, but the saved strategy still contained `removed: ["grok"]`. I restored the lane before another strategy load. The next Apply deleted it again. On the base, the same first Apply cleared the marker by writing the existing file, and the next plan kept the restored lane. Make persistent marker cleanup part of a successful removal and report an incomplete Apply if the cleanup fails.

### B2 (blocking) — Pruning widens permissions on a private strategy file

At `src/strategy.mjs:715`–`716`, the replacement inherits the temporary file's permissions. With a strategy file set to `0600` and a process umask of `022`, both Apply cleanup and load-time cleanup replaced it with a `0644` file. The base preserved `0600` in both cases. In a traversable data directory, this exposes operator strategy contents to other local users. Preserve the destination mode and apply it when creating the temporary file.

## Round-three follow-up

| Prior finding | Round-four evidence |
| --- | --- |
| Codex B1 / dsh B4 | `src/scaffold.mjs:277` calls `mergeFleet` without pending removals. The base fixture's Rescan removed `grok` and kept its marker. At head, Rescan wrote both lanes and both generated tables listed `grok`. The marker stayed pending. With a writable strategy directory, regular Apply removed the lane and cleared the marker, and the next plan kept the restored lane. The regression at `test/strategy-removed.test.mjs:103` failed against the base implementation and passed at head. |
| dsh N1 | The prune writes at `src/strategy.mjs:108` and `src/strategy.mjs:737` use a same-directory temporary file and rename. Both paths replaced the inode and preserved all other JSON fields in the fixture. The explicit strategy save at `src/strategy.mjs:187` uses a direct write. The new prune behavior has the two failures above. |

## Checks performed

- Inspected `git show 1855390`, the relevant call paths, the brief, and both round-three reports. All five paths are in the brief at head. The Rescan change reuses the existing merge default. The two prune paths share one writer.
- The brief's full verification chain passed on a Git archive of `1855390` with Node v22.23.3. Focused tests passed **27/27**, `npm test` passed **1,360/1,360** with zero failures, skips, or cancellations, and `node src/cli.mjs plan` exited 0 and previewed two changes in the temporary environment.
- Node syntax checks passed for the changed JavaScript files. `git diff --check f4d5f64 1855390` passed. The package defines no lint script.
- The default sandbox denied subprocess operations and loopback listeners. The passing run confined writes to a temporary directory, restricted networking to loopback, and blocked ports 7317 and 7417. All fixture writes were temporary.

## Unverified

- Live Projects dashboard interactions and production Apply. The probes called the same planning and write functions as the routes in a temporary project.
- Storage durability after power loss and concurrent writes from separate processes.
