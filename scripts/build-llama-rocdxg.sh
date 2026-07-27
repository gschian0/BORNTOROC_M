#!/usr/bin/env bash
set -euo pipefail

source_dir="${HOME}/src/llama.cpp"
build_dir="${source_dir}/build-rocdxg"
glm_model="/usr/share/ollama/.ollama/models/blobs/sha256-b506a070d1152798d435ec4e7687336567ae653b3106f73b7b4ac7be1cbc4449"

export HSA_ENABLE_DXG_DETECTION=1
export LD_LIBRARY_PATH="/opt/rocm/lib:/usr/local/lib${LD_LIBRARY_PATH:+:${LD_LIBRARY_PATH}}"
export PATH="/opt/rocm/bin:${PATH}"

mkdir -p "$(dirname "${source_dir}")"
if [[ -d "${source_dir}/.git" ]]; then
  git -C "${source_dir}" fetch --depth=1 origin master
  git -C "${source_dir}" reset --hard FETCH_HEAD
else
  git clone --depth=1 https://github.com/ggml-org/llama.cpp.git "${source_dir}"
fi

cmake -S "${source_dir}" -B "${build_dir}" \
  -DGGML_HIP=ON \
  -DAMDGPU_TARGETS=gfx1150 \
  -DCMAKE_BUILD_TYPE=Release \
  -DLLAMA_CURL=OFF \
  -DGGML_NATIVE=OFF
cmake --build "${build_dir}" --config Release --parallel "$(nproc)" \
  --target llama-cli llama-server

echo
echo "Running a short GLM GPU smoke test..."
"${build_dir}/bin/llama-cli" \
  --model "${glm_model}" \
  --gpu-layers 999 \
  --ctx-size 1024 \
  --predict 24 \
  --prompt "Reply with exactly: GPU debate ready."

echo
echo "llama.cpp ROCDXG build and smoke test completed."
echo "Press Enter to close..."
read -r
