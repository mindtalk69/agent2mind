#!/bin/sh
# Safe cleanup of the agent user's global ~/.claude/CLAUDE.md:
#   - drop the duplicated "brief; exit 0 = accept..." line left after the Jev paragraph
#   - fix "one worktree per writing lane" -> "one worktree per task"
# The jCodeMunch audit's "table acceptance" hit is a false positive: line 40 is
# "an executable acceptance check (a test to make pass...)" and is left alone.
#
# Run as orca: sudo -H -u orca sh tools/clean-global-claude.sh
set -eu

if [ "$(id -un)" != "orca" ] && [ "${A2M_ALLOW_ANY_USER:-}" != "1" ]; then
  echo "run as orca: sudo -H -u orca sh tools/clean-global-claude.sh" >&2
  exit 2
fi

FILE="${HOME:-/home/orca}/.claude/CLAUDE.md"
[ -f "$FILE" ] || { echo "missing: $FILE" >&2; exit 1; }
STAMP="$(date +%Y%m%d-%H%M%S)"
TMP="$FILE.agent2mind.new.$STAMP"
BACKUP="$FILE.agent2mind.bak.$STAMP"

awk '
  /^[[:space:]]*brief; exit 0 = accept/ { next }
  {
    gsub(/one worktree per writing lane/, "one worktree per task")
    gsub(/One worktree per writing lane/, "One worktree per task")
    print
  }
' "$FILE" > "$TMP"

if cmp -s "$FILE" "$TMP"; then
  rm -f "$TMP"
  echo '{"ok":true,"changed":false}'
  exit 0
fi

cp "$FILE" "$BACKUP"
chmod 600 "$BACKUP"
mode="$(stat -c '%a' "$FILE")"
chmod "$mode" "$TMP"
mv "$TMP" "$FILE"
echo "{\"ok\":true,\"changed\":true,\"file\":\"$FILE\",\"backup\":\"$BACKUP\"}"
