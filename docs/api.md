# ESP32: Wi-Fi, HTTP API and updates

This is the board's API. The Satellite Tracker has its own, on the PC it runs on:
[Status for other devices](../tracker/README.md#status-for-other-devices).

- WiFiManager setup portal (non-blocking) on hotspot `SpaceDisplay-Setup` when no saved
  network works. It needs `PORTAL_PASSWORD` (0.6.2), because its pages can also
  install firmware. `wifireset` on USB serial, or holding BOOT (GPIO0) 5 s, forgets Wi-Fi.
- DHCP, mDNS `spacedisplay.local`, ArduinoOTA (set `OTA_PASSWORD`).
- Wi-Fi watchdog (0.2.0): `WiFi.reconnect()` every 30 s while down, restart after 5 min
  offline; with the portal open, saved credentials and nobody on it, restart after 5 min.
- API on port 80, CORS open:
  - `GET /api/status`, `GET /api/counts`
  - `POST /api/counts/set {group,value}`, `/inc {group}`, `/dec {group}`, `/reset {group}`
  - `POST /api/brightness {value}` (0.5.0); `brightness` in status, null if unsupported
  - `POST /api/overhead {value}` (0.6.0): 1 or 0 turns the overhead LED on or off. The Teensy turns it off
    after 30 s without this request, so the Satellite Tracker repeats it every 10 s. `overhead_led` in status
    is `true`, `false`, or null if it hasn't been set since the Teensy started
  - `POST /api/comm {value}` (0.7.0, Teensy 0.6.0): the same for the comm pass LED, `comm_led` in status
  - 400 bad input, 503 Teensy offline / not answering.
- USB console: `status`, `wifireset`, `> <raw teensy command>`.
- Heartbeat `GET` every 3 s; Teensy considered offline after 8 s of silence.

## Teensy firmware update over Wi-Fi

(Teensy 0.2.0 + ESP32 0.3.0 or later)

Details in both sketch headers. In short:
- `tools/teensy_update_wifi.ps1` builds the Teensy sketch and uploads the .hex to
  `POST /api/teensy/update` (HTTP Basic, user `admin`, password = `OTA_PASSWORD`; curl prompts
  the user, so Claude can't run this step).
- `GET /api/teensy/update` gives the progress (`state`, `sent`, `size`, `error`), also in
  `/api/status` as `teensy_update`. `POST /api/teensy/update/abort` (same password) stops an update,
  until the Teensy starts installing.
- Errors: 401 wrong or no password, 409 an update is already running or it is too late to abort. While
  an update runs, count and brightness commands answer 503.
- ESP32 checks the hex, stores the image as `/teensy.bin` on FFat, sends it in lock-step
  (`FW BEGIN/DATA/COMMIT/ABORT`, 256-byte blocks, CRC-32 per block and image). Done only when
  the Teensy's `VERSION` reply reports the same image size + CRC.
- Teensy buffers the image at 0x60800000 (below EEPROM at 0x60FC0000), checks CRC, "FCFB"
  header, IVT and the marker `SPACEDISPLAY-TEENSYMM-FW1`, then `fwInstall()` (FASTRUN, NVIC
  off) copies it over the program using the core's `eepromemu_flash_*` routines (in ITCM) and
  resets. Power loss during that copy = USB recovery. Every future Teensy version must keep
  this code and the marker, or Wi-Fi updates stop working.
- FlasherX was not used: no licence published (checked 2026-12-17).

## Control page (`web/index.html`)

Single self-contained HTML file, opened locally in a browser. Default address 192.168.1.21,
changeable on the page (stored in the browser) or with `?host=`. Polls `/api/status` every
2 s, sends one request at a time, never retries a command, and passes parameters in the query
string to avoid CORS preflights.

Teensy firmware box (2026-12-18): choose the .hex, type the update password (not stored), follow
the progress from `teensy_update` in `/api/status`. The page checks the hex format and firmware
marker before sending. Count buttons are disabled while an update runs. Tested against a mock
ESP32 (success, failure, wrong password, bad files, reload mid-update), and used by the user for a
real update (Teensy 0.3.0, 2026-12-18).
