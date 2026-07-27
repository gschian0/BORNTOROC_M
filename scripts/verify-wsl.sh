#!/usr/bin/env bash
set -uo pipefail

failures=0
warnings=0

pass() { printf 'PASS  %s\n' "$1"; }
warn() { printf 'WARN  %s\n' "$1"; warnings=$((warnings + 1)); }
fail() { printf 'FAIL  %s\n' "$1"; failures=$((failures + 1)); }

if grep -qi microsoft /proc/version && [[ "$(uname -r)" == *WSL2* || -e /run/WSL ]]; then
  pass "Running under WSL2"
else
  fail "This does not appear to be WSL2"
fi

if [[ "$(. /etc/os-release; printf '%s' "${ID:-}:${VERSION_ID:-}")" == "ubuntu:24.04" ]]; then
  pass "Ubuntu 24.04 distro"
else
  fail "Expected Ubuntu 24.04"
fi

if [[ -d /mnt/wslg ]] && [[ -S /mnt/wslg/runtime-dir/wayland-0 ]]; then
  pass "WSLg system distro and Wayland socket"
else
  fail "WSLg projection or Wayland socket is missing"
fi

if [[ -n "${DISPLAY:-}" ]] && [[ -n "${WAYLAND_DISPLAY:-}" ]]; then
  pass "X11 DISPLAY and Wayland environment"
else
  fail "DISPLAY or WAYLAND_DISPLAY is unset"
fi

pipewire_server="unix:${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/roc-m-pulse"
if systemctl --user is-active --quiet pipewire.service \
  && systemctl --user is-active --quiet pipewire-pulse.service \
  && systemctl --user is-active --quiet wireplumber.service; then
  pass "PipeWire, pipewire-pulse, and WirePlumber user services"
else
  fail "PipeWire user services are not all active"
fi

if PULSE_SERVER="$pipewire_server" pactl info 2>/dev/null | grep -q 'PulseAudio (on PipeWire'; then
  pass "Pulse-compatible clients are routed through PipeWire"
else
  fail "PipeWire Pulse compatibility socket is unavailable"
fi

if wpctl status 2>/dev/null | grep -q 'WSLg Speakers'; then
  pass "PipeWire WSLg speaker tunnel"
else
  fail "PipeWire WSLg speaker tunnel is missing"
fi

if wpctl status 2>/dev/null | grep -q 'WSLg Microphone'; then
  pass "PipeWire WSLg microphone tunnel"
else
  warn "PipeWire WSLg microphone tunnel is missing"
fi

if [[ -e /dev/dxg ]]; then
  pass "DirectX vGPU device /dev/dxg"
else
  warn "No /dev/dxg; update WSL and the AMD Windows graphics driver"
fi

renderer="$(glxinfo -B 2>/dev/null | awk -F': ' '/OpenGL renderer string/ {print $2; exit}')"
if [[ -n "$renderer" ]]; then
  pass "OpenGL renderer: $renderer"
  if [[ "$renderer" == *llvmpipe* ]]; then
    warn "OpenGL is software-rendered instead of using D3D12 vGPU"
  fi
else
  warn "OpenGL renderer query failed; retry after wsl --shutdown"
fi

if vulkaninfo --summary >/dev/null 2>&1; then
  pass "Vulkan client support"
else
  warn "Vulkan is unavailable; WSLg GUI/audio can still work"
fi

if bash -c 'vainfo >/dev/null 2>&1' >/dev/null 2>&1; then
  pass "VA-API video acceleration"
else
  warn "VA-API acceleration unavailable; FFmpeg/VLC can still decode on CPU"
fi

if [[ "$(ps -p 1 -o comm= 2>/dev/null)" == "systemd" ]]; then
  pass "systemd is PID 1"
else
  warn "systemd is not active yet; run wsl --shutdown from PowerShell"
fi

if command -v ollama >/dev/null 2>&1; then
  pass "Native Linux Ollama is installed"
else
  fail "Native Linux Ollama is missing; run bash scripts/setup-wsl.sh"
fi

if curl --silent --fail http://127.0.0.1:11435/api/tags >/dev/null 2>&1; then
  pass "Native Linux Ollama API on port 11435"
else
  warn "Linux Ollama is not running; start it with bash scripts/start-wsl-engine.sh"
fi

printf '\nResult: %d failure(s), %d warning(s).\n' "$failures" "$warnings"
if (( failures > 0 )); then
  exit 1
fi