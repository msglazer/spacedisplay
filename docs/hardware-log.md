# Hardware test log and known issues

What was tested on the real boards, and when. The Satellite Tracker isn't covered here. Carried over
from the project notes, so paths and commands are as they were at the time.

- Teensy sketch: compiles without warnings (teensy:avr 1.62.0), uploaded with arduino-cli,
  boots on hardware. Counters confirmed working by the user; saved counts load from EEPROM
  at boot. UART link to the ESP32 works on hardware (`GET` and `PING` answered).
- ESP32 sketch: uploaded over USB and boots (esp32 core 4.0.0). Teensy link and USB console
  work. Joined Wi-Fi through the setup portal. API tested by IP: status, counts, inc, dec, set,
  reset and a 400 on bad input all work. OTA works: 0.2.0 uploaded by IP from SSID B on
  2026-12-17 (`arduino-cli upload -p 192.168.1.21 --protocol network`, full FQBN; it prompts
  for the OTA password, which the user types). 0.2.0 with the 16 MB layout: flash 1,170,900 of
  3,145,728 bytes (37%), global variables 55,884 bytes (17%). The default 4 MB layout would be 89% full.
- ESP32 board: USB connector repaired by the user; shows up as a Silicon Labs CP210x (COM5
  on 2026-12-16). ESP32-D0WDQ6-V3, 16 MB flash confirmed with esptool.
- Teensy Wi-Fi update (2026-12-18): Teensy 0.2.0 installed over USB, ESP32 0.3.0 by OTA. Tested:
  `VERSION` (CRC matches an offline rebuild of the .hex), 401 without password, CORS preflight.
  First Wi-Fi run failed at the first block: Teensy 0.2.0 dropped the session at once
  (`now - fwLastMs` wrapped because fwLastMs was set after the loop's `now`). Fixed in 0.2.1
  (installed over USB); the same fix makes the 1 s count-save delay work for ESP32 changes.
  **Full Wi-Fi update to 0.2.2 succeeded on 2026-12-18** (script ran end to end, VERSION size + CRC matched).
- Uptime (2026-12-18): Teensy 0.3.0 and ESP32 0.4.0 installed. Teensy reports seen on hardware
  exactly 60 s apart (360, 420, 480).
- Brightness (2026-12-19): Teensy 0.4.0 and ESP32 0.5.0 installed. User confirmed smooth dimming,
  0% fully dark with buttons still counting, and 30% restored after a power cycle. 1 kHz PWM whined;
  Teensy 0.4.1 (25 kHz) installed: user confirmed no whine and 1-5% looks fine.
- Seen 2026-12-19: after a shared power-up, ESP32 0.4.0 had no Teensy version (READY missed,
  probably line noise before it). Teensy 0.4.0 sends a newline before READY, and ESP32 0.5.0
  re-asks `VERSION` with each heartbeat until answered (the answer triggers UPTIME + BRIGHT).
- Control page: every control tested against the hardware from a localhost copy. Opening it
  directly as a file in the user's own browser not yet confirmed.
- **Known issue:** USB auto-reset into download mode is unreliable ("Wrong boot mode detected
  (0x13)"). Workaround: hold BOOT (GPIO0 low) while the upload connects. Cause not confirmed;
  suspects are the DTR -> GPIO0 path and a missing/small capacitor on EN.
- **Known issue** (found on a PC, not seen on the board): if a byte is lost on the serial link during a
  Teensy Wi-Fi update, the update can stop with an error instead of sending that block again. The Teensy
  keeps its old program, so just start the update again.
- Fixed in ESP32 0.5.1 (found and checked on a PC, not yet on the board): a web request within a few
  ms of the 3 s heartbeat could answer with the counts from before the change.
- Fixed in Teensy 0.4.2 (found and checked on a PC, not yet on the board): a brightness set less than
  1 s before turning the display off was not saved, so the older one returned after a power cycle.
- Not yet on the boards (Teensy 0.5.1, ESP32 0.6.1; checked on a PC only): the Teensy no longer waits up to 3 s for a
  USB serial monitor at power-up, the ESP32 asks for the brightness again if the answer was missed, and an
  update whose last reply is lost is no longer reported as failed when the Teensy restarts quickly.
- Not yet on the boards: the overhead LED (Teensy 0.5.0, ESP32 0.6.0). Checked on a PC only. To do: set `PIN_LED`
  (`hardware/pin-map.md`), install both versions, press **Test overhead** in the tracker's settings, then quit
  the tracker during a test and check that the LED goes off within 30 s.
- **Network (UniFi, audited 2026-12-17):** UCG Max gateway at 192.168.1.1 + U7 Lite AP. Both
  SSIDs are on the one flat LAN 192.168.1.0/24 ("A" = 2.4 GHz only, "B" = 5 GHz only). Client
  isolation, multicast filtering and IGMP snooping are all **off**, so they were not the cause.
  - Cause found: the U7 Lite had stopped delivering broadcast/multicast to 2.4 GHz clients on
    "A" (after about 3 days up). Turning off group rekey on "A" did not help (left off, was
    3600 s). Restarting the AP fixed it: `spacedisplay.local` and multicast from SSID B 5/5
    after the restart. If it comes back, try Multicast to Unicast + Proxy ARP on "A".
  - The ESP32 did not rejoin Wi-Fi after the AP restart (sketch 0.1.0 relied only on
    `setAutoReconnect`); 0.2.0 adds a retry/restart watchdog, see the sketch header.
  - Watchdog tested 2026-12-17 (AP restart, USB console logged): disconnect reasons 3 then
    202, then **no reconnect attempts for 30 s** (core auto-reconnect had stopped, as with
    0.1.0) until the watchdog's `WiFi.reconnect()`; then core retries every ~2.5 s (201 =
    AP not found) and it rejoined after 80 s without restarting. The 60 s nudge logged a
    harmless "sta is connecting" error.
  - Reaching the ESP32 from a laptop on SSID A works since the AP fix (API by IP and by name).
  - Windows ping counts "Destination host unreachable" as a reply; check for `TTL=`.

## Next steps

1. 192.168.1.21 is reserved for the ESP32 (MAC 34:98:7a:4c:b3:c0) in UniFi since 2026-12-17;
   confirmed: it got .21 after a reboot. Always build with `--profile esp32`, OTA builds included: the
   core defaults to 4 MB, and the two flash options in `sketch.yaml` together give two 3 MB OTA app
   slots + 9.9 MB FATFS. OTA can't change the layout. `OTA_PASSWORD` is in `secrets.h` (not in git); don't print it.
2. Teensy updates: `tools\teensy_update_wifi.ps1` (user types the password). Bump `FW_VERSION` each release.
3. Fix the ESP32 auto-reset circuit (see known issue).
4. More features will be added over the same UART protocol beyond the display counts.
