# SpaceDisplay

A custom board with 16 seven-segment digits showing four counts (0–9999), eight buttons to change
them, and Wi-Fi control from a web page. The same repo has a Windows app that tracks satellites.

**The board** has two MicroMod processors that share the work:

- **Teensy MicroMod** owns the counts, buttons and displays. It works on its own.
- **SparkFun MicroMod ESP32** adds Wi-Fi: an HTTP API, and firmware updates for both boards.

**The Satellite Tracker** shows your satellites on a 3D globe, and which of them are overhead or in a
comm pass. It runs on a Windows PC and doesn't need the board, but can light its overhead and comm pass LEDs.

## What is where

| Folder | Contents |
|---|---|
| `firmware/teensy/SpaceDisplayCode/` | Teensy sketch |
| `firmware/esp32/SpaceDisplay_ESP32/` | ESP32 sketch |
| `web/index.html` | Control page: open it in a browser, nothing to install |
| `tracker/` | Satellite Tracker, an Electron app ([how to install and use it](tracker/README.md)) |
| `tools/` | Windows scripts to build and upload the Teensy sketch |
| `hardware/` | Pin map (PCB files still to be added) |
| `tests/` | Quick checks of the Teensy sketch, run on a PC (the tracker's are in `tracker/test/`) |
| `docs/` | About the board: [setup](docs/setup.md), [serial link](docs/serial-protocol.md), [API](docs/api.md), [hardware test log](docs/hardware-log.md) |

## Quick start: Satellite Tracker

Download the installer from GitHub and run it: see [Install it](tracker/README.md#install-it). Nothing
else in this repo is needed.

## Quick start: the board

1. Install [arduino-cli](https://arduino.github.io/arduino-cli/latest/installation/) and clone this repo.
2. In `firmware/esp32/SpaceDisplay_ESP32/`, copy `secrets.example.h` to `secrets.h` and set the
   two passwords. Git ignores `secrets.h`.
3. From the repo folder:

   ```
   arduino-cli compile --profile teensy firmware/teensy/SpaceDisplayCode
   arduino-cli compile --profile esp32 firmware/esp32/SpaceDisplay_ESP32
   ```

The board and library versions are fixed in each sketch's `sketch.yaml`, and arduino-cli downloads
them on the first build. For a new computer, follow
[First build on a new machine](docs/setup.md#first-build-on-a-new-machine), through to uploading and
Wi-Fi setup.

## Automatic checks

On every pull request GitHub compiles both sketches and runs the quick checks of the Teensy sketch and
the tracker. When the tracker changes, it also builds the installer. See
[Automatic checks](docs/setup.md#automatic-checks).
