# SpaceDisplay

A custom board with 16 seven-segment digits showing four counts (0–9999), eight buttons to change
them, and Wi-Fi control from a web page.

Two MicroMod processors share the work:

- **Teensy MicroMod** owns the counts, buttons and displays. It works on its own.
- **SparkFun MicroMod ESP32** adds Wi-Fi: an HTTP API, and firmware updates for both boards.

## What is where

| Folder | Contents |
|---|---|
| `firmware/teensy/SpaceDisplayCode/` | Teensy sketch |
| `firmware/esp32/SpaceDisplay_ESP32/` | ESP32 sketch |
| `web/index.html` | Control page: open it in a browser, nothing to install |
| `tracker/` | Satellite Tracker, a Windows app: shows which satellites are overhead or in a comm pass, and lights the display's overhead LED ([how to run it](tracker/README.md)) |
| `tools/` | Windows scripts to build and upload the Teensy sketch |
| `hardware/` | Pin map (PCB files still to be added) |
| `docs/` | [Setup](docs/setup.md), [serial link](docs/serial-protocol.md), [API](docs/api.md), [hardware test log](docs/hardware-log.md) |

## Quick start

1. Install [arduino-cli](https://arduino.github.io/arduino-cli/latest/installation/) and clone this repo.
2. In `firmware/esp32/SpaceDisplay_ESP32/`, copy `secrets.example.h` to `secrets.h` and set the
   password. Git ignores `secrets.h`.
3. From the repo folder:

   ```
   arduino-cli compile --profile teensy firmware/teensy/SpaceDisplayCode
   arduino-cli compile --profile esp32 firmware/esp32/SpaceDisplay_ESP32
   ```

The board and library versions are fixed in each sketch's `sketch.yaml`, and arduino-cli downloads
them on the first build. For a new computer, follow
[First build on a new machine](docs/setup.md#first-build-on-a-new-machine), through to uploading and
Wi-Fi setup.
