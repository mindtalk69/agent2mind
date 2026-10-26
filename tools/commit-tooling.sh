#!/bin/sh
# Review/commit the RTK + jCodeMunch files that `tooling --all` wrote.
# Run as the agent user:
#
#   sudo -H -u orca sh tools/commit-tooling.sh            # review only
#   sudo -H -u orca sh tools/commit-tooling.sh --commit   # commit tooling files
#   sudo -H -u orca sh tools/commit-tooling.sh --clean    # remove .bak files
#
# sim-koreksi is skipped unless --include-sim-koreksi is passed.
set -eu

ROOT="${A2M_PROJECTS_ROOT:-/home/orca/projects}"
COMMIT=0
CLEAN=0
SIM=0

if [ "$(id -un)" != "orca" ] && [ "${A2M_ALLOW_ANY_USER:-}" != "1" ]; then
  echo "run as orca: sudo -H -u orca sh tools/commit-tooling.sh" >&2
  exit 2
fi
[ -d "$ROOT" ] || { echo "no project root: $ROOT" >&2; exit 1; }

for arg in "$@"; do
  case "$arg" in
    --commit) COMMIT=1 ;;
    --clean) CLEAN=1 ;;
    --include-sim-koreksi) SIM=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

if [ "$CLEAN" = 1 ]; then
  n=$(find "$ROOT" -maxdepth 3 -name '*.agent2mind.bak.*' | wc -l)
  find "$ROOT" -maxdepth 3 -name '*.agent2mind.bak.*' -delete
  echo "removed $n backup(s)"
  [ "$COMMIT" = 0 ] && exit 0
fi

for p in "$ROOT"/*/; do
  [ -d "$p/.git" ] || continue
  name=$(basename "$p")
  if [ "$name" = "sim-koreksi" ] && [ "$SIM" != 1 ]; then
    echo "skip $name (use --include-sim-koreksi)"
    continue
  fi
  echo "== $name"
  git -C "$p" status --short | sed 's/^/  /'
  [ "$COMMIT" = 1 ] || continue

  if ! git -C "$p" diff --cached --quiet; then
    echo "  skip: already has staged changes"
    continue
  fi
  git -C "$p" add -- RTK.md .codex AGENTS.md CLAUDE.md 2>/dev/null || true
  if git -C "$p" diff --cached --quiet; then
    echo "  nothing to commit"
    continue
  fi
  git -C "$p" -c user.name=agent2mind -c user.email=agent2mind@local \
    commit -q -m "chore: RTK + jCodeMunch defaults"
  echo "  committed $(git -C "$p" rev-parse --short HEAD)"
done
