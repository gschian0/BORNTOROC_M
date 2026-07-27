# Windows kiosk with an on-demand Linux ROCm pipe

## Operating model

Windows is the production side of the kiosk:

- Ollama listens on `127.0.0.1:11434`.
- The debate coordinator and browser UI listen on `127.0.0.1:8767`.
- Normal and Q2 debate models execute on the Windows Radeon backend.
- Browser TTS, audio-envelope lip sync, and avatar rendering remain in Windows.

Ubuntu/WSL is a retained engineering pipe for ROCm software that is unavailable
or incomplete on Windows. It is not required for a normal debate. WSL contains
ROCm 7.2.1, the ROCDXG-enabled llama.cpp build, and the optional Ollama-compatible
bridge. No Linux models or tools are deleted when the pipe is stopped.

## Resource boundary

The checked-in [`wslconfig-kiosk`](../config/wslconfig-kiosk) caps the WSL VM at
6 GB RAM, 8 processors, and 2 GB swap. It keeps mirrored networking and WSLg,
reclaims idle memory gradually, and allows the VM to become idle after 60 seconds.
The previous user configuration is backed up before the kiosk settings are
installed.

The `roc-m-debate-gpu.service` is disabled by design. Its multi-model bridge can
reserve several gigabytes even when the browser is idle. Use one Linux workload
at a time under the 6 GB cap. If a ROCm-only workload genuinely needs more,
temporarily raise `memory=` and run `wsl --shutdown` for the new limit to apply.

## Controls

From the repository in PowerShell:

```powershell
.\scripts\linux-pipe.ps1 -Action Status
.\scripts\linux-pipe.ps1 -Action Start
.\scripts\linux-pipe.ps1 -Action Shell
.\scripts\linux-pipe.ps1 -Action Stop
```

`Start` initializes the distro but deliberately does not load a model. `Shell`
opens an interactive Ubuntu session. `Stop` stops the optional bridge and shuts
down the WSL VM, returning its memory to Windows.

Inside Linux, `/mnt/c/Users/gschi/Documents/BORNTOROC_M` is the shared source
tree. Windows can reach a manually started Linux HTTP process through localhost
with mirrored networking. The historical bridge uses:

- `11435`: Ollama-compatible router
- `11436`, `11437`: standard llama.cpp model servers
- `11446`-`11448`: Q2 experimental model servers

Those ports are normally closed. To experiment with the full bridge, start it
explicitly:

```powershell
wsl -d Ubuntu-24.04 -u root -- systemctl start roc-m-debate-gpu.service
```

Stop it after the experiment:

```powershell
.\scripts\linux-pipe.ps1 -Action Stop
```

## Lower-than-Q2 experiments

IQ1_M and IQ1_S are below Q2, but llama.cpp requires an importance matrix before
creating them. This is intentional: calibration measures which weights matter
most so extreme compression does not discard them blindly. Build `llama-imatrix`,
collect a representative calibration corpus, create one IQ1 model first, and
compare its coherence, latency, memory, and debate verdict against Q2 before
converting every character.

The avatar viewport should treat the tier as an artistic indicator, not a claim
that model quantization literally lowers image resolution. Q2 can use coarse
pixelation; an IQ1 experiment can use a stronger pixel grid after its model is
successfully calibrated and imported into Windows Ollama.

### Failed quantization experiment

Do not repeat the original Q1/Q2 Qwen conversion path. It requantized an
already-quantized Q4_K source without representative importance calibration.
The Q1_0 build shrank to roughly 504 MB and ran at 100% GPU, but produced
catastrophic multilingual gibberish. The uncalibrated Q2_K build was less
damaged but still produced malformed reasoning markers and unreliable answers.
Both were removed from the kiosk.

For usable low-bit candidates:

1. Start with an F16/BF16 source whenever one is available.
2. Generate an importance matrix from representative debate prompts.
3. Prefer an importance-aware mixed quant such as IQ2_M.
4. Run a fixed English coherence suite before importing it into the theater.
5. Keep Q1 formats as measurement experiments, not production characters.
