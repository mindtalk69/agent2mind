# Task: stall fix 7 — fix 2: signature ignores every time-derived field, clock-injected test, measured report

Type: core

## Goal
Branch `agent/goose/ql-perf-live-feed-payload-fix` passes the gate. Reviews: opencode accept, pi
reject. The orchestrator measured it, as a review check, against base `bc4d2a8` on a read-only
copy of the journals. For 10 minutes, with a dispatch and an orca subscriber, **it changed
nothing**:

| Run | Dispatch patches | Dispatch mean / p95 bytes | Orca patches | Orca mean bytes | CPU | RSS end |
|---|---:|---:|---:|---:|---:|---:|
| base `bc4d2a8` | 288 | 499,592 / 1,273,031 | 112 | 1,266,236 | 20.0 % | 467 MB |
| branch | 286 | 493,196 / 1,266,444 | 111 | 1,265,279 | 20.0 % | 392 MB |

Cause: coordination still went out in 111 of 111 orca patches. Diffing consecutive coordination
payloads, and skipping `ageMs`, the fields that change on **every** re-derive are:
- `generatedAt`, top level and `projects.<name>.generatedAt`;
- `assessments[].evidenceAgeMs`, top level and per project.

The signature in `coordinationSignature` (`src/live-state.mjs`) drops only keys named exactly
`ageMs`.

## Change
1. **`src/live-state.mjs`, coordination signature:** ignore `generatedAt` and every key that
   ends in `ageMs` or `AgeMs` (`/(^|[a-z])[aA]geMs$/`, or simply `/ageMs$|AgeMs$/`), at any
   depth. Keep the 30 s `coordinationRefreshMs` refresh so ages and `generatedAt` still reach
   clients.
2. **Tests (`test/live-feed-payload.test.mjs`), pi S1:**
   - Inject a mutable clock (`now: () => new Date(t)`) and advance `t` exactly across the
     boundary, instead of `await wait(230)`.
   - Add a case where only `generatedAt` and `evidenceAgeMs` change (nested under
     `projects.x` and `assessments[]`). It must emit no coordination before the refresh
     interval, and must emit it after.
   - Add a case that sets `process.env.A2M_LIVE_COORDINATION_REFRESH_MS` and **then** creates
     the feed, proving the value is read when the feed is created.
3. **Report `tasks/reports/ql-perf-live-feed-payload.md` (pi B1, opencode S1).** Replace the
   procedure-only text with a real measurement. The orchestrator **authorizes** this task to
   copy `~/.config/agent2mind/*.jsonl` (read-only, copy only) and `data/coordination.jsonl`
   into a temp dir, as the script below does. Run the script once for `base` (`bc4d2a8`) and
   once for your final head, in parallel on ports 7319 and 7320. Paste its full output and
   the per-minute progress lines into the report, and give the table.
   Expected with fix 1: far fewer orca patches carry coordination (about one every 30 s), the
   orca mean patch size drops well below 100 KB, and the dispatch mean drops too.
   Run it like this:
   - Before running: `D` must be a fresh copy for each run. Both runs take about 11 minutes.
     Never contact 7317 or 7417.
   - Set up: `S=$(mktemp -d)`. Put `git archive bc4d2a8` in `$S/base` and `git archive HEAD` in
     `$S/fix`. Copy the journals with
     `cp ~/.config/agent2mind/*.jsonl $S/data-<name>/` and
     `cp data/coordination.jsonl $S/data-<name>/shared-coordination.jsonl`.
   - Run: `(run.sh base 7319 & run.sh fix 7320 & wait)`.
   - Clean up: `rm -rf -- "$S"`.

The script, used verbatim apart from setting `S` to your temp dir:

```bash
#!/bin/bash
# $1=name $2=port ; 10-min run with two SSE subscribers
N=$1; P=$2; S=${S:?set S}; D=$S/data-$N; cd $S/$N
env -u A2M_LIVE_COORDINATION_REFRESH_MS PORT=$P HOST=127.0.0.1 A2M_TOKEN= AGENT2MIND_STATE=$D AGENT2MIND_DATA=$D \
 AGENT2MIND_SHARED_COORDINATION_LOG=$D/shared-coordination.jsonl AGENT2MIND_COORDINATION_INBOX=$D/coordination-inbox.jsonl \
 A2M_ASSESSMENTS=off A2M_FLEET_AUDIT=off A2M_GEO_REFRESH=off A2M_CAPABILITY_REGISTRY=off \
 node src/server.mjs > $S/$N.server.log 2>&1 &
SP=$!; for i in $(seq 100); do grep -q 'http://' $S/$N.server.log && break; sleep 0.3; done
curl -s -N "http://127.0.0.1:$P/api/live/stream?source=dispatch" > $S/$N.dispatch.sse &
C1=$!; curl -s -N "http://127.0.0.1:$P/api/live/stream?source=orca" > $S/$N.orca.sse &
C2=$!; sleep 5
a=$(awk '{print $14+$15}' /proc/$SP/stat); t0=$(date +%s.%N)
for m in $(seq 10); do sleep 60; echo "$N minute $m rss=$(awk '/VmRSS/{print int($2/1024)}' /proc/$SP/status)MB patches_d=$(grep -c '^event: patch' $S/$N.dispatch.sse) patches_o=$(grep -c '^event: patch' $S/$N.orca.sse)"; done
b=$(awk '{print $14+$15}' /proc/$SP/stat); t1=$(date +%s.%N); rss=$(awk '/VmRSS/{print int($2/1024)}' /proc/$SP/status)
kill $C1 $C2 $SP; wait 2>/dev/null
echo "$N RESULT window=$(echo "$t1-$t0"|bc)s cpu=$(echo "scale=1;($b-$a)/100/($t1-$t0)*100"|bc)% rss_end=${rss}MB"
for f in dispatch orca; do awk -v n="$N" -v f="$f" '/^event: /{ev=$2} /^data: /{if(ev=="patch"){s[++c]=length($0)-6; t+=length($0)-6}} END{if(!c){print n, f, "patches=0"; exit} asort(s); p=s[int(c*0.95)>0?int(c*0.95):1]; printf "%s %s patches=%d mean_bytes=%d p95_bytes=%d total_MiB=%.1f\n", n, f, c, t/c, p, t/1048576}' $S/$N.$f.sse; done
```

Files: src/live-state.mjs, test/live-feed-payload.test.mjs, tasks/reports/ql-perf-live-feed-payload.md

## How to verify
```bash
node --check src/live-state.mjs && node --test test/live-feed-payload.test.mjs test/live-state.test.mjs test/live-store.test.mjs && grep -q 'RESULT window=' tasks/reports/ql-perf-live-feed-payload.md && ! grep -q 'Not collected' tasks/reports/ql-perf-live-feed-payload.md && npm test
```
