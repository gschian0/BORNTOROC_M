#!/usr/bin/env bash
set -euo pipefail

models=("$@")
if ((${#models[@]} == 0)); then
  models=("gemma3:1b" "glm4:9b")
fi
endpoint="http://127.0.0.1:11435"

# Wait for the ROC-M GPU bridge (llama.cpp wrapper) to come online.
for _ in {1..60}; do
  if curl --silent --fail "$endpoint/api/tags" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

if ! curl --silent --fail "$endpoint/api/tags" >/dev/null 2>&1; then
  echo "WSL GPU bridge is not responding on $endpoint. Is roc-m-debate-gpu.service running?" >&2
  exit 1
fi

echo "WSL GPU bridge is online at $endpoint"
for model in "${models[@]}"; do
  tags="$(curl --silent --fail "$endpoint/api/tags")"
  if ! grep --extended-regexp --quiet "\"(name|model)\"[[:space:]]*:[[:space:]]*\"${model}\"" <<<"$tags"; then
    echo "Model $model is not available through the GPU bridge." >&2
    exit 1
  fi
  echo "WSL model ready: $model"
done
