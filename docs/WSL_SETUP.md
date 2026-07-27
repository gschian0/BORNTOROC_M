# WSL2 setup for the OmniBook Ultra

The detected machine has Windows 11, 32 GB RAM, Ryzen AI 9 365, and Radeon 880M.
WSL is not installed yet. Installation changes Windows features and requires an
administrator terminal and a restart, so it is intentionally a separate step.

## 1. Prepare Windows inference

From an ordinary PowerShell in the repository:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\setup-windows.ps1
```

Confirm that Ollama answers on Windows:

```powershell
ollama list
Invoke-RestMethod http://127.0.0.1:11434/api/tags
```

## 2. Install WSL2 and Ubuntu

Open **PowerShell as Administrator**, return to this repository, and run:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\install-wsl.ps1
```

The script checks Windows 11 and UEFI virtualization, downloads current WSL/WSLg
directly from Microsoft, installs Ubuntu 24.04, and copies `wsl/.wslconfig` to your
Windows user profile. It explicitly enables GUI applications, gives WSL at most
20 GB RAM and 8 GB disk-backed swap, leaving roughly 12 GB of physical RAM for
Windows and shared Radeon graphics. It avoids the Microsoft Store source currently
failing certificate validation on this machine. Restart Windows when it completes.

Mirrored networking already provides host loopback, so the template does not set
the ineffective `localhostForwarding` option. Sparse VHD is left at WSL's safe
default because WSL 2.7.11 warns that forcing it can risk data corruption.

After restarting, verify the Windows side before launching Ubuntu:

```powershell
.\scripts\verify-wsl.ps1
```

This fails clearly if the current WSL package, WSLg component, Ubuntu 24.04
registration, WSL2 mode, or GUI/memory configuration is missing.

After restart, open **Ubuntu 24.04** from Start. Create the requested Linux username
and password. The Linux account is separate from the Windows account.

Check the installation in PowerShell:

```powershell
wsl --update
wsl --list --verbose
```

Ubuntu must show version `2`. If it does not:

```powershell
wsl --set-version Ubuntu-24.04 2
```

## 3. Set up uv inside Ubuntu

The current repository appears in WSL at:

```bash
cd /mnt/c/Users/gschi/Documents/BORNTOROC_M
bash scripts/setup-wsl.sh
```

This installs X11 and Wayland diagnostics, PipeWire, `pipewire-pulse`,
WirePlumber, Pulse-compatible client tools, FFmpeg,
OpenGL/Mesa, Vulkan, and VA-API/VDPAU video diagnostics. WSLg itself remains a
Microsoft-managed system distro; do not install a separate X server, desktop
environment, or standalone PulseAudio daemon. PipeWire owns Ubuntu audio and
uses a dedicated local compatibility socket plus a speaker tunnel to WSLg.

Audacity is installed from Ubuntu's official Noble backports repository. The
backported 3.7.x build is used instead of Noble's older 3.4.2 package. Setup
installs `~/.local/bin/audacity-wsl`, which runs the wxWidgets interface through
WSLg's X11 compatibility path and uses Mesa's accelerated AMD D3D12 renderer. A
shell alias makes `audacity` use this launcher after opening a new Ubuntu
terminal.

If WSLg displays a malformed `[WARN:COPY MODE]` modal or leaves an Audacity
window stuck open, close Audacity and run `wsl --shutdown` from PowerShell before
launching it again. The text is a malformed window identifier rather than a
supported Audacity preference key.

The source remains under `/mnt/c`, but WSL stores its `uv` environment at
`~/.venvs/roc-m-debate` and its cache under `~/.cache/uv`. This is intentional:
Windows and Linux virtual environments are incompatible, and creating the Linux
environment on NTFS can fail with `Operation not permitted`. The setup adds these
locations to `~/.bashrc` for future `uv run` commands.

Do not globally set `GALLIUM_DRIVER=d3d12` on this machine. The Audacity launcher
sets it only for Audacity and pairs it with `GDK_BACKEND=x11`; forcing D3D12 for
Wayland applications caused window instability. Other WSLg applications retain
their default renderer. Vulkan and `/dev/dxg` remain available, and Windows
Ollama inference is unaffected.

Ubuntu 24.04 does not currently install a D3D12 VA-API video driver on this
system, so the verifier can warn about VA-API while GUI video still plays through
FFmpeg/VLC CPU decoding.

The setup enables systemd and the WSL GPU projection in `/etc/wsl.conf`. Apply it
once from Windows PowerShell, then reopen Ubuntu and verify everything:

```powershell
wsl --shutdown
wsl --distribution Ubuntu-24.04
```

```bash
cd /mnt/c/Users/gschi/Documents/BORNTOROC_M
bash scripts/verify-wsl.sh
```

The essential GUI, Wayland/X11, and audio checks must report `PASS`. GPU OpenGL,
Vulkan, and hardware video decoding can report `WARN` without breaking WSLg;
support depends on the installed AMD Windows driver.

Test real applications with:

```bash
xclock                    # GUI/X11 window
speaker-test -t sine -c 2 # audio output; press Ctrl+C
ffplay -f lavfi -i testsrc2=size=1280x720:rate=30 # GUI/video; press q
```

WSLg can also provide microphone input through its RDP source. The current
PipeWire 1.0 bridge verifies speaker output; microphone tunnel availability is
reported separately by `verify-wsl.sh`. Windows may
ask for microphone permission; enable it under **Settings > Privacy & security >
Microphone** for desktop apps.

For faster source file operations, you may later clone or copy the project into
`~/src/roc-m-debate`; the Windows-mounted source location is fine now that the
environment and cache live on the Linux filesystem.

## 4. Run from WSL against Windows Ollama

Leave Ollama running in Windows, then in Ubuntu run:

```bash
curl http://127.0.0.1:11434/api/tags
uv run roc-m-debate "Should AI assistants be allowed to make autonomous purchases?"
```

The included `.wslconfig` uses mirrored networking, available on current Windows
11 WSL. If localhost does not connect, update WSL and restart it:

```powershell
wsl --update
wsl --shutdown
```

Then reopen Ubuntu. Also allow Ollama through Windows Firewall if Windows prompts.

## 5. Verify the 16 GB target

While the debate is running, use Windows PowerShell:

```powershell
ollama ps
Get-Process ollama | Select-Object ProcessName, WorkingSet64, PrivateMemorySize64
```

`ollama ps` shows each model's loaded size and whether it is on GPU, CPU, or split.
The app sends `keep_alive=-1`, while `OLLAMA_MAX_LOADED_MODELS=3` permits all three
to remain loaded if memory allows. Close other memory-heavy apps before testing.

To unload them later:

```powershell
ollama stop qwen3:8b
ollama stop glm4:9b
ollama stop mistral:7b
```

## Optional native WSL inference

Ollama's current Linux hardware page lists Ryzen AI 9 365 and `gfx1150`, but AMD's
ROCm 7.2.1 WSL framework matrix does not list this APU. Treat native WSL GPU use as
experimental; do not use `HSA_OVERRIDE_GFX_VERSION` unless diagnosing with current
Ollama/ROCm documentation.

Inside Ubuntu:

```bash
curl -fsSL https://ollama.com/install.sh | sh
sudo systemctl edit ollama.service
```

Add these lines in the editor:

```ini
[Service]
Environment="OLLAMA_MAX_LOADED_MODELS=3"
Environment="OLLAMA_NUM_PARALLEL=1"
Environment="OLLAMA_KV_CACHE_TYPE=q8_0"
Environment="OLLAMA_FLASH_ATTENTION=1"
```

Then restart and test detection:

```bash
sudo systemctl daemon-reload
sudo systemctl restart ollama
ollama pull qwen3:8b
ollama pull glm4:9b
ollama pull mistral:7b
uv run roc-m-debate "Is open-source AI strategically necessary?"
ollama ps
```

If `ollama ps` reports `100% CPU`, the WSL GPU path is unavailable with the current
driver/runtime combination. Keep the WSL Python client and return to Windows Ollama;
the debate behavior and configuration stay identical.

## Troubleshooting

- `wsl --install` requests a keypress: run the provided script from elevated
  PowerShell, or press Escape and check that the terminal is elevated.
- `WSLg projection or Wayland socket is missing`: run `wsl --update --web-download`
  and `wsl --shutdown` in elevated PowerShell, then reopen Ubuntu.
- Audio fails: run `bash scripts/configure-pipewire-wsl.sh`, confirm `wpctl status`
  lists `WSLg Speakers`, and verify `PULSE_SERVER` points to
  `/run/user/<uid>/roc-m-pulse`.
- GUI says `cannot open display`: do not manually set `DISPLAY`; remove old X-server
  settings from `.bashrc`, run `wsl --shutdown`, and retry.
- Video acceleration warns: CPU video decoding remains available through FFmpeg.
  `vainfo` requires a compatible D3D12 VA-API driver that Ubuntu does not currently
  provide on this Radeon WSL installation; this warning is expected.
- `uv: command not found`: run `source ~/.bashrc` or add `$HOME/.local/bin` to PATH.
- Ollama unloads models: close applications, reduce `context_length` to 2048, or
  replace one 8B model with `gemma3:4b`.
- The machine becomes sluggish: use only two resident models or reduce WSL memory.
- Models run on CPU: Windows Vulkan may still split layers; inspect `ollama ps` and
  update the AMD Adrenalin driver before experimenting with WSL ROCm.

## Support reality

As of July 2026, AMD ROCm 7.2.1 native Windows PyTorch officially lists discrete
`gfx1100`, `gfx1101`, `gfx1200`, and `gfx1201` products, not Radeon 880M `gfx1150`.
Ollama supports this Ryzen APU on Linux and offers Vulkan for additional Windows
GPU coverage. That is why this template does not install AMD's Windows PyTorch
wheels or claim official native Windows ROCm support for this laptop.
