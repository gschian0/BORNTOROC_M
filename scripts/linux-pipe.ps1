param(
    [ValidateSet("Status", "Start", "Shell", "Stop")]
    [string]$Action = "Status",
    [string]$Distro = "Ubuntu-24.04"
)

$ErrorActionPreference = "Stop"

switch ($Action) {
    "Status" {
        wsl.exe --list --verbose
        wsl.exe -d $Distro -- bash -lc @'
printf "\nROCm devices:\n"
if command -v rocminfo >/dev/null 2>&1; then
    rocminfo 2>/dev/null | grep -E 'Name:|Marketing Name:' | head -12 || true
else
    echo "rocminfo is not installed"
fi
printf "\nDebate bridge (intentionally on-demand):\n"
systemctl is-enabled roc-m-debate-gpu.service 2>/dev/null || true
systemctl is-active roc-m-debate-gpu.service 2>/dev/null || true
'@
    }
    "Start" {
        wsl.exe -d $Distro -- bash -lc "printf 'Linux ROCm pipe ready: '; uname -r"
        Write-Host "WSL is available on demand. Use -Action Shell to work inside it."
        Write-Host "The resident debate bridge remains disabled so it does not reserve model RAM."
    }
    "Shell" {
        wsl.exe -d $Distro
    }
    "Stop" {
        wsl.exe -d $Distro -u root -- systemctl stop roc-m-debate-gpu.service
        wsl.exe --shutdown
        Write-Host "Linux pipe stopped; WSL memory will be returned to Windows."
    }
}
