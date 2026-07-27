#!/usr/bin/env bash
set -euo pipefail

pkill audacity 2>/dev/null || true

mkdir -p "$HOME/.local/bin"

cat >"$HOME/.local/bin/audacity-wsl" <<'EOF'
#!/usr/bin/env bash
export GDK_BACKEND=x11
export GALLIUM_DRIVER=d3d12
export MESA_D3D12_DEFAULT_ADAPTER_NAME=AMD
export PULSE_SERVER="unix:${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/roc-m-pulse"
exec /usr/bin/audacity "$@"
EOF
chmod +x "$HOME/.local/bin/audacity-wsl"

sed -i '/# ROC-M Debate WSLg AMD acceleration/,+2d' "$HOME/.bashrc"
if ! grep -Fq '# ROC-M Debate Audacity launcher' "$HOME/.bashrc"; then
  cat >>"$HOME/.bashrc" <<'EOF'

# ROC-M Debate Audacity launcher
alias audacity="$HOME/.local/bin/audacity-wsl"
EOF
fi

echo "Audacity WSL profile configured. Launch with: audacity-wsl"