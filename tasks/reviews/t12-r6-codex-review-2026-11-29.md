# T12 round-six independent review

**Verdict — accept.** Both round-five blockers are resolved. The operator-approved permission fallback still works.

Reviewer `codex/gpt-6.2-sol`. Reviewed only `031d74e..0558bc0` on `agent/claude/t12-assignment-source` against the T12 brief at head and the round-five Codex (`c9c8bef`) and dsh (`947981b`) reports. Both changed paths are in the brief’s allowlist.

## Round-five follow-up

- **Codex B1 resolved.** At `src/strategy.mjs:744`, a read failure throws and malformed JSON propagates a parse error. Apply records either failure at `src/strategy.mjs:764`. With a pending `grok` removal and `strategy.json` set to `0200` after planning, both revisions wrote the fleet change and left the marker on disk. The base returned `applied: true`. Head returned `applied: false` with a cleanup error. Replacing the strategy with malformed JSON after planning produced the same difference in Apply status.
- **Codex B3 and dsh N9 resolved for non-permission errors.** At `src/strategy.mjs:729`, only `EACCES`, `EPERM`, and `EROFS` reach the in-place write. With a 2,048-byte process file-size limit and an 8,288-byte strategy, both revisions reported `EFBIG` after writing the fleet. The base left 2,048 bytes of invalid JSON. Head preserved the original strategy byte for byte and removed the temporary file. A `0555` directory with a `0600` strategy still allowed Apply to clear the marker and preserve the mode. With a `0400` strategy in the same directory, Apply reported `EACCES` and preserved the marker.

## Findings

### N1 (note) — A crash can interrupt the permission fallback

At `src/strategy.mjs:730`, a writable strategy in a `0555` directory is rewritten in place after the temporary write gets `EACCES`. If the process exits after truncation and before completing the write, the strategy may be unreadable on the next load and this writer has no backup copy. The ordinary save at `src/strategy.mjs:187` also writes in place. This is the residual risk of the operator-approved fallback.

### N8 (note) — The regression tests call the prune helper directly

At `test/strategy-removed.test.mjs:134`, the new regression covers a missing strategy and a temporary path that fails with `EISDIR`. Removing Apply’s catch at `src/strategy.mjs:764` could cause Apply to throw after writing the fleet while both helper assertions still pass. The temporary end-to-end probes exercised the caller.

## Checks performed

- Ran the brief’s verification chain on a temporary archive of `0558bc0` with Node v22.23.3. The focused tests passed **27/27** and `npm test` passed **1,362/1,362** with zero failures, skips, or cancellations. The fixture `node src/cli.mjs plan` previewed two changes and exited 0. Git emitted a branch lookup warning because the archive lacked Git metadata.
- The full suite ran with writes confined to the temporary directory and networking restricted to loopback with ports 7317 and 7417 blocked.
- The removal tests passed **10/10**. Syntax checks for both changed files and `git diff --check 031d74e 0558bc0` passed. The package defines no lint script.
- Ran the base and head Apply probes on temporary strategy and fleet files. Traced the cleanup error through the Apply return value to its CLI and server callers.

## Unverified

- Live dashboard, live Apply routes, and production project data. The probes drove Apply directly using temporary files.
- Crash durability, concurrent strategy writers, and the individual `EPERM` and `EROFS` fallback paths.
