# Fix: store-cache review (muse REJECT B1) + dsh N2 — detect in-place rewrites

Type: core
Base: branch `agent/copilot/store-cache` (your branch). Commit on top of it.
Reviews: muse REJECT `tasks/reviews/store-cache-muse-review-2026-11-28.md` (branch `agent/muse/review-store-cache`);
dsh accept with notes `tasks/reviews/store-cache-dsh-review-2026-11-28.md` (branch `agent/dsh/review-store-cache`).

Files:
- src/assessment.mjs
- test/assessment-store-cache.test.mjs

## B1 (blocking): same-inode truncate-and-rewrite to a LARGER file is read as an append
(src/assessment.mjs ~196). Old jobs come back, new ones are lost. On the growth path, verify that the bytes already read are still
the same before parsing only the appended part: keep a fingerprint of the last bytes before `offset` (e.g. sha256 of the last 4 KiB
read, or of the whole read prefix if smaller) and compare it with the same byte range of the current file; on mismatch, reload fully.

## dsh N2: same-size in-place rewrite within one mtime tick is treated as unchanged (~192-197)
Use the same fingerprint check on the "unchanged" path (size and mtime equal) so two rapid same-size writes cannot serve the old map.
Keep it cheap: one small read per call, never a full re-parse when nothing changed.

## Tests
- truncate in place and rewrite larger with different jobs → full reload, no resurrected or dropped jobs;
- same-size in-place rewrite with the same mtime (set it with fs.utimesSync) → detected;
- the existing cases still pass; unchanged file still served without a re-parse.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-store-cache.test.mjs
npm test
```

## Constraints
No other changes; no new dependencies; no change to the file format or public API. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=copilot branch=agent/copilot/store-cache-fix base=agent/copilot/store-cache -->
