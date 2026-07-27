#!/usr/bin/env bash
set -euo pipefail

models=("$@")
if ((${#models[@]} == 0)); then
  models=("gemma3:1b" "glm4:9b")
fi
endpoint="http://127.0.0.1:11435"
state_dir="${XDG_STATE_HOME:-$HOME/.local/state}/roc-m-debate"
log_file="$state_dir/wsl-ollama.log"
pid_file="$state_dir/wsl-ollama.pid"

if ! command -v ollama >/dev/null 2>&1; then
  echo "Ollama is not installed in WSL. Run bash scripts/setup-wsl.sh first." >&2
  exit 1
fi

mkdir -p "$state_dir"
export OLLAMA_HOST="127.0.0.1:11435"
export OLLAMA_MAX_LOADED_MODELS=1
export OLLAMA_NUM_PARALLEL=1
export OLLAMA_KV_CACHE_TYPE=q8_0
export OLLAMA_FLASH_ATTENTION=1

if ! curl --silent --fail "$endpoint/api/tags" >/dev/null 2>&1; then
  if systemctl is-active --quiet ollama.service; then
    echo "The WSL Ollama service is active but not on port 11435. Rerun bash scripts/setup-wsl.sh." >&2
    exit 1
  fi
  nohup ollama serve >"$log_file" 2>&1 &
  echo $! >"$pid_file"
  for _ in {1..30}; do
    if curl --silent --fail "$endpoint/api/tags" >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done
fi

if ! curl --silent --fail "$endpoint/api/tags" >/dev/null 2>&1; then
  echo "WSL Ollama did not start on port 11435. See $log_file" >&2
  exit 1
fi

echo "WSL Ollama is online at $endpoint"
for model in "${models[@]}"; do
  ollama pull "$model"
  echo "WSL model ready: $model"
done
