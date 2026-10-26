#!/bin/sh
# Stage the agent user's global Claude config for inspection/backup before
# cleanup. Run as orca:
#
#   sudo -H -u orca sh tools/stage-global-cleanup.sh
#
# Writes into the repo's .cleanup/ (git-ignored locally), mode 644 so mlk can
# read it; delete the directory after the cleanup decision.
set -eu

DEST="${A2M_CLEANUP_DIR:-/home/mlk/projects/agent2mind/.cleanup}"
HOME="${HOME:-/home/orca}"
mkdir -p "$DEST"

for f in settings.json CLAUDE.md; do
  src="$HOME/.claude/$f"
  if [ ! -f "$src" ]; then
    echo "missing: $src"
    continue
  fi
  cat "$src" > "$DEST/$f"
  chmod 644 "$DEST/$f"
  echo "staged: $DEST/$f ($(wc -c < "$DEST/$f") bytes)"
done
