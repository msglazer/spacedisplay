# Setup: build and upload

## Once per computer

1. Install [arduino-cli](https://arduino.github.io/arduino-cli/latest/installation/) (1.6.0 is the
   version used so far) and Git, then clone the repo.
2. Copy `firmware/esp32/SpaceDisplay_ESP32/secrets.example.h` to `secrets.h` in the same folder and
   set `OTA_PASSWORD`. If the ESP32 is already running, use the password it has now, because Wi-Fi
   updates ask for it. Never commit `secrets.h`.

3. To upload to the Teensy over USB, install its board package (skip this if you already use
   Teensy in Arduino IDE 2). arduino-cli needs it to find the board:

   ```
   arduino-cli core update-index --additional-urls https://www.pjrc.com/teensy/package_teensy_index.json
   arduino-cli core install teensy:avr@1.62.0 --additional-urls https://www.pjrc.com/teensy/package_teensy_index.json
   ```

Compiling needs no board packages or libraries installed. Each sketch has a `sketch.yaml` with the
exact versions, and `--profile` downloads them the first time.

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

If an update goes wrong, upload over USB and press the Teensy's program button.

## ESP32

```
arduino-cli compile --profile esp32 --upload -p <port> firmware/esp32/SpaceDisplay_ESP32
```

- `<port>` is the USB COM port, or the board's IP address with `--protocol network` for Wi-Fi.
- If USB upload fails with "Wrong boot mode detected", hold BOOT while it connects.
- Always use the profile, for Wi-Fi updates too. It selects the 16 MB flash layout, which
  the Teensy update feature needs.
- A full build took 13–23 minutes on the laptop. Keep it awake.

First start: join the `SpaceDisplay-Setup` hotspot and pick your Wi-Fi network. Then
`http://spacedisplay.local/api/status` should answer.

## Automatic compile check

GitHub compiles both sketches on every pull request and every push to `main`
(`.github/workflows/compile.yml`), with the versions in each `sketch.yaml`. The ESP32 build uses the
placeholder password from `secrets.example.h`, so don't flash a build made there. The arduino-cli
version is set in the workflow file. The check can't tell whether the buttons, displays or Wi-Fi
work; test those on the board.

## Software tests

The tests in `tests/` run both sketches, unchanged, as PC programs with a simulated clock and check
the counts, limits, resets, saving and the messages between the boards. GitHub runs them on every
pull request and every push to `main` (`.github/workflows/test.yml`). To run them on Ubuntu, or in
WSL on Windows:

```
sudo apt install make curl g++-multilib
make -C tests
```

- They cover the software only: not the display wiring, dimming, Wi-Fi or firmware updates.
- A test marked `expectedFailure` is a known fault. It shows as "expected failures" and turns into
  an error once the fault is fixed; remove the marker then.
- `tests/host/` has the stand-ins for the Arduino functions. If a sketch starts using a new one, add
  it there.

## Control page

Open `web/index.html` in a browser and enter the ESP32's address.

## Serial monitor

```
arduino-cli monitor -p <port> -c baudrate=115200
```
