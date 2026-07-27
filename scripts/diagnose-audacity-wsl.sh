#!/usr/bin/env bash
set -uo pipefail

echo "== Processes =="
pgrep -a audacity || true

echo "== PipeWire services =="
systemctl --user --no-pager --full status pipewire pipewire-pulse wireplumber 2>/dev/null || true
PULSE_SERVER="unix:${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/roc-m-pulse" pactl info 2>/dev/null || true
wpctl status 2>/dev/null || true

echo "== X11 windows =="
window_ids="$(xprop -root _NET_CLIENT_LIST 2>/dev/null | grep -o '0x[0-9a-f]*' || true)"
for window_id in $window_ids; do
  echo "-- $window_id"
  xprop -id "$window_id" WM_NAME _NET_WM_NAME WM_CLASS WM_TRANSIENT_FOR 2>/dev/null || true
done

echo "== Preferences =="
find "$HOME/.config/audacity" -maxdepth 1 -type f -printf '%f\n' 2>/dev/null || true
grep -RniE 'copy|warn|mode' "$HOME/.config/audacity" 2>/dev/null | tail -100 || true

echo "== Installed resources =="
grep -RniE 'WARN.*COPY|COPY.*MODE|Warn.*Copy|Copy.*Mode' \
  /usr/share/audacity /usr/share/locale /usr/lib/audacity 2>/dev/null | head -100 || true