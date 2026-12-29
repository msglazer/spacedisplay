# Teensy pins, buttons and displays

The PCB design files are not in this repo yet; add them to this folder.

Buttons (active low, external pull-ups + INPUT_PULLUP, 20 ms debounce):

| Button | Teensy pin | MicroMod pad | Group / action |
|---|---|---|---|
| Button_1 | 45 | 73 | Group 1, **subtract** |
| Button_2 | 32 | 65 | Group 1, **add** |
| Button_3 | 43 | 46 | Group 2, subtract |
| Button_4 | 41 | 42 | Group 2, add |
| Button_5 | 26 | 67 | Group 3, subtract |
| Button_6 | 44 | 48 | Group 3, add |
| Button_7 | 42 | 44 | Group 4, subtract |
| Button_8 | 40 | 40 | Group 4, add |

- Odd buttons subtract, even buttons add. Variables `display_count_1..4`, clamped 0–9999.
- Hold both buttons of a group 5 s → that group resets to 0 (saved immediately). The second
  button pressed while its partner is held does not count. Both must be released to re-arm.
- Counts persist in EEPROM (magic `SPD1`), saved 1 s after the last change.
- All count changes go through `setCount()` (clamp, display, save, notify ESP32).

LEDs, each switched by a FET:

| LED | Teensy pin | MicroMod pad | Since |
|---|---|---|---|
| Overhead | 27 | 8 | 0.5.0, pin set in 0.6.0 |
| Comm pass | 4 | 10 | 0.6.0 |

- `LED_HIGH_IS_ON` = a high level turns them on (assumed). Set it to `false` in the sketch if they are lit
  when they should be off.
- The pins float from reset until setup(), so each FET's gate needs a resistor that keeps the LED off
  (not confirmed fitted).

Status LEDs, one on each processor board: a 0.1 s blink every second while the program runs.

| Board | Pin | MicroMod pad | Since |
|---|---|---|---|
| Teensy | 13 (`LED_BUILTIN`) | 57 | 0.6.0 |
| ESP32 | GPIO2 (`LED_BUILTIN`) | none | 0.7.0 |

- Teensy pin 13 is also SCK on pad 57, so leave that pad unconnected on the PCB (not checked: no PCB files here).
- They pause while a board starts (Teensy 2.5 s, ESP32 up to about 20 s while it joins Wi-Fi) and while the ESP32
  receives an update.

Displays: 16 × TPIC6B595 daisy-chained, bit-banged (no hardware SPI).
- SER_IN = pin 6, SRCK = pin 9, RCK = pin 33. SRCLR assumed tied high.
- Brightness (0.4.0): all G pins (active low) tied together, driven by pin 12 (QuadTimer1_1)
  through a 5 V buffer (hardware change 2026-12-19). 25 kHz hardware PWM (0.4.1; 1 kHz whined audibly), percent = on-time, 0 and
  100 are steady levels. `DIM_HIGH_IS_OFF` = buffer doesn't invert (assumed). Pin 12 floats from
  reset until setup(): needs a ~10k pull-up to 3.3 V on the buffer input (not confirmed fitted).
  Saved in its own EEPROM record (address 32, magic `SPB1`) 1 s after a change, or at once when turned off; 0 is not saved.
- IC 1 is first in the chain (nearest the Teensy). ICs 1–4 = group 1 (IC1 thousands …
  IC4 ones), ICs 5–8 = group 2, etc. Shift IC16's byte first, IC1's last, MSB first.
- DRAIN0..6 = segments A..G, DRAIN7 = DP (unused). 1 = segment on (common anode, sinking).
- Leading zeros shown. Static drive, update only on change, single latch per update.
- Startup: blank, then every digit counts 0→9 together (250 ms/step), then stored counts.
