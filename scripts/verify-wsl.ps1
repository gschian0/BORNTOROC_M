[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$distro = "Ubuntu-24.04"
$failures = [System.Collections.Generic.List[string]]::new()

function Write-Check([bool] $Passed, [string] $Message) {
    if ($Passed) {
        Write-Host "PASS  $Message" -ForegroundColor Green
    } else {
        Write-Host "FAIL  $Message" -ForegroundColor Red
        $failures.Add($Message)
    }
}

$versionText = ((wsl.exe --version 2>&1 | Out-String) -replace "`0", "")
Write-Check ($LASTEXITCODE -eq 0) "Current Microsoft WSL package is installed"
Write-Check ($versionText -match "(?im)^WSLg\s+version:\s*\S+") "WSLg component is installed"

$distroRows = (wsl.exe --list --verbose 2>&1 | Out-String) -replace "`0", ""
Write-Check ($distroRows -match [regex]::Escape($distro)) "Ubuntu 24.04 is registered"
Write-Check ($distroRows -match "(?m)^\s*\*?\s*$([regex]::Escape($distro))\s+\S+\s+2\s*$") "Ubuntu 24.04 uses WSL2"

$configPath = Join-Path $env:USERPROFILE ".wslconfig"
$config = if (Test-Path $configPath) { Get-Content $configPath -Raw } else { "" }
Write-Check ($config -match "(?m)^guiApplications\s*=\s*true\s*$") "GUI applications are enabled"
Write-Check ($config -match "(?m)^memory\s*=\s*20GB\s*$") "WSL memory limit is 20 GB"
Write-Check ($config -match "(?m)^swap\s*=\s*8GB\s*$") "WSL swap limit is 8 GB"

try {
    Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 3 | Out-Null
    Write-Check $true "Windows Ollama API on port 11434"
} catch {
    Write-Check $false "Windows Ollama API on port 11434"
}

try {
    Invoke-RestMethod -Uri "http://127.0.0.1:11435/api/tags" -TimeoutSec 3 | Out-Null
    Write-Check $true "WSL Ollama API on port 11435"
} catch {
    Write-Check $false "WSL Ollama API on port 11435"
}

if ($failures.Count -gt 0) {
    Write-Host ""
    throw "WSL host verification failed: $($failures -join '; ')"
}

Write-Host ""
Write-Host "Windows-side WSL checks passed. Launch Ubuntu 24.04 and run bash scripts/setup-wsl.sh."