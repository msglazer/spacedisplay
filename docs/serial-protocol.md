# Teensy ↔ ESP32 serial link

The firmware update messages (`FW ...`) are described in the header of `SpaceDisplayCode.ino`.

UART1 on both, 115200 8N1, crossed on the PCB.
- Teensy: `Serial1`, pins 0 (RX1, pad 19) / 1 (TX1, pad 17).
- ESP32: `Serial1.begin(115200, SERIAL_8N1, 16, 17)` — GPIO16 = RX1 (pad 19), GPIO17 = TX1 (pad 17).

Text lines ending `\n`, groups 1–4:

| ESP32 → Teensy | Teensy reply |
|---|---|
| `PING` | `PONG` |
| `VERSION` | `VERSION <version> <image bytes> <image crc32>`, the last two in hex (Teensy 0.2.0+) |
| `GET` | `COUNTS c1 c2 c3 c4` |
| `SET <g> <v>` / `INC <g>` / `DEC <g>` / `RESET <g>` | `COUNTS ...` |
| `UPTIME` | `UPTIME <seconds>` (Teensy 0.3.0+) |
| `BRIGHT` / `BRIGHT <0-100>` | `BRIGHT <percent>` (Teensy 0.4.0+) |
| `LED <0\|1>` | `LED <0\|1>`, the overhead LED (Teensy 0.5.0+) |
| `COMMLED <0\|1>` | `COMMLED <0\|1>`, the comm pass LED (Teensy 0.6.0+) |
| invalid | `ERR <reason>` |

Every command gets exactly one reply, in order. The ESP32 sends `PING` after each web command: once
`PONG` arrives, the command's own reply has been received, not just an earlier `COUNTS` (ESP32 0.5.1+). The Teensy also sends `READY` at boot and an
unsolicited `COUNTS ...` whenever a count changes for any reason, and `UPTIME ...` once a minute.

Overhead LED (Teensy 0.5.0, ESP32 0.6.0) and comm pass LED (Teensy 0.6.0, ESP32 0.7.0): the Teensy turns an
LED off after 30 s without a command for it and then sends `LED 0` or `COMMLED 0` by itself, so the sender
has to repeat `LED 1` or `COMMLED 1`.

Uptime (Teensy 0.3.0, ESP32 0.4.0): `/api/status` has `uptime_s` (ESP32) and `teensy.uptime_s` +
`teensy.uptime_age_s` (last value the Teensy reported; null if none). Both are counted in 64 bits,
since `millis()` wraps after 49.7 days. The control page shows each board's software version and
uptime (whole minutes) under the connection status.
