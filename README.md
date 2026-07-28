# ROC-M Windows vs WSL Debate

A local, private Windows-versus-Linux debate for this HP OmniBook Ultra 14:

- AMD Ryzen AI 9 365 (Strix Point, Radeon 880M, `gfx1150`)
- 32 GB unified system memory
- Windows 11 and WSL2 templates
- Python managed entirely by `uv`
- Native Windows and WSL Ollama processes with fixed participant roles
- PipeWire and WirePlumber in Ubuntu, tunneled to WSLg audio

> The Ryzen AI 9 365 is **Strix Point**, not Strix Halo. Strix Halo products use
> Ryzen AI Max processors and `gfx1151`. This project uses detected hardware rather
> than applying Strix Halo-specific assumptions to the 880M.

## Run it

Open this repository folder in File Explorer, right-click inside the folder,
choose **Open in Terminal**, and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-windows-kiosk.ps1
```

The launcher starts Ollama when needed, confirms the four standard models are
installed, starts the debate app at `http://127.0.0.1:8767`, and opens Edge in
full-screen kiosk mode. Close the terminal or press `Ctrl+C` to stop the UI.
Use `-NoBrowser` to start the server without opening Edge:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-windows-kiosk.ps1 -NoBrowser
```

On a new Windows installation, run this once before the everyday command:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1
```

That installs or checks `uv` and Ollama, creates `.venv-windows`, configures
four loaded-model slots, and downloads the required model set. Subsequent runs
only need `start-windows-kiosk.ps1`.

## Runtime layout

- Ada, the female debater, uses Windows Ollama at `127.0.0.1:11434`.
- Turing, the male debater, uses native WSL Ollama at `127.0.0.1:11435`.
- Marcus, the GLM4 male debater, shares the native WSL engine sequentially.
- The neutral judge uses Windows Ollama after all three arguments.

Turns remain sequential and share the complete transcript. If either runtime
fails, the debate stops and identifies that side instead of silently failing over.

## Windows quick start

Open PowerShell in this directory and run:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\setup-windows.ps1
uv run roc-m-debate "Should we all get into the AI clown car? How many can we fit into a Tootsie Pop?"
ollama ps
```

The script installs `uv` and Ollama through WinGet, enables Vulkan, allows four
loaded models, uses a lower-memory Q8 KV cache, downloads the models, and creates
the Python environment. Restart Ollama after changing its user environment
variables manually.

Start the native Windows talking interface with the optimized preset:

```powershell
.\scripts\start-windows-ui.ps1 -Port 8766
```

Open `http://127.0.0.1:8766`. The fast preset uses `qwen3:1.7b` for Ada,
`gemma3:1b` for Turing, the compressed 5.5 GB `glm4:9b` for Marcus, and
`gemma3:4b` for the judge. It runs an opening round, a rebuttal round, a
2048-token context, and bounded 160-token turns. On this machine GLM4 measured
about 14 tokens/s and Ollama reported `100% CPU`; the experimental WSL ROCm
path does not currently accelerate the Radeon 880M. Use the larger Windows
models and two rounds with:

```powershell
.\scripts\start-windows-ui.ps1 -Port 8766 -Quality
```

The browser's Windows voices work without extra packages. F5-TTS cloning remains
an optional, heavier install and is not required for the fast speaking interface.

## WSL quick start

Follow [docs/WSL_SETUP.md](docs/WSL_SETUP.md) for the documented two-stage
installation. The runtime arrangement is:

1. Windows Ollama owns port `11434` and runs Ada plus the judge.
2. Native Linux Ollama owns port `11435` and runs Turing and Marcus sequentially.
3. The Python coordinator and browser run on Windows.
4. Ubuntu runs PipeWire, `pipewire-pulse`, and WirePlumber with WSLg tunnels.

The WSL model may use CPU when the Linux GPU backend does not support this APU.
That is slower but preserves the real operating-system boundary.

## Debate UI and local voices

Start the lightweight web interface from Ubuntu:

```bash
uv sync --extra neural-tts
uv run --extra neural-tts roc-m-debate-ui --host 0.0.0.0
```

Open `http://127.0.0.1:8765`. Each participant can use a different Windows
system voice or an F5-TTS cloned profile. To create a clone, provide a short,
clear reference under **Create voice profile**. Click **Record**, allow microphone
access, speak for roughly 6-12 seconds, stop, preview it, and enter the exact words
spoken. WAV, WebM, Ogg, and MP3 file uploads remain available as a fallback.
Profiles stay under `~/.local/share/roc-m-debate/voices`; generated speech is
returned directly to the browser and is not uploaded by this application.

The interface loads three instances of the open-source
[TalkingHead](https://github.com/met4citizen/TalkingHead) 3D avatar, vendored
at `vendor/TalkingHead` from pinned commit
`eed58d198076a7e1e825f804802921c4d3804d46`. F5-TTS
audio is decoded in the browser and sent to the avatar with estimated word
timings for English viseme lip-sync. Windows system voices use a simpler
speech-duration mouth animation because the browser Web Speech API does not
expose their raw audio or phoneme timings. The TalkingHead source and demo GLB
are served locally by this application. Three.js is loaded from jsDelivr; debate
text, Ollama inference, and local TTS remain local. The bundled judge mesh is a
neutral human model with metallic treatment; a true mechanical judge requires a
separately licensed TalkingHead-compatible GLB.

For exact lip-sync without an account or API key, enable **Local HeadTTS
lip-sync** and choose a Kokoro voice. HeadTTS generates both speech and
phoneme-level viseme timings in the browser and sends them directly to
TalkingHead. It prefers WebGPU and falls back to WASM. The first use downloads
the Kokoro model and selected voice from Hugging Face; the browser caches them
for later sessions.

Only clone your own voice or a voice whose speaker has explicitly authorized
this use. F5-TTS is loaded only when a cloned profile speaks. On this `gfx1150`
WSL configuration it runs on CPU because native ROCm compute is unavailable, so
the first turn also downloads model weights and can take substantially longer.
System voices remain the fast fallback.

## Windows kiosk and optional Linux pipe

For the Windows Home proof-of-concept, start the entire debate on the Windows
Radeon endpoint:

```powershell
.\scripts\start-windows-kiosk.ps1
```

This opens Edge in command-line kiosk mode on port `8767`. Add `-NoBrowser` when
developing in an existing browser window. The kiosk starts with the standard,
full-resolution model preset. Keep that mode for normal debates: it is fast
enough on this machine and avoids unnecessary model compression. The calibrated
low-bit preset remains available from the **Model Resolution Theatre** selector
as an optional fallback if model storage or shared RAM becomes constrained.

The WSL/ROCDXG installation is retained as an on-demand engineering pipe for
ROCm-only workloads, but its multi-model service is disabled so it does not
reserve RAM during a Windows debate. See
[Windows kiosk with an on-demand Linux ROCm pipe](docs/WINDOWS_KIOSK_LINUX_PIPE.md)
for the architecture, ports, memory cap, and start/stop commands.

## Customize

Edit [config/debate.toml](config/debate.toml) to change models, roles, rounds,
context length, or temperature. Model names must match `ollama list`.

Useful commands:

```powershell
ollama ps
ollama list
uv run python -m unittest discover -s tests -v
```

`ollama ps` is authoritative for loaded size and CPU/GPU placement. Windows reports
only 512 MB of dedicated VRAM for this iGPU, but the 880M uses shared system memory.
