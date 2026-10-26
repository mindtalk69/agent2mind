#!/bin/sh
# Move a plaintext DEEPSEEK_API_KEY out of ~/.profile and into ~/.config/agent2mind/deepseek.key (600).
#
# Written for the agent user (orca), whose home owns the dotfiles. Idempotent: a second run
# verifies the reference instead of migrating again. Prints one JSON line and never the key.
set -eu
umask 077

HOME="${HOME:-/home/orca}"
PROFILE="$HOME/.profile"
CFG="$HOME/.config/agent2mind"
KEYFILE="$CFG/deepseek.key"
STAMP="$(date +%Y%m%d-%H%M%S)"

say() { printf '%s\n' "$*"; }
fail() { say "{\"ok\":false,\"error\":\"$1\"}"; exit 1; }

[ -f "$PROFILE" ] || fail "no-profile"

line="$(grep -E '^[[:space:]]*export[[:space:]]+DEEPSEEK_API_KEY=' "$PROFILE" | head -n 1 || true)"
if [ -z "$line" ]; then
  if [ -f "$KEYFILE" ]; then say '{"ok":true,"already":"keyfile"}'; else say '{"ok":true,"already":"none"}'; fi
  exit 0
fi

value="${line#*=}"
case "$value" in
  \"*\") value="${value#\"}"; value="${value%\"}" ;;
  \'*\') value="${value#\'}"; value="${value%\'}" ;;
esac
case "$value" in
  sk-*) ;;
  '$(cat'*|'$('*|'${'*)
    [ -f "$KEYFILE" ] || fail "reference-without-keyfile"
    secret="$(cat "$KEYFILE")"
    seen="$(bash -c '. "$HOME/.profile" >/dev/null 2>&1; printf %s "${DEEPSEEK_API_KEY:-}"' 2>/dev/null || true)"
    [ "$seen" = "$secret" ] || fail "reference-does-not-resolve"
    profileLiteral=0
    grep -qF "$secret" "$PROFILE" 2>/dev/null && profileLiteral=1
    backupsWithKey=0
    for f in "$HOME"/.profile.agent2mind.bak.* "$HOME"/.bashrc.agent2mind.bak.*; do
      [ -f "$f" ] || continue
      grep -qF "$secret" "$f" 2>/dev/null && backupsWithKey=$((backupsWithKey + 1))
    done
    other=""
    for f in "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.zshrc"; do
      [ -f "$f" ] || continue
      grep -qF "$secret" "$f" 2>/dev/null && other="$other $(basename "$f")"
    done
    say "{\"ok\":true,\"already\":\"referenced\",\"mode\":\"$(stat -c '%a' "$KEYFILE")\",\"bytes\":$(wc -c < "$KEYFILE" | tr -d ' '),\"profileLiteral\":$profileLiteral,\"backupsWithKey\":$backupsWithKey,\"alsoIn\":\"${other# }\"}"
    exit 0
    ;;
  *) fail "unexpected-key-shape" ;;
esac

mkdir -p "$CFG"
printf '%s\n' "$value" > "$KEYFILE.tmp"
chmod 600 "$KEYFILE.tmp"
mv "$KEYFILE.tmp" "$KEYFILE"

profmode="$(stat -c '%a' "$PROFILE")"
cp "$PROFILE" "$PROFILE.agent2mind.bak.$STAMP"
chmod 600 "$PROFILE.agent2mind.bak.$STAMP"

tmp="$PROFILE.agent2mind.new.$STAMP"
awk '
  /^[[:space:]]*export[[:space:]]+DEEPSEEK_API_KEY=/ {
    print "export DEEPSEEK_API_KEY=\"$(cat \"$HOME/.config/agent2mind/deepseek.key\" 2>/dev/null)\""
    next
  }
  { print }
' "$PROFILE" > "$tmp"
chmod "$profmode" "$tmp"
mv "$tmp" "$PROFILE"

# Apply backups taken before this migration still carry the literal secret.
redacted=0
for f in "$HOME"/.profile.agent2mind.bak.* "$HOME"/.bashrc.agent2mind.bak.*; do
  [ -f "$f" ] || continue
  grep -qF "$value" "$f" 2>/dev/null || continue
  if awk -v s="$value" '{ gsub(s, "[REDACTED by agent2mind]", $0); print }' "$f" > "$f.tmp"; then
    mv "$f.tmp" "$f"
    chmod 600 "$f"
    redacted=$((redacted + 1))
  else
    rm -f "$f.tmp"
  fi
done

other=""
for f in "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.zshrc"; do
  [ -f "$f" ] || continue
  grep -qF "$value" "$f" 2>/dev/null && other="$other $(basename "$f")"
done

bash -n "$PROFILE" || fail "profile-syntax"
seen="$(bash -c '. "$HOME/.profile" >/dev/null 2>&1; printf %s "${DEEPSEEK_API_KEY:-}"' 2>/dev/null || true)"
[ "$seen" = "$value" ] || fail "key-does-not-resolve"

say "{\"ok\":true,\"migrated\":true,\"mode\":\"$(stat -c '%a' "$KEYFILE")\",\"backupsRedacted\":$redacted,\"alsoIn\":\"${other# }\"}"
