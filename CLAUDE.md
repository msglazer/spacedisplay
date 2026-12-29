# SpaceDisplay project

A display board and a satellite tracking app. The board is a custom PCB with two MicroMod processors:
- **Teensy MicroMod** (`firmware/teensy/SpaceDisplayCode/`): owns everything. 8 buttons, 16 TPIC6B595
  shift registers driving 16 seven-segment digits, counts saved in EEPROM.
- **SparkFun MicroMod ESP32** (`firmware/esp32/SpaceDisplay_ESP32/`): Wi-Fi bridge only. HTTP/JSON API,
  relays requests to the Teensy over UART. Teensy must work with the ESP32 absent.
- **Control page** (`web/index.html`): one self-contained file using the ESP32's API.
- **Satellite Tracker** (`tracker/`): Electron desktop app for a Windows PC. Shows satellites on a 3D
  globe (CesiumJS), works out which are overhead or in a comm pass, and serves that as JSON. Can
  light the display's overhead and comm pass LEDs through the ESP32's API.

The user is an engineer. Each sketch's header comment documents its behaviour in detail;
read those first.

Read when relevant:
- `docs/setup.md`: build, upload, first-time Wi-Fi setup, what GitHub checks automatically
- `docs/serial-protocol.md`: commands between the boards
- `docs/api.md`: HTTP API, Wi-Fi behaviour, Teensy update over Wi-Fi, control page
- `docs/hardware-log.md`: what was tested on hardware, known issues, network notes
- `hardware/pin-map.md`: pins, display chain, brightness
- `tracker/README.md`: installing and running the tracker, its settings file and status JSON

## Rules

- Build with `arduino-cli compile --profile teensy|esp32 <sketch folder>`. Versions are pinned in each
  `sketch.yaml`; change them there. A sketch folder must have the same name as its `.ino`.
- Run `make -C tests` after changing the Teensy sketch. Keep it small: a few quick logic checks, no
  hardware simulation. This is a hobby project, and trying things on the board is fine.
- Run `npm test` in `tracker/` after changing the tracker, and keep those tests small too. It must follow
  CelesTrak's rules (top of `celestrak.js`): never ask for the same data twice within 2 hours, tests
  and experiments included. The user's real location and Cesium token stay in their settings file, never in the repo.
- When the tracker's settings, status JSON or behaviour change, update `tracker/README.md` too.
- Passwords go in `secrets.h` (ignored by git). Never print or commit them. When adding one, add a
  placeholder to `secrets.example.h`.
- A change to the serial link touches both sketches, their headers and `docs/serial-protocol.md`;
  an API change also touches `web/index.html` and `docs/api.md`.
- Bump `FW_VERSION` (Teensy) or `FIRMWARE_VERSION` (ESP32) for each release, and
  `version` in `tracker/package.json` for the tracker.
- Every Teensy version must keep the updater code and the marker `SPACEDISPLAY-TEENSYMM-FW1`, or
  Wi-Fi updates stop working.
- Close Arduino IDE 2 before editing a sketch it has open: its auto-save overwrites outside edits.
- Full ESP32 builds took 13-23 min on the laptop. Run them in the background.
