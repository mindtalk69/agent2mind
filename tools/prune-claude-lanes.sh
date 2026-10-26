#!/bin/sh
# Remove the stale hand-written "Lanes" table from ~/.claude/CLAUDE.md and leave a pointer to the
# generated agent2mind block. Run as the agent user (orca):
#
#   sudo -u orca sh tools/prune-claude-lanes.sh
#
# Writes a 600 backup, keeps the file mode, is idempotent, and never prints the file.
set -eu

HOME="${HOME:-/home/orca}"
FILE="$HOME/.claude/CLAUDE.md"
STAMP="$(date +%Y%m%d-%H%M%S)"
TMP="$FILE.agent2mind.new.$STAMP"
BACKUP="$FILE.agent2mind.bak.$STAMP"

say() { printf '%s\n' "$*"; }
fail() { say "{\"ok\":false,\"error\":\"$1\"}"; exit 1; }
restore() { cp "$BACKUP" "$FILE"; fail "$1"; }

[ -f "$FILE" ] || fail "no-claude-md"

awk '
  /^### Lanes([[:space:]]|$)/ {
    print "### Lanes (a project CLAUDE.md may override this)"
    print ""
    print "Each worker owns one lane; worktrees are per task. The generated `agent2mind:lanes` block at the end"
    print "of this file is the source of truth for the current models, flags and lanes."
    print ""
    in_lanes = 1
    next
  }
  in_lanes && /^### / { in_lanes = 0 }
  in_lanes { next }
  { print }
' "$FILE" > "$TMP"

if cmp -s "$FILE" "$TMP"; then
  rm -f "$TMP"
  say '{"ok":true,"changed":false}'
  exit 0
fi

cp "$FILE" "$BACKUP"
chmod 600 "$BACKUP"
mode="$(stat -c '%a' "$FILE")"
chmod "$mode" "$TMP"
mv "$TMP" "$FILE"

grep -q 'agent2mind:lanes:start' "$FILE" || restore "generated-block-missing"
grep -q '| Worker | Model | Lane | Worktree |' "$FILE" && restore "old-table-still-present"

say "{\"ok\":true,\"changed\":true,\"file\":\"$FILE\",\"backup\":\"$BACKUP\"}"
