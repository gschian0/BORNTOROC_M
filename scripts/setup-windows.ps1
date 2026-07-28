[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$models = @("qwen3:1.7b", "qwen3:8b", "gemma3:4b")

if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    throw "WinGet is required. Install or update App Installer from Microsoft Store."
}

if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
    winget install --id astral-sh.uv --exact --source winget --accept-package-agreements --accept-source-agreements
    $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
}

if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
    winget install --id Ollama.Ollama --exact --source winget --accept-package-agreements --accept-source-agreements
    $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
}

if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
    throw "uv was installed but is not on PATH yet. Open a new PowerShell and rerun this script."
}
if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
    throw "Ollama was installed but is not on PATH yet. Open a new PowerShell and rerun this script."
}

[Environment]::SetEnvironmentVariable("OLLAMA_MAX_LOADED_MODELS", "4", "User")
[Environment]::SetEnvironmentVariable("OLLAMA_NUM_PARALLEL", "1", "User")
[Environment]::SetEnvironmentVariable("OLLAMA_KV_CACHE_TYPE", "q8_0", "User")
[Environment]::SetEnvironmentVariable("OLLAMA_FLASH_ATTENTION", "1", "User")
[Environment]::SetEnvironmentVariable("OLLAMA_VULKAN", "1", "User")
[Environment]::SetEnvironmentVariable("OLLAMA_IGPU_ENABLE", "1", "User")
$env:OLLAMA_MAX_LOADED_MODELS = "4"
$env:OLLAMA_NUM_PARALLEL = "1"
$env:OLLAMA_KV_CACHE_TYPE = "q8_0"
$env:OLLAMA_FLASH_ATTENTION = "1"
$env:OLLAMA_VULKAN = "1"
$env:OLLAMA_IGPU_ENABLE = "1"
$env:UV_PROJECT_ENVIRONMENT = Join-Path $PSScriptRoot "..\.venv-windows"

uv sync

Get-Process "ollama", "ollama app" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Process (Get-Command ollama).Source -ArgumentList "serve" -WindowStyle Hidden
Start-Sleep -Seconds 3

foreach ($model in $models) {
    ollama pull $model
}

Write-Host "Setup complete. Run: .\scripts\start-windows-ui.ps1"
Write-Host "Use -Quality to run the original 7-8B, two-round preset."
Write-Host "After preloading, inspect memory placement with: ollama ps"
