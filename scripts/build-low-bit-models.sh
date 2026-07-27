#!/usr/bin/env bash
set -euo pipefail

llama_root="${HOME}/src/llama.cpp"
build_dir="${llama_root}/build-rocdxg"
quantizer="${build_dir}/bin/llama-quantize"
output_dir="${HOME}/models/roc-m-low-bit"

qwen_source="/mnt/c/Users/gschi/.ollama/models/blobs/sha256-3d0b790534fe4b79525fc3692950408dca41171676ed7e21db57af5c65ef6ab6"
glm_source="/usr/share/ollama/.ollama/models/blobs/sha256-b506a070d1152798d435ec4e7687336567ae653b3106f73b7b4ac7be1cbc4449"
gemma_source="/usr/share/ollama/.ollama/models/blobs/sha256-7cd4618c1faf8b7233c6c906dac1694b6a47684b37b8895d470ac688520b9c01"

cmake --build "${build_dir}" --config Release --parallel "$(nproc)" --target llama-quantize
mkdir -p "${output_dir}"

quantize() {
  local source="$1"
  local target="$2"
  if [[ -s "${target}" ]]; then
    echo "Already ready: ${target}"
    return
  fi
  echo
  echo "Creating destructive Q2_K copy: ${target}"
  "${quantizer}" --allow-requantize "${source}" "${target}" Q2_K "$(nproc)"
}

quantize "${qwen_source}" "${output_dir}/qwen3-1.7b-q2_k.gguf"
quantize "${glm_source}" "${output_dir}/glm4-9b-q2_k.gguf"
quantize "${gemma_source}" "${output_dir}/gemma3-1b-q2_k.gguf"

echo
ls -lh "${output_dir}"/*.gguf
echo
echo "Ultra-low-bit Q2_K models are ready. Press Enter to close..."
read -r
