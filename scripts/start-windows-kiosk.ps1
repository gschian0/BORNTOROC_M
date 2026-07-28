[CmdletBinding()]
param(
    [int]$Port = 8767,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$repoDir = Split-Path -Parent $PSScriptRoot
$url = "http://127.0.0.1:$Port/"

$env:UV_PROJECT_ENVIRONMENT = Join-Path $repoDir ".venv-windows"
$env:OLLAMA_MAX_LOADED_MODELS = "4"
$env:OLLAMA_NUM_PARALLEL = "1"
$env:OLLAMA_KV_CACHE_TYPE = "q8_0"
$env:OLLAMA_FLASH_ATTENTION = "1"
$env:OLLAMA_VULKAN = "1"
$env:OLLAMA_IGPU_ENABLE = "1"
$env:OLLAMA_HOST = "127.0.0.1:11434"

Set-Location $repoDir
try {
    Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 3 | Out-Null
} catch {
    Get-Process "ollama", "ollama app" -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Process (Get-Command ollama).Source -ArgumentList "serve" -WindowStyle Hidden
}

$deadline = (Get-Date).AddSeconds(45)
do {
    try {
        Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 2 | Out-Null
        $ollamaReady = $true
    } catch {
        $ollamaReady = $false
        Start-Sleep -Seconds 1
    }
} until ($ollamaReady -or (Get-Date) -ge $deadline)
if (-not $ollamaReady) { throw "Windows Ollama did not become ready." }

foreach ($model in @("qwen3:1.7b", "glm4:9b", "gemma3:1b", "gemma3:4b")) {
    ollama pull $model
}

$ui = Start-Process -FilePath (Get-Command uv).Source -ArgumentList @(
    "run", "roc-m-debate-ui",
    "--host", "127.0.0.1",
    "--port", "$Port",
    "--config", "config/debate-kiosk.toml"
) -WorkingDirectory $repoDir -WindowStyle Hidden -PassThru

$deadline = (Get-Date).AddSeconds(60)
do {
    try {
        $health = Invoke-RestMethod -Uri "$url/api/health" -TimeoutSec 2
        $uiReady = [bool]$health.online
    } catch {
        $uiReady = $false
        if ($ui.HasExited) { break }
        Start-Sleep -Seconds 1
    }
} until ($uiReady -or (Get-Date) -ge $deadline)
if (-not $uiReady) { throw "Windows kiosk UI did not become ready at $url" }

Write-Host "ROC-M Debate Windows kiosk is ready at $url"
if (-not $NoBrowser) {
    $edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
    Start-Process $edge -ArgumentList @(
        "--kiosk", $url,
        "--edge-kiosk-type=fullscreen",
        "--no-first-run"
    )
}
try {
    Wait-Process -Id $ui.Id
} finally {
    if ($ui -and -not $ui.HasExited) {
        Stop-Process -Id $ui.Id
    }
}
