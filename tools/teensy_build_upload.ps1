# Compile and upload SpaceDisplayCode to the Teensy MicroMod with arduino-cli.
# Output goes to teensy_build_log.txt next to this script.

$ErrorActionPreference = "Continue"
$here   = Split-Path -Parent $MyInvocation.MyCommand.Path
$log    = Join-Path $here "teensy_build_log.txt"
$sketch = Join-Path (Split-Path -Parent $here) "firmware\teensy\SpaceDisplayCode"
$prof   = "teensy"   # sketch.yaml: board and pinned core version
$fqbn   = "teensy:avr:teensyMM"
$out    = Join-Path $env:TEMP "spacedisplay_teensy_build"

Start-Transcript -Path $log -Force | Out-Null
Write-Host "=== $(Get-Date -Format s)  Teensy build + upload"
Write-Host "Sketch: $sketch"

$cli = Get-Command arduino-cli -ErrorAction SilentlyContinue
if (-not $cli) {
    Write-Host "RESULT: FAIL - arduino-cli not found on PATH"
    Stop-Transcript | Out-Null
    exit 1
}
Write-Host "arduino-cli: $($cli.Source)"
arduino-cli version

Write-Host "`n=== Installed cores"
arduino-cli core list

Write-Host "`n=== Connected boards"
$boardsJson = arduino-cli board list --format json | Out-String
Write-Host $boardsJson

# Find the Teensy's port (protocol "teensy", or a port matched to a teensy FQBN)
$port = $null
try {
    $parsed  = $boardsJson | ConvertFrom-Json
    $entries = if ($parsed.detected_ports) { $parsed.detected_ports } else { $parsed }
    foreach ($e in $entries) {
        $isTeensy = ($e.port.protocol -eq "teensy") -or
                    ($e.matching_boards | Where-Object { $_.fqbn -like "teensy:*" })
        if ($isTeensy) { $port = $e.port.address; break }
    }
} catch {
    Write-Host "Could not parse board list: $_"
}

Write-Host "`n=== Compile (profile $prof)"
if ($port) {
    Write-Host "Teensy port: $port  (compile + upload)"
} else {
    Write-Host "No Teensy port found - compiling only"
}
arduino-cli compile --profile $prof --warnings default --output-dir "$out" "$sketch"
$code = $LASTEXITCODE
if ($code -eq 0 -and $port) {
    # Uses the installed teensy core: the profile lacks Teensy's port detection.
    arduino-cli upload --fqbn $fqbn -p $port --input-dir "$out" "$sketch"
    $code = $LASTEXITCODE
}

if ($code -ne 0)      { Write-Host "`nRESULT: FAIL (exit code $code)" }
elseif ($port)        { Write-Host "`nRESULT: OK - compiled and uploaded to $port" }
else                  { Write-Host "`nRESULT: COMPILED - not uploaded (no Teensy found)" }

Stop-Transcript | Out-Null
exit $code
