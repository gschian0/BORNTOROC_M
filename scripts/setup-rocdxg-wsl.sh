#!/usr/bin/env bash
set -euo pipefail

ROCM_VERSION="7.2.1"
ROCM_BUILD="70201"
SDK_INCLUDE="/mnt/c/Program Files (x86)/Windows Kits/10/Include/10.0.26100.0"
SOURCE_ROOT="${HOME}/src"
ROCDXG_SOURCE="${SOURCE_ROOT}/librocdxg"
BUILD_DIR="${ROCDXG_SOURCE}/build"

if [[ ! -e /dev/dxg ]]; then
  echo "ERROR: /dev/dxg is unavailable. Update WSL and the HP graphics driver first."
  exit 1
fi

if [[ ! -d "${SDK_INCLUDE}/shared" ]]; then
  echo "ERROR: Windows SDK 10.0.26100.0 was not found at ${SDK_INCLUDE}."
  exit 1
fi

echo "Installing ROCm ${ROCM_VERSION} and ROCDXG build prerequisites..."
sudo -v

work_dir="$(mktemp -d)"
trap 'rm -rf "${work_dir}"' EXIT

repo_package="${work_dir}/amdgpu-install_${ROCM_VERSION}.${ROCM_BUILD}-1_all.deb"
wget -q --show-progress \
  "https://repo.radeon.com/amdgpu-install/${ROCM_VERSION}/ubuntu/noble/amdgpu-install_${ROCM_VERSION}.${ROCM_BUILD}-1_all.deb" \
  -O "${repo_package}"

sudo apt-get install -y "${repo_package}"
sudo apt-get update
sudo apt-get install -y \
  rocm \
  cmake \
  build-essential \
  git \
  pkg-config \
  python3-setuptools \
  python3-wheel

mkdir -p "${SOURCE_ROOT}"
if [[ -d "${ROCDXG_SOURCE}/.git" ]]; then
  git -C "${ROCDXG_SOURCE}" fetch --all --prune
  git -C "${ROCDXG_SOURCE}" reset --hard origin/main
else
  git clone https://github.com/ROCm/librocdxg.git "${ROCDXG_SOURCE}"
fi

rm -rf "${BUILD_DIR}"
cmake -S "${ROCDXG_SOURCE}" -B "${BUILD_DIR}" \
  -DWIN_SDK="${SDK_INCLUDE}/shared" \
  -DCMAKE_BUILD_TYPE=Release
cmake --build "${BUILD_DIR}" --parallel "$(nproc)"
sudo cmake --install "${BUILD_DIR}"
sudo ldconfig

echo
echo "Testing ROCDXG GPU discovery..."
export HSA_ENABLE_DXG_DETECTION=1
export LD_LIBRARY_PATH="/usr/local/lib:/opt/rocm/lib${LD_LIBRARY_PATH:+:${LD_LIBRARY_PATH}}"

if [[ -x /opt/rocm/bin/rocminfo ]]; then
  /opt/rocm/bin/rocminfo
else
  rocminfo
fi

echo
echo "ROCDXG setup completed. Leave this window open so Codex can inspect the result."
