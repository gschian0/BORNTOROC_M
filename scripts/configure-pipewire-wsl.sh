#!/usr/bin/env bash
set -euo pipefail

if [[ ! -S /mnt/wslg/PulseServer ]]; then
  echo "WSLg PulseServer socket is missing. Run wsl --shutdown in PowerShell and reopen Ubuntu." >&2
  exit 1
fi

runtime_dir="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
local_pulse_server="unix:$runtime_dir/roc-m-pulse"
config_dir="$HOME/.config/pipewire/pipewire.conf.d"
pulse_config_dir="$HOME/.config/pipewire/pipewire-pulse.conf.d"
socket_override_dir="$HOME/.config/systemd/user/pipewire-pulse.socket.d"
environment_dir="$HOME/.config/environment.d"

mkdir -p "$config_dir" "$pulse_config_dir" "$socket_override_dir" "$environment_dir"
cat >"$config_dir/90-wslg-tunnels.conf" <<'EOF'
context.modules = [
    { name = libpipewire-module-pulse-tunnel
      flags = [ ifexists nofail ]
      args = {
          tunnel.mode = sink
          pulse.server.address = "unix:/mnt/wslg/PulseServer"
          node.name = "wslg_output"
          node.description = "WSLg Speakers"
      }
    }
]
EOF

cat >"$pulse_config_dir/90-roc-m-socket.conf" <<EOF
pulse.properties = {
  server.address = [ "unix:$runtime_dir/roc-m-pulse" ]
}
EOF
cat >"$socket_override_dir/override.conf" <<'EOF'
[Socket]
ListenStream=
ListenStream=%t/roc-m-pulse
EOF

printf 'PULSE_SERVER=%s\n' "$local_pulse_server" >"$environment_dir/90-roc-m-pipewire.conf"
sed -i '/# ROC-M Debate PipeWire audio/,+1d' "$HOME/.bashrc"
cat >>"$HOME/.bashrc" <<EOF

# ROC-M Debate PipeWire audio
export PULSE_SERVER="$local_pulse_server"
EOF

systemctl --user daemon-reload
systemctl --user reset-failed pipewire.service pipewire-pulse.service wireplumber.service
systemctl --user enable pipewire.socket wireplumber.service pipewire-pulse.socket
systemctl --user restart pipewire.socket pipewire.service wireplumber.service pipewire-pulse.socket pipewire-pulse.service
export PULSE_SERVER="$local_pulse_server"

for _ in {1..15}; do
  if pactl info 2>/dev/null | grep -q 'PulseAudio (on PipeWire' \
    && wpctl status 2>/dev/null | grep -q 'WSLg Speakers'; then
    echo "PipeWire is online at $local_pulse_server"
    wpctl status
    exit 0
  fi
  sleep 1
done

echo "PipeWire started but its local socket or WSLg speaker tunnel is unavailable." >&2
systemctl --user --no-pager --full status pipewire pipewire-pulse wireplumber >&2 || true
exit 1