# Setup: build and upload

This is for the board. To install or run the Satellite Tracker, see
[its README](../tracker/README.md).

## First build on a new machine

Windows, in PowerShell. The builds are checked on GitHub (Linux), but these steps have not yet been
run start to finish on a clean Windows PC. Correct them here if something differs.

1. Install Git and [arduino-cli](https://docs.arduino.cc/arduino-cli/installation) (1.6.0 is the
   version used so far), then open a new PowerShell window. `arduino-cli version` should answer.

   ```
   winget install --id Git.Git --exact
   winget install --id ArduinoSA.CLI --exact --version 1.6.0
   ```

2. Clone the repo. Run everything below from this folder.

   ```
   git clone https://github.com/msglazer/spacedisplay.git
   cd spacedisplay
   ```

3. Create `secrets.h` and set both passwords in it. If the ESP32 is already running, use the
   `OTA_PASSWORD` it has now, because Wi-Fi updates ask for it. `PORTAL_PASSWORD` is for the Wi-Fi
   setup hotspot (8 to 63 characters; the sketch doesn't compile without it). Never commit `secrets.h`.

   ```
   copy firmware\esp32\SpaceDisplay_ESP32\secrets.example.h firmware\esp32\SpaceDisplay_ESP32\secrets.h
   notepad firmware\esp32\SpaceDisplay_ESP32\secrets.h
   ```

4. Install the Teensy board package (skip this if you already use Teensy in Arduino IDE 2).
   Compiling doesn't need it, but arduino-cli needs it to find the board for a USB upload:

   ```
   arduino-cli core update-index --additional-urls https://www.pjrc.com/teensy/package_teensy_index.json
   arduino-cli core install teensy:avr@1.62.0 --additional-urls https://www.pjrc.com/teensy/package_teensy_index.json
   ```

5. Compile both sketches. The first ESP32 build downloads over 2 GB of tools and is slow (see below).

   ```
   arduino-cli compile --profile teensy firmware/teensy/SpaceDisplayCode
   arduino-cli compile --profile esp32 firmware/esp32/SpaceDisplay_ESP32
   ```

6. Connect each board's USB port and run `arduino-cli board list`. The ESP32 is a "Silicon Labs
   CP210x" COM port in Device Manager; if it has no COM port, install the
   [CP210x driver](https://www.silabs.com/developers/usb-to-uart-bridge-vcp-drivers?tab=downloads).
   The Teensy needs no driver to be programmed.
7. Upload with the USB commands under [Teensy](#teensy) and [ESP32](#esp32), then join the ESP32 to
   Wi-Fi ("First start" below).
8. Check it: the digits count 0 to 9 at power-up, the buttons change the counts, and the
   [control page](#control-page) shows the Teensy online.

## Versions

Each sketch has a `sketch.yaml` with the exact versions, and `--profile` downloads them the first time.

| Sketch | Profile | Board package | Libraries |
|---|---|---|---|
| `firmware/teensy/SpaceDisplayCode` | `teensy` | teensy:avr 1.62.0 | none |
| `firmware/esp32/SpaceDisplay_ESP32` | `esp32` | esp32:esp32 4.0.0 | WiFiManager 2.0.17, ArduinoJson 7.4.3 |

Run the commands below from the repo folder. `arduino-cli board list` shows the ports.

## Teensy

Over USB:

```
arduino-cli compile --profile teensy --output-dir build/teensy firmware/teensy/SpaceDisplayCode
arduino-cli upload --fqbn teensy:avr:teensyMM -p <port> --input-dir build/teensy firmware/teensy/SpaceDisplayCode
```

On Windows, double-clicking `tools/teensy_build_upload.bat` does the same and finds the port.

Over Wi-Fi, through an ESP32 that is already set up (Windows; asks for `OTA_PASSWORD`):

```
powershell -ExecutionPolicy Bypass -File tools\teensy_update_wifi.ps1 -EspHost 192.168.1.21
```

If a USB upload can't find the Teensy, or an update goes wrong, press the Teensy's program button and
upload over USB again.

## ESP32

```
arduino-cli compile --profile esp32 --upload -p <port> firmware/esp32/SpaceDisplay_ESP32
```

- `<port>` is the USB COM port, or the board's IP address with `--protocol network` for Wi-Fi.
- If USB upload fails with "Wrong boot mode detected", hold BOOT while it connects.
- Always use the profile, for Wi-Fi updates too. It selects the 16 MB flash layout, which
  the Teensy update feature needs.
- A full build took 13–23 minutes on the laptop. Keep it awake.

First start: join the `SpaceDisplay-Setup` hotspot with your `PORTAL_PASSWORD` and pick your Wi-Fi
network. Then `http://spacedisplay.local/api/status` should answer.

## Automatic checks

GitHub runs these on every pull request and every push to `main`:

| Workflow in `.github/workflows/` | What it does |
|---|---|
| `compile.yml` | Compiles both sketches |
| `test.yml` | Runs the [quick logic checks](#quick-logic-checks) and the tracker's tests |
| `installer.yml` | Builds the tracker's Windows installer and tries it, only when the tracker changed |

The sketches are compiled with the versions in each `sketch.yaml`. The ESP32 build uses
placeholder passwords, so don't flash a build made there. The arduino-cli
version is set in the workflow file. These checks can't tell whether the buttons, displays or Wi-Fi
work; test those on the board.

## Quick logic checks

`make -C tests` (Linux or WSL, needs only `g++` and `make`) runs the Teensy sketch's logic on a PC:
buttons, limits, digits, resets, saving and serial commands. The
tracker's tests are separate: `npm test` in `tracker/` (`npm.cmd test` in PowerShell).

If the sketch starts using a new Arduino function and this stops compiling, add a one-line stand-in
to `tests/Arduino.h`.

## Control page

Open `web/index.html` in a browser and enter the ESP32's address.

## Serial monitor

```
arduino-cli monitor -p <port> -c baudrate=115200
```
