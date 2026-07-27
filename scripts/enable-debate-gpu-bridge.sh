#!/usr/bin/env bash
set -euo pipefail

service_source="/mnt/c/Users/gschi/Documents/BORNTOROC_M/wsl/roc-m-debate-gpu.service"
service_target="/etc/systemd/system/roc-m-debate-gpu.service"

sudo systemctl disable --now ollama.service
sudo install -m 0644 "${service_source}" "${service_target}"
sudo systemctl daemon-reload
sudo systemctl enable --now roc-m-debate-gpu.service

echo "Waiting for both GPU models to load..."
for _ in {1..240}; do
  if curl -fsS http://127.0.0.1:11435/api/tags >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

curl -fsS http://127.0.0.1:11435/api/tags
echo
systemctl --no-pager --full status roc-m-debate-gpu.service
echo
echo "GPU debate bridge is ready. Press Enter to close..."
read -r
