#!/usr/bin/env bash
set -euo pipefail

drop_in="/etc/systemd/system/ollama.service.d/roc-m-debate.conf"
source_config="/mnt/c/Users/gschi/Documents/BORNTOROC_M/wsl/ollama.service.conf"

sudo install -d -m 0755 "$(dirname "${drop_in}")"
sudo install -m 0644 "${source_config}" "${drop_in}"
sudo systemctl daemon-reload
sudo systemctl restart ollama

echo "Waiting for Ollama on port 11435..."
for _ in {1..30}; do
  if curl -fsS http://127.0.0.1:11435/api/tags >/dev/null; then
    break
  fi
  sleep 1
done

curl -fsS http://127.0.0.1:11435/api/tags >/dev/null
echo "Ollama is online with ROCDXG enabled."
systemctl show ollama \
  --property=Environment \
  --no-pager

echo
echo "Recent GPU discovery log:"
journalctl -u ollama -n 80 --no-pager |
  grep -Ei 'gpu|rocm|hip|gfx|vram|inference|compute' || true

echo
echo "Press Enter to close..."
read -r
