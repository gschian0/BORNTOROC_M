[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$distro = "Ubuntu-24.04"
$isAdministrator = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)
if (-not $isAdministrator) {
    throw "Open PowerShell as Administrator, change to this repository, and rerun this script."
}

$windows = Get-CimInstance Win32_OperatingSystem
if ([Environment]::OSVersion.Version.Build -lt 22000) {
    throw "This template requires Windows 11 for the supported WSLg configuration."
}

$virtualization = Get-CimInstance Win32_Processor | Select-Object -First 1
if (-not $virtualization.VirtualizationFirmwareEnabled) {
    throw "CPU virtualization is disabled. Enable SVM/virtualization in UEFI, then rerun this script."
}

Copy-Item "$PSScriptRoot\..\wsl\.wslconfig" "$env:USERPROFILE\.wslconfig" -Force
wsl.exe --install --web-download --distribution $distro --no-launch
if ($LASTEXITCODE -ne 0) {
    throw "WSL installation failed with exit code $LASTEXITCODE."
}

wsl.exe --update --web-download
if ($LASTEXITCODE -ne 0) {
    throw "WSL installed, but its update failed with exit code $LASTEXITCODE."
}

wsl.exe --set-default-version 2
wsl.exe --set-default $distro

Write-Host "WSL, WSLg, and Ubuntu 24.04 are requested. GUI applications, a 20 GB memory ceiling, and 8 GB swap are enabled."
Write-Host "Restart Windows before launching Ubuntu. Create your Linux user, then run scripts/setup-wsl.sh inside Ubuntu."
Write-Host "After restarting, run scripts/verify-wsl.ps1 from PowerShell to verify WSL2, WSLg, and the distro."
Write-Host "Detected Windows: $($windows.Caption), build $([Environment]::OSVersion.Version.Build)"
