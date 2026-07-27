#include <hip/hip_runtime.h>
#include <iostream>

__global__ void add_one(int* value) {
  *value += 1;
}

int main() {
  int device_count = 0;
  hipError_t status = hipGetDeviceCount(&device_count);
  if (status != hipSuccess || device_count < 1) {
    std::cerr << "hipGetDeviceCount failed: " << hipGetErrorString(status)
              << " (devices=" << device_count << ")\n";
    return 1;
  }

  hipDeviceProp_t properties{};
  hipGetDeviceProperties(&properties, 0);

  int* value = nullptr;
  hipMallocManaged(&value, sizeof(int));
  *value = 41;
  hipLaunchKernelGGL(add_one, dim3(1), dim3(1), 0, 0, value);
  status = hipDeviceSynchronize();
  if (status != hipSuccess || *value != 42) {
    std::cerr << "HIP kernel failed: " << hipGetErrorString(status) << "\n";
    hipFree(value);
    return 2;
  }

  std::cout << "HIP GPU OK: " << properties.name << " result=" << *value << "\n";
  hipFree(value);
  return 0;
}
