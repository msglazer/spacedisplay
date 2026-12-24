# Build SpaceDisplayCode and install it on the Teensy over Wi-Fi, through the ESP32.
#   powershell -ExecutionPolicy Bypass -File teensy_update_wifi.ps1 [-EspHost 192.168.1.21] [-NoBuild]
# curl asks for the password (the ESP32's OTA_PASSWORD, user "admin"); nothing is stored.
# Recovery if anything goes wrong: USB + the Teensy's program button.

param(
    [string]$EspHost = "192.168.1.21",
    [switch]$NoBuild
)

$ErrorActionPreference = "Stop"
$root   = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$sketch = Join-Path $root "firmware\teensy\SpaceDisplayCode"
$out    = Join-Path $env:TEMP "spacedisplay_teensy_build"
$hex    = Join-Path $out "SpaceDisplayCode.ino.hex"

if (-not $NoBuild) {
    Write-Host "Building SpaceDisplayCode..."
    arduino-cli compile --profile teensy --output-dir $out $sketch
    if ($LASTEXITCODE -ne 0) { throw "Build failed" }
}
if (-not (Test-Path $hex)) { throw "No hex file at $hex (build first)" }

$status = curl.exe -s -m 5 "http://$EspHost/api/status" | ConvertFrom-Json
if (-not $status.teensy.online) { throw "The ESP32 says the Teensy is offline" }
Write-Host ("ESP32 {0}, Teensy firmware now: {1}" -f $status.version, $(if ($status.teensy.version) { $status.teensy.version } else { "unknown" }))

Write-Host "Uploading $hex ..."
$reply = curl.exe -s -S -m 120 -u admin -F "firmware=@$hex" "http://$EspHost/api/teensy/update"
Write-Host $reply
$r = $reply | ConvertFrom-Json
if (-not $r.ok) { throw "Upload refused: $($r.error)" }

$last = ""
$heard = Get-Date
while ($true) {
    Start-Sleep -Milliseconds 700
    try { $u = (curl.exe -s -m 5 "http://$EspHost/api/teensy/update" | ConvertFrom-Json) } catch { $u = $null }
    if (-not $u) {
        if (((Get-Date) - $heard).TotalSeconds -gt 60) { throw "No answer from the ESP32 for a minute. Check on the control page which version the Teensy runs." }
        continue
    }
    $heard = Get-Date
    $line = "{0,-11} {1,7} / {2} bytes" -f $u.update.state, $u.update.sent, $u.update.size
    if ($line -ne $last) { Write-Host $line; $last = $line }
    if ($u.update.state -eq "done")   { Write-Host "Done: Teensy now runs $($u.teensy.version)"; exit 0 }
    if ($u.update.state -eq "failed") { Write-Host "FAILED: $($u.update.error)"; exit 1 }
    if ($u.update.state -eq "idle")   { Write-Host "FAILED: the ESP32 restarted during the update. Check on the control page which version the Teensy runs, then try again."; exit 1 }
}
