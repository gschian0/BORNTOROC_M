[CmdletBinding()]
param(
    [int]$Port = 8765,
    [switch]$Quality
)

$ErrorActionPreference = "Stop"
$repoDir = Split-Path -Parent $PSScriptRoot
$config = if ($Quality) { "config/debate.toml" } else { "config/debate-fast.toml" }
$windowsModels = if ($Quality) {
    @("qwen3:8b", "gemma3:4b")
} else {
    @("qwen3:1.7b", "gemma3:4b")
}
$wslModels = @("gemma3:1b", "glm4:9b")

$env:UV_PROJECT_ENVIRONMENT = Join-Path $repoDir ".venv-windows"
$env:OLLAMA_MAX_LOADED_MODELS = "3"
$env:OLLAMA_NUM_PARALLEL = "1"
$env:OLLAMA_KV_CACHE_TYPE = "q8_0"
$env:OLLAMA_FLASH_ATTENTION = "1"
$env:OLLAMA_VULKAN = "1"
$env:OLLAMA_IGPU_ENABLE = "1"
$env:OLLAMA_HOST = "127.0.0.1:11434"

function Wait-Ollama([string] $Uri, [string] $Label) {
    $deadline = (Get-Date).AddSeconds(45)
    while ((Get-Date) -lt $deadline) {
        try {
            Invoke-RestMethod -Uri "$Uri/api/tags" -TimeoutSec 2 | Out-Null
            Write-Host "$Label runtime is online at $Uri"
            return
        } catch {
            Start-Sleep -Seconds 1
        }
    }
    throw "$Label runtime did not become available at $Uri."
}

Set-Location $repoDir
try {
    Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 3 | Out-Null
} catch {
    Get-Process "ollama", "ollama app" -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Process (Get-Command ollama).Source -ArgumentList "serve" -WindowStyle Hidden
}
Wait-Ollama "http://127.0.0.1:11434" "Windows"
foreach ($model in $windowsModels) {
    ollama pull $model
}

$resolvedRepo = (Resolve-Path $repoDir).Path
if ($resolvedRepo -notmatch '^([A-Za-z]):\\(.*)$') {
    throw "Could not convert the repository path for Ubuntu-24.04: $resolvedRepo"
}
$wslRepo = "/mnt/$($Matches[1].ToLower())/$($Matches[2].Replace('\', '/'))"
wsl.exe --distribution Ubuntu-24.04 -- bash "$wslRepo/scripts/start-wsl-engine.sh" @wslModels
if ($LASTEXITCODE -ne 0) {
    throw "The WSL runtime failed to start. Run bash scripts/start-wsl-engine.sh inside Ubuntu for details."
}
$wslKeepAlive = Start-Process -FilePath "wsl.exe" -ArgumentList @(
    "--distribution", "Ubuntu-24.04", "--exec", "sleep", "infinity"
) -WindowStyle Hidden -PassThru
Wait-Ollama "http://127.0.0.1:11435" "WSL Linux"

Write-Host "Starting native Windows debate UI with $config"
try {
    uv run roc-m-debate-ui --host 127.0.0.1 --port $Port --config $config
} finally {
    if ($wslKeepAlive -and -not $wslKeepAlive.HasExited) {
        Stop-Process -Id $wslKeepAlive.Id
    }
}
