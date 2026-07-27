#!/usr/bin/env bash
set -euo pipefail

if [[ ! -r /etc/os-release ]]; then
  echo "Cannot identify this Linux distribution." >&2
  exit 1
fi

source /etc/os-release
if [[ "${ID:-}" != "ubuntu" || "${VERSION_ID:-}" != "24.04" ]]; then
  echo "Expected Ubuntu 24.04, found ${PRETTY_NAME:-unknown distribution}." >&2
  exit 1
fi

sudo apt-get update
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y \
  alsa-utils \
  audacity \
  ca-certificates \
  curl \
  ffmpeg \
  libasound2-plugins \
  mesa-utils \
  mesa-utils-extra \
  pipewire \
  pipewire-audio \
  pipewire-pulse \
  pulseaudio-utils \
  vainfo \
  vdpauinfo \
  vulkan-tools \
  wireplumber \
  wayland-utils \
  x11-apps \
  zstd

sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -t noble-backports \
  audacity \
  audacity-data

sudo tee /etc/wsl.conf >/dev/null <<'EOF'
[boot]
systemd=true

[gpu]
enabled=true
EOF

if ! command -v uv >/dev/null 2>&1; then
  curl -LsSf https://astral.sh/uv/install.sh | sh
fi

if ! command -v ollama >/dev/null 2>&1; then
  curl -fsSL https://ollama.com/install.sh | sh
fi

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
sudo install -D -m 0644 \
  "$repo_dir/wsl/ollama.service.conf" \
  /etc/systemd/system/ollama.service.d/roc-m-debate.conf
sudo systemctl daemon-reload
sudo systemctl enable ollama.service
sudo systemctl restart ollama.service

export PATH="$HOME/.local/bin:$PATH"
export UV_PROJECT_ENVIRONMENT="$HOME/.venvs/roc-m-debate"
export UV_CACHE_DIR="$HOME/.cache/uv"
mkdir -p "$HOME/.venvs" "$UV_CACHE_DIR"

profile_block='# ROC-M Debate WSL environment
export PATH="$HOME/.local/bin:$PATH"
export UV_PROJECT_ENVIRONMENT="$HOME/.venvs/roc-m-debate"
export UV_CACHE_DIR="$HOME/.cache/uv"'
if ! grep -Fq '# ROC-M Debate WSL environment' "$HOME/.bashrc"; then
  printf '\n%s\n' "$profile_block" >>"$HOME/.bashrc"
fi

bash "$repo_dir/scripts/configure-pipewire-wsl.sh"
bash "$repo_dir/scripts/configure-audacity-wsl.sh"
cd "$repo_dir"
uv sync

echo
bash "$repo_dir/scripts/verify-wsl.sh"

cat <<'EOF'

WSL Python, PipeWire, and media packages are installed.
The Linux environment is stored at ~/.venvs/roc-m-debate. The Windows .venv
remains separate, so both operating systems can use the same source checkout.
After /etc/wsl.conf changes, run `wsl --shutdown` once in Windows PowerShell,
reopen Ubuntu, and run `bash scripts/verify-wsl.sh` again.

Start the native Linux debate engine on its dedicated port:
  bash scripts/start-wsl-engine.sh gemma3:1b glm4:9b

Then launch the coordinator from Windows PowerShell:
  .\scripts\start-windows-ui.ps1

Ollama may use CPU inference if this AMD GPU is unsupported inside WSL. The
Linux process remains separate and is never silently replaced by Windows.
EOF
