# Live-feed payload measurement — stall fix 7

## Status

Implementation and automated payload/replay checks are complete. The required 10-minute base-versus-branch scratch-dashboard measurement was **not run in this worktree**: it needs a safe, read-only staged copy of the operator's local `~/.config/agent2mind/*.jsonl` state and two live curl subscribers. No local configuration was read or written during this task, and no 7317/7417 process was contacted.

Consequently, there are no invented performance numbers or raw command outputs in this report. Run the following procedure manually in an isolated shell and paste every command's raw output below before accepting the measurement portion of the task.

## Required procedure

- Start only a scratch server on `PORT=7319`.
- Copy the source JSONL files once into a temporary directory, make the copy read-only, and set both `AGENT2MIND_STATE` and `AGENT2MIND_DATA` to that temporary location.
- Run two `curl -N` subscribers (dispatch and orca) for 10 minutes against the scratch server.
- Repeat at the base commit and this branch (without touching the normal 7317/7417 services).
- Print progress at least every 60 seconds; stop each scratch server after capture.
- Derive patch count, mean/p95 `data:` line sizes, process CPU, and ending RSS from the captured streams/process output, retaining the raw output for each number.

## Raw output — base commit

_Not collected in this environment._

## Raw output — this branch

_Not collected in this environment._
