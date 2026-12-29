/*
  SpaceDisplayCode.ino
  Teensy MicroMod - 8 buttons in 4 up/down pairs driving 4 banks of
  4-digit 7-segment displays through 16 daisy-chained TPIC6B595s.

  Buttons
    Group 1: Button_1 (-) / Button_2 (+)  -> display_count_1 -> IC 1-4
    Group 2: Button_3 (-) / Button_4 (+)  -> display_count_2 -> IC 5-8
    Group 3: Button_5 (-) / Button_6 (+)  -> display_count_3 -> IC 9-12
    Group 4: Button_7 (-) / Button_8 (+)  -> display_count_4 -> IC 13-16
    Counts are clamped to 0..9999.
    Buttons are active low (external pull-ups, internal pull-ups also enabled).

  Display chain
    Teensy SER_IN -> IC 1 -> IC 2 -> ... -> IC 16
    Within each group: 1st IC = thousands, 2nd = hundreds, 3rd = tens, 4th = ones.
    One IC per digit (static drive, no multiplexing). Leading zeros shown.
    DRAIN0..6 = segments A..G, DRAIN7 = DP (unused). 1 = segment ON.
    Assumes SRCLR is tied HIGH in hardware.

  Brightness
    All G (output enable, active low) pins are tied together and driven from
    PIN_DIM through a 5 V buffer. Hardware PWM at DIM_PWM_HZ; brightness is the
    percentage of time the outputs are ON (0..100). 0 and 100 are steady levels.
    The pin floats from reset until setup() runs, so the buffer input needs a
    pull-up (about 10k to 3.3 V) to keep the display blank until then.
    Saved in EEPROM SAVE_DELAY_MS after the last change, or at once when the
    display is turned off. 0 (off) itself is not saved: power-up restores the
    last non-zero brightness. Default 100.

  Overhead and comm pass LEDs
    PIN_OVERHEAD_LED and PIN_COMM_LED each drive the FET of one LED. The
    Satellite Tracker app decides when they are on and says so through the
    ESP32, at least every 10 s. After LED_TIMEOUT_MS (30 s) without a message
    for an LED it goes off, so it can't stay on when the PC, the Wi-Fi or the
    ESP32 stops.

  Status LED
    The LED on the Teensy board (LED_BUILTIN, pin 13) gives a short
    blink every second while loop() runs. It pauses during the startup count
    and stops if the program hangs.

  Startup
    All digits count 0000 -> 1111 -> ... -> 9999, then show the stored counts.

  Saved counts
    Counts are kept in EEPROM (flash-emulated on the Teensy) and restored at
    power-up. To limit flash wear, a change is saved once the buttons have
    been idle for SAVE_DELAY_MS. A change made less than that before power
    is cut is lost.

  Group reset
    Hold both buttons of a group for RESET_HOLD_MS (5 s) to set that group
    to 0000. Pressing the second button while its partner is held does not
    count, so the reset doesn't nudge the count first. Both buttons must be
    released before that group can be reset again.

  ESP32 link (Serial1, 115200 8N1)
    Teensy pin 1 (MicroMod pad 17, TX1) -> ESP32 RX1
    Teensy pin 0 (MicroMod pad 19, RX1) <- ESP32 TX1
    Text lines ending in '\n'. Groups are numbered 1..4.

    ESP32 -> Teensy           Teensy -> ESP32
      PING                      PONG
      GET                       COUNTS c1 c2 c3 c4
      SET <group> <value>       COUNTS c1 c2 c3 c4
      INC <group>               COUNTS c1 c2 c3 c4
      DEC <group>               COUNTS c1 c2 c3 c4
      RESET <group>             COUNTS c1 c2 c3 c4
      VERSION                   VERSION <version> <image bytes> <image crc32>
      UPTIME                    UPTIME <seconds since boot>
      BRIGHT                    BRIGHT <percent>
      BRIGHT <0-100>            BRIGHT <percent>
      LED <0|1>                 LED <0|1>              (overhead)
      COMMLED <0|1>             COMMLED <0|1>          (comm pass)
      FW ...                    see "Firmware update" below
      (anything invalid)        ERR <reason>

    The Teensy also sends "READY" after boot and an unsolicited
    "COUNTS ..." line whenever a count changes for any reason, so the
    ESP32 always has the current values, an unsolicited "UPTIME ..." once a
    minute, and "LED 0" or "COMMLED 0" when that LED times out. The Teensy
    owns the counts and works normally with the ESP32 absent.

  Firmware update (through the ESP32)
    The ESP32 turns a .hex file into a flash image (offset 0 = 0x60000000)
    and sends it in lock-step; numbers are hex, CRCs are CRC-32 (IEEE):
      FW BEGIN <size> <crc>          -> FW READY   (erases the buffer, may take seconds)
      FW DATA <offset> <data> <crc>  -> FW OK <offset>
           offset a multiple of 256, at most 256 bytes; resending a block is harmless
      FW COMMIT                      -> FW INSTALLING, then the Teensy restarts
      FW ABORT                       -> FW ABORTED
    Errors are "ERR fw ...". The ESP32 must send nothing else while a block
    is being written: flash writes briefly disable interrupts, and UART bytes
    arriving then can be lost.

    The image is collected in spare flash (FW_BUF, 8 MB up, below the EEPROM
    area) while this program keeps running. COMMIT checks the CRC, the flash
    header and FW_MARKER (so only SpaceDisplay firmware, which keeps this
    updater, is accepted), shows dashes, then copies the image over this
    program from RAM-resident code and restarts. A power cut during that copy
    (about a second) leaves no working program: recover over USB with the
    program button. Counts in EEPROM are not touched.
*/

#include <EEPROM.h>

// ---------------- Version ----------------

const char FW_VERSION[] = "0.6.0";

// COMMIT refuses images without this exact string.
__attribute__((used)) const char FW_MARKER[] = "SPACEDISPLAY-TEENSYMM-FW1";

// ---------------- Configuration: buttons ----------------

const uint8_t Button_1 = 45; //micromod pin 73
const uint8_t Button_2 = 32; //micromod pin 65
const uint8_t Button_3 = 43; //micromod pin 46
const uint8_t Button_4 = 41; //micromod pin 42
const uint8_t Button_5 = 26; //micromod pin 67
const uint8_t Button_6 = 44; //micromod pin 48
const uint8_t Button_7 = 42; //micromod pin 44
const uint8_t Button_8 = 40; //micromod pin 40

const bool          BUTTON_ACTIVE_LOW = true;  // true = pressed reads LOW
const unsigned long DEBOUNCE_MS       = 20;

const int COUNT_MIN = 0;
const int COUNT_MAX = 9999;

const unsigned long RESET_HOLD_MS = 5000;  // hold both buttons of a group this long to reset it

// ---------------- Configuration: saved counts ----------------

const unsigned long SAVE_DELAY_MS = 1000;   // save this long after the last change
const int           EEPROM_ADDR   = 0;
const uint32_t      EEPROM_MAGIC  = 0x53504431;  // "SPD1"; change if the layout changes

// Brightness has its own record, clear of SavedCounts, so older saved counts stay valid.
const int           EEPROM_BRIGHT_ADDR  = 32;
const uint32_t      EEPROM_BRIGHT_MAGIC = 0x53504231;  // "SPB1"

// ---------------- Configuration: ESP32 link ----------------

#define ESP_SERIAL Serial1                 // pins 0 (RX1) / 1 (TX1)
const uint32_t ESP_BAUD     = 115200;
const uint16_t ESP_LINE_MAX = 600;   // fits "FW DATA" with 256 bytes as hex

// ---------------- Configuration: firmware update ----------------

const uint32_t FW_FLASH_BASE  = 0x60000000;            // program flash
const uint32_t FW_BUF         = 0x60800000;            // update buffer: 8 MB up
const uint32_t FW_BUF_END     = 0x60FC0000;            // EEPROM emulation starts here (MicroMod)
const uint32_t FW_MAX_SIZE    = FW_BUF_END - FW_BUF;   // 7.75 MB
const uint32_t FW_BLOCK       = 256;                   // max bytes per FW DATA (one flash page)
const unsigned long FW_IDLE_MS = 60000;                // forget an update after this much silence

// ---------------- Configuration: displays ----------------

const uint8_t PIN_SER_IN = 6;   // TPIC6B595 SER IN (data)
const uint8_t PIN_SRCK   = 9;   // TPIC6B595 SRCK  (shift clock)
const uint8_t PIN_RCK    = 33;  // TPIC6B595 RCK   (latch)
const uint8_t PIN_DIM    = 12;  // TPIC6B595 G, all ICs, through a 5 V buffer (PWM)

const bool    DIM_HIGH_IS_OFF = true;   // false if the buffer inverts
const float   DIM_PWM_HZ      = 25000;  // above hearing: 1 kHz made the hardware whine
const uint8_t DIM_PWM_BITS    = 12;
const int     BRIGHT_MAX      = 100;    // percent

const uint8_t NUM_ICS        = 16;
const uint8_t DIGITS_PER_GRP = 4;

const unsigned long STARTUP_STEP_MS = 250;  // time each digit 0..9 is shown at boot

// ---------------- Configuration: overhead and comm pass LEDs ----------------

const uint8_t PIN_OVERHEAD_LED = 27; //micromod pin 8
const uint8_t PIN_COMM_LED     = 4;  //micromod pin 10

const bool          LED_HIGH_IS_ON = true;    // false if the FETs need a low level (assumed)
const unsigned long LED_TIMEOUT_MS = 30000;   // off after this long without a message

// ---------------- Configuration: status LED ----------------

const unsigned long HEARTBEAT_MS    = 1000;   // LED_BUILTIN blinks this often
const unsigned long HEARTBEAT_ON_MS = 100;    // and stays on this long

// Half-period for the bit-banged clock. The TPIC6B595 is slow compared to
// the Teensy; 200 ns per half cycle (~2.5 MHz) leaves plenty of margin.
const uint32_t SHIFT_HALF_PERIOD_NS = 200;

// Segment patterns: bit0 = A ... bit6 = G, bit7 = DP
const uint8_t DIGIT_SEGMENTS[10] = {
  0x3F, // 0  A B C D E F
  0x06, // 1    B C
  0x5B, // 2  A B   D E   G
  0x4F, // 3  A B C D     G
  0x66, // 4    B C     F G
  0x6D, // 5  A   C D   F G
  0x7D, // 6  A   C D E F G
  0x07, // 7  A B C
  0x7F, // 8  A B C D E F G
  0x6F  // 9  A B C D   F G
};
const uint8_t SEGMENTS_BLANK = 0x00;

// ---------------- State ----------------

int display_count_1 = 0;
int display_count_2 = 0;
int display_count_3 = 0;
int display_count_4 = 0;

const uint8_t NUM_BUTTONS = 8;
const uint8_t NUM_GROUPS  = 4;

const uint8_t buttonPins[NUM_BUTTONS] = {
  Button_1, Button_2, Button_3, Button_4,
  Button_5, Button_6, Button_7, Button_8
};

int* const displayCounts[NUM_GROUPS] = {
  &display_count_1, &display_count_2, &display_count_3, &display_count_4
};

// Debounce state per button
bool          lastReading[NUM_BUTTONS];
bool          stableState[NUM_BUTTONS];   // true = pressed
unsigned long lastChangeMs[NUM_BUTTONS];

// What each IC should show. Index 0 = IC 1 (closest to the Teensy).
uint8_t frame[NUM_ICS];

// Group reset state
bool          resetArmed[NUM_GROUPS];      // both buttons released since the last reset / boot
unsigned long bothHeldSinceMs[NUM_GROUPS];
bool          bothHeld[NUM_GROUPS];

// Saved-count state
struct SavedCounts {
  uint32_t magic;
  int16_t  counts[4];
};
bool          saveDirty       = false;
unsigned long lastCountChange = 0;

// Brightness state
struct SavedBrightness {
  uint32_t magic;
  uint32_t percent;
};
int           brightness       = BRIGHT_MAX;   // percent
bool          brightDirty      = false;
unsigned long lastBrightChange = 0;

// LEDs, each with the command that sets it
struct StatusLed {
  const char*   command;
  const char*   name;
  uint8_t       pin;
  bool          on;
  unsigned long lastMs;                        // last message
};
StatusLed leds[] = {
  { "LED",     "Overhead LED",  PIN_OVERHEAD_LED, false, 0 },
  { "COMMLED", "Comm pass LED", PIN_COMM_LED,     false, 0 },
};

// ESP32 link receive buffer
char     espLine[ESP_LINE_MAX];
uint16_t espLineLen      = 0;
bool     espLineOverflow = false;
uint8_t  espRxExtra[1024];          // extra Serial1 receive buffer for long FW lines

// Firmware update session
bool          fwActive = false;
uint32_t      fwSize   = 0;
uint32_t      fwCrc    = 0;
unsigned long fwLastMs = 0;

// Teensy core flash routines (cores/teensy4/eeprom.c; they run from RAM)
extern "C" {
  void eepromemu_flash_write(void *addr, const void *data, uint32_t len);
  void eepromemu_flash_erase_64K_block(void *addr);
}
extern unsigned long _flashimagelen;   // linker symbol: its address is the image size

// Forward declarations
void printCounts();
void saveCounts();
void sendCountsToEsp();
bool setCount(uint8_t group, int value, bool saveNow);

// ---------------- Display driver ----------------

void shiftByte(uint8_t value) {
  // MSB first: after 8 clocks, bit7 sits on DRAIN7 and bit0 on DRAIN0.
  for (int8_t bit = 7; bit >= 0; bit--) {
    digitalWriteFast(PIN_SER_IN, (value >> bit) & 0x01);
    delayNanoseconds(SHIFT_HALF_PERIOD_NS);
    digitalWriteFast(PIN_SRCK, HIGH);   // data clocked in on rising edge
    delayNanoseconds(SHIFT_HALF_PERIOD_NS);
    digitalWriteFast(PIN_SRCK, LOW);
  }
}

// Push the whole frame out and latch it so every digit changes at once.
void writeFrame() {
  // The first byte shifted ends up in the farthest IC, so send IC 16 first
  // and IC 1 last.
  for (int8_t ic = NUM_ICS - 1; ic >= 0; ic--) {
    shiftByte(frame[ic]);
  }
  delayNanoseconds(SHIFT_HALF_PERIOD_NS);
  digitalWriteFast(PIN_RCK, HIGH);      // storage register latches on rising edge
  delayNanoseconds(SHIFT_HALF_PERIOD_NS);
  digitalWriteFast(PIN_RCK, LOW);
}

// Put a 0..9999 value into one group's four digits (leading zeros shown).
void setGroupValue(uint8_t group, int value) {
  value = constrain(value, COUNT_MIN, COUNT_MAX);
  uint8_t base = group * DIGITS_PER_GRP;       // first IC of this group
  frame[base + 0] = DIGIT_SEGMENTS[(value / 1000) % 10];  // thousands
  frame[base + 1] = DIGIT_SEGMENTS[(value / 100)  % 10];  // hundreds
  frame[base + 2] = DIGIT_SEGMENTS[(value / 10)   % 10];  // tens
  frame[base + 3] = DIGIT_SEGMENTS[ value         % 10];  // ones
}

void showAllCounts() {
  for (uint8_t g = 0; g < NUM_GROUPS; g++) {
    setGroupValue(g, *displayCounts[g]);
  }
  writeFrame();
}

void fillFrame(uint8_t segments) {
  for (uint8_t i = 0; i < NUM_ICS; i++) frame[i] = segments;
}

// Holds G at a steady level: every output on or off.
void dimSteady(bool on) {
  digitalWriteFast(PIN_DIM, on != DIM_HIGH_IS_OFF);   // set the level before enabling the pin
  pinMode(PIN_DIM, OUTPUT);                           // also takes the pin back from the PWM timer
}

void applyBrightness() {
  if (brightness <= 0)          { dimSteady(false); return; }
  if (brightness >= BRIGHT_MAX) { dimSteady(true);  return; }
  int highPercent = DIM_HIGH_IS_OFF ? BRIGHT_MAX - brightness : brightness;
  analogWriteResolution(DIM_PWM_BITS);
  analogWriteFrequency(PIN_DIM, DIM_PWM_HZ);
  analogWrite(PIN_DIM, (highPercent << DIM_PWM_BITS) / BRIGHT_MAX);
}

void loadBrightness() {
  SavedBrightness s;
  EEPROM.get(EEPROM_BRIGHT_ADDR, s);
  bool valid = s.magic == EEPROM_BRIGHT_MAGIC && s.percent >= 1 && s.percent <= (uint32_t)BRIGHT_MAX;
  brightness = valid ? (int)s.percent : BRIGHT_MAX;
  applyBrightness();
  Serial.printf("Brightness %d%%\n", brightness);
}

void saveBrightness() {
  brightDirty = false;
  if (brightness == 0) return;   // "off" is not kept over a power cycle
  SavedBrightness s = { EEPROM_BRIGHT_MAGIC, (uint32_t)brightness };
  EEPROM.put(EEPROM_BRIGHT_ADDR, s);
  Serial.println("Brightness saved");
}

void setBrightness(int percent) {
  if (percent == brightness) return;
  if (percent == 0 && brightDirty) saveBrightness();   // "off" isn't saved, so keep this one now
  brightness = percent;
  applyBrightness();
  brightDirty      = true;
  lastBrightChange = millis();
}

void displayInit() {
  dimSteady(false);              // outputs off until the registers are cleared

  pinMode(PIN_SER_IN, OUTPUT);
  pinMode(PIN_SRCK,   OUTPUT);
  pinMode(PIN_RCK,    OUTPUT);
  digitalWriteFast(PIN_SER_IN, LOW);
  digitalWriteFast(PIN_SRCK,   LOW);
  digitalWriteFast(PIN_RCK,    LOW);

  // Registers power up in a random state; blank them right away.
  fillFrame(SEGMENTS_BLANK);
  writeFrame();
}

// Every digit steps 0 -> 9 together, then the real counts are shown.
void startupCount() {
  for (uint8_t d = 0; d <= 9; d++) {
    fillFrame(DIGIT_SEGMENTS[d]);
    writeFrame();
    delay(STARTUP_STEP_MS);
  }
  showAllCounts();
}

// ---------------- Saved counts ----------------

void loadCounts() {
  SavedCounts s;
  EEPROM.get(EEPROM_ADDR, s);

  bool valid = (s.magic == EEPROM_MAGIC);
  for (uint8_t g = 0; g < NUM_GROUPS && valid; g++) {
    if (s.counts[g] < COUNT_MIN || s.counts[g] > COUNT_MAX) valid = false;
  }

  if (valid) {
    for (uint8_t g = 0; g < NUM_GROUPS; g++) *displayCounts[g] = s.counts[g];
    Serial.println("Loaded saved counts");
  } else {
    // First boot, or the data is blank / from an older layout.
    for (uint8_t g = 0; g < NUM_GROUPS; g++) *displayCounts[g] = 0;
    Serial.println("No valid saved counts, starting at 0");
    saveCounts();
  }
  printCounts();
}

void saveCounts() {
  SavedCounts s;
  s.magic = EEPROM_MAGIC;
  for (uint8_t g = 0; g < NUM_GROUPS; g++) s.counts[g] = *displayCounts[g];
  EEPROM.put(EEPROM_ADDR, s);   // only bytes that differ are actually written
  saveDirty = false;
  Serial.println("Counts saved");
}

void markCountsChanged() {
  saveDirty       = true;
  lastCountChange = millis();
}

// ---------------- Button helpers ----------------

bool readPressed(uint8_t pin) {
  bool level = digitalRead(pin);
  return BUTTON_ACTIVE_LOW ? (level == LOW) : (level == HIGH);
}

void checkPinMap() {
  const uint8_t otherPins[8] = { PIN_SER_IN, PIN_SRCK, PIN_RCK, PIN_DIM, 0, 1,      // 0/1 = ESP32 link
                                 PIN_OVERHEAD_LED, PIN_COMM_LED };
  for (uint8_t i = 0; i < NUM_BUTTONS; i++) {
#ifdef CORE_NUM_DIGITAL
    if (buttonPins[i] >= CORE_NUM_DIGITAL) {
      Serial.printf("WARNING: Button_%u pin %u is not a valid Teensy pin (max %u)\n",
                    i + 1, buttonPins[i], CORE_NUM_DIGITAL - 1);
    }
#endif
    for (uint8_t j = i + 1; j < NUM_BUTTONS; j++) {
      if (buttonPins[i] == buttonPins[j]) {
        Serial.printf("WARNING: Button_%u and Button_%u share pin %u\n",
                      i + 1, j + 1, buttonPins[i]);
      }
    }
    for (uint8_t k = 0; k < 8; k++) {
      if (buttonPins[i] == otherPins[k]) {
        Serial.printf("WARNING: Button_%u shares pin %u with the display bus, an LED or the ESP32 link\n",
                      i + 1, buttonPins[i]);
      }
    }
  }
}

void printCounts() {
  Serial.printf("  | counts: [%d, %d, %d, %d]\n",
                display_count_1, display_count_2,
                display_count_3, display_count_4);
}

void onButtonPressed(uint8_t index) {
  uint8_t group     = index / 2;          // 0..3
  bool    increment = (index % 2) == 1;   // even-numbered button (2,4,6,8) = +, odd = -
  uint8_t partner   = index ^ 1;          // other button in the same group
  int&    count     = *displayCounts[group];
  int     before    = count;

  // Second button of a pair pressed while the first is held: this is the
  // start of a reset hold, not a count.
  if (stableState[partner]) {
    Serial.printf("Button_%u pressed with Button_%u held -> hold %lu s to reset display_count_%u\n",
                  index + 1, partner + 1, RESET_HOLD_MS / 1000, group + 1);
    return;
  }

  bool changed = setCount(group, before + (increment ? 1 : -1), false);

  Serial.printf("Button_%u pressed -> display_count_%u = %d",
                index + 1, group + 1, count);
  if (!changed) Serial.print(" (at limit)");
  printCounts();
}

// Single place where a count changes. Clamps, updates the display, schedules
// (or does) an EEPROM save, and tells the ESP32. Returns true if it changed.
bool setCount(uint8_t group, int value, bool saveNow) {
  value = constrain(value, COUNT_MIN, COUNT_MAX);
  int& count = *displayCounts[group];
  if (value == count) return false;

  count = value;
  setGroupValue(group, count);
  writeFrame();
  if (saveNow) saveCounts(); else markCountsChanged();
  sendCountsToEsp();
  return true;
}

// Watch for both buttons of a group being held, and reset after RESET_HOLD_MS.
void checkGroupResets(unsigned long now) {
  for (uint8_t g = 0; g < NUM_GROUPS; g++) {
    bool aHeld = stableState[g * 2];
    bool bHeld = stableState[g * 2 + 1];
    bool both  = aHeld && bHeld;

    if (!aHeld && !bHeld) {
      resetArmed[g] = true;              // fully released: allow another reset
    }

    if (both && !bothHeld[g]) {
      bothHeldSinceMs[g] = now;          // hold just started
    }
    bothHeld[g] = both;

    if (both && resetArmed[g] && (now - bothHeldSinceMs[g]) >= RESET_HOLD_MS) {
      resetArmed[g] = false;             // one reset per hold
      setCount(g, 0, true);              // save a reset immediately
      Serial.printf("Group %u reset -> display_count_%u = 0", g + 1, g + 1);
      printCounts();
    }
  }
}

// ---------------- ESP32 link ----------------

void sendCountsToEsp() {
  ESP_SERIAL.printf("COUNTS %d %d %d %d\n",
                    display_count_1, display_count_2,
                    display_count_3, display_count_4);
}

// Parse "<group>" (1..4) into a 0-based index. Returns false if invalid.
bool parseGroup(const char* text, uint8_t& groupOut) {
  if (text == nullptr) return false;
  char* end;
  long g = strtol(text, &end, 10);
  if (end == text || *end != '\0' || g < 1 || g > NUM_GROUPS) return false;
  groupOut = (uint8_t)(g - 1);
  return true;
}

// ---------------- Firmware update ----------------

uint32_t crc32Update(uint32_t crc, const uint8_t* p, uint32_t n) {
  crc = ~crc;
  while (n--) {
    crc ^= *p++;
    for (uint8_t k = 0; k < 8; k++) crc = (crc >> 1) ^ (0xEDB88320UL & (0UL - (crc & 1)));
  }
  return ~crc;
}

uint32_t imageSize() { return (uint32_t)&_flashimagelen; }

void sendVersion() {
  uint32_t size = imageSize();
  ESP_SERIAL.printf("VERSION %s %lx %08lx\n", FW_VERSION, (unsigned long)size,
                    (unsigned long)crc32Update(0, (const uint8_t*)FW_FLASH_BASE, size));
}

bool parseHex32(const char* text, uint32_t& out) {
  if (text == nullptr || *text == '\0') return false;
  char* end;
  out = strtoul(text, &end, 16);
  return *end == '\0';
}

int hexNibble(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

bool containsBytes(const uint8_t* hay, uint32_t hayLen, const uint8_t* needle, uint32_t len) {
  for (uint32_t i = 0; i + len <= hayLen; i++) {
    if (hay[i] == needle[0] && memcmp(hay + i, needle, len) == 0) return true;
  }
  return false;
}

void fwReplyErr(const char* reason) {
  ESP_SERIAL.printf("ERR fw %s\n", reason);
  Serial.printf("Firmware update: %s\n", reason);
}

// Erase the old program and copy the new one over it, then restart.
// Runs from RAM (FASTRUN) and calls only RAM-resident code, because program
// flash is being erased underneath it. Interrupts stay off: the core's flash
// routines re-enable them, so every interrupt source is disabled in the NVIC.
FASTRUN __attribute__((noinline)) void fwInstall(uint32_t size, uint32_t eraseSize) {
  static uint8_t page[FW_BLOCK];
  __disable_irq();
  SYST_CSR &= ~SYST_CSR_TICKINT;
  for (uint8_t i = 0; i < 8; i++) {
    ((volatile uint32_t*)0xE000E180)[i] = 0xFFFFFFFF;   // NVIC_ICER: disable
    ((volatile uint32_t*)0xE000E280)[i] = 0xFFFFFFFF;   // NVIC_ICPR: clear pending
  }

  for (uint32_t off = 0; off < eraseSize; off += 65536) {
    eepromemu_flash_erase_64K_block((void*)(FW_FLASH_BASE + off));
  }
  for (uint32_t off = 0; off < size; off += FW_BLOCK) {
    uint32_t n = (size - off < FW_BLOCK) ? size - off : FW_BLOCK;
    const volatile uint8_t* src = (const volatile uint8_t*)(FW_BUF + off);
    bool blank = true;
    for (uint32_t i = 0; i < n; i++) {
      page[i] = src[i];                // copy to RAM: never write flash from flash
      if (page[i] != 0xFF) blank = false;
    }
    if (!blank) eepromemu_flash_write((void*)(FW_FLASH_BASE + off), page, n);
  }

  (*(volatile uint32_t*)0xE000ED0C) = 0x05FA0004;   // SCB_AIRCR: system reset
  while (true) { }
}

void fwBegin(const char* sizeText, const char* crcText) {
  uint32_t size, crc;
  if (!parseHex32(sizeText, size) || !parseHex32(crcText, crc)) { fwReplyErr("bad BEGIN"); return; }
  if (size < 0x2000 || size > FW_MAX_SIZE) { fwReplyErr("bad size"); return; }
  if (imageSize() > FW_BUF - FW_FLASH_BASE) { fwReplyErr("running image overlaps buffer"); return; }

  Serial.printf("Firmware update: receiving %lu bytes\n", (unsigned long)size);
  for (uint32_t off = 0; off < size; off += 65536) {
    eepromemu_flash_erase_64K_block((void*)(FW_BUF + off));
  }
  fwActive = true;
  fwSize   = size;
  fwCrc    = crc;
  fwLastMs = millis();
  ESP_SERIAL.print("FW READY\n");
}

void fwData(const char* offText, const char* dataText, const char* crcText) {
  static uint8_t block[FW_BLOCK];
  uint32_t off, crc;
  if (!fwActive) { fwReplyErr("no update in progress"); return; }
  if (!parseHex32(offText, off) || !parseHex32(crcText, crc) || dataText == nullptr) {
    fwReplyErr("bad DATA"); return;
  }

  uint32_t hexLen = strlen(dataText);
  uint32_t n = hexLen / 2;
  if (hexLen % 2 || n == 0 || n > FW_BLOCK || off % FW_BLOCK || off >= fwSize || n > fwSize - off) {
    fwReplyErr("bad block"); return;
  }
  for (uint32_t i = 0; i < n; i++) {
    int hi = hexNibble(dataText[2 * i]), lo = hexNibble(dataText[2 * i + 1]);
    if (hi < 0 || lo < 0) { fwReplyErr("bad hex"); return; }
    block[i] = (uint8_t)(hi << 4 | lo);
  }
  if (crc32Update(0, block, n) != crc) { fwReplyErr("crc"); return; }

  const uint8_t* dest = (const uint8_t*)(FW_BUF + off);
  if (memcmp(dest, block, n) != 0) {          // equal = a resend of a block already written
    for (uint32_t i = 0; i < n; i++) {
      if (dest[i] != 0xFF) { fwReplyErr("flash not blank"); return; }
    }
    eepromemu_flash_write((void*)dest, block, n);
    if (memcmp(dest, block, n) != 0) { fwReplyErr("verify"); return; }
  }
  fwLastMs = millis();
  ESP_SERIAL.printf("FW OK %lx\n", (unsigned long)off);
}

void fwCommit() {
  if (!fwActive) { fwReplyErr("no update in progress"); return; }
  const uint8_t* img = (const uint8_t*)FW_BUF;

  if (crc32Update(0, img, fwSize) != fwCrc)            { fwReplyErr("image crc"); return; }
  if (*(const uint32_t*)img != 0x42464346)             { fwReplyErr("no flash header"); return; }  // "FCFB"
  if (img[0x1000] != 0xD1)                             { fwReplyErr("no boot header"); return; }   // IVT tag
  if (!containsBytes(img, fwSize, (const uint8_t*)FW_MARKER, sizeof(FW_MARKER) - 1)) {
    fwReplyErr("not SpaceDisplay firmware"); return;
  }

  uint32_t size      = fwSize;
  uint32_t oldSize   = imageSize();
  uint32_t eraseSize = (size > oldSize ? size : oldSize) + 0xFFFF;
  eraseSize &= ~0xFFFFUL;

  if (saveDirty) saveCounts();  // don't lose a change made in the last second
  if (brightDirty) saveBrightness();

  ESP_SERIAL.print("FW INSTALLING\n");
  ESP_SERIAL.flush();
  Serial.println("Firmware update: installing, then restarting");
  Serial.flush();
  fillFrame(0x40);              // dashes on every digit while installing
  writeFrame();
  delay(50);
  fwInstall(size, eraseSize);   // does not return
}

// Returns true if the line was a FW command (handled here).
bool handleFwCommand(char* line) {
  if (strncmp(line, "FW ", 3) != 0) return false;
  char* cmd = strtok(line + 3, " ");
  char* a1  = strtok(nullptr, " ");
  char* a2  = strtok(nullptr, " ");
  char* a3  = strtok(nullptr, " ");

  if      (cmd && strcmp(cmd, "DATA")   == 0) fwData(a1, a2, a3);
  else if (cmd && strcmp(cmd, "BEGIN")  == 0) fwBegin(a1, a2);
  else if (cmd && strcmp(cmd, "COMMIT") == 0) fwCommit();
  else if (cmd && strcmp(cmd, "ABORT")  == 0) {
    if (fwActive) Serial.println("Firmware update: aborted");
    fwActive = false;
    ESP_SERIAL.print("FW ABORTED\n");
  }
  else fwReplyErr("unknown FW command");
  return true;
}

// Reads the clock itself: fwLastMs may have been set after the loop's own
// "now", and now - fwLastMs would then wrap to a huge value.
void checkFwTimeout() {
  if (fwActive && millis() - fwLastMs >= FW_IDLE_MS) {
    fwActive = false;
    Serial.println("Firmware update: no data for 60 s, abandoned");
  }
}

// ---------------- Overhead and comm pass LEDs ----------------

void setLed(StatusLed& led, bool on) {
  led.on = on;
  digitalWriteFast(led.pin, on == LED_HIGH_IS_ON ? HIGH : LOW);
}

void ledInit() {
  for (StatusLed& led : leds) {
    setLed(led, false);           // level first, so it doesn't flash
    pinMode(led.pin, OUTPUT);
  }
}

// Reads the clock itself, like checkFwTimeout().
void checkLedTimeout() {
  for (StatusLed& led : leds) {
    if (led.on && millis() - led.lastMs >= LED_TIMEOUT_MS) {
      setLed(led, false);
      ESP_SERIAL.printf("%s 0\n", led.command);
      Serial.printf("%s: no message for 30 s, turned off\n", led.name);
    }
  }
}

// ---------------- ESP32 commands ----------------

// Seconds since boot. Accumulated in 64 bits, because millis() wraps after
// 49.7 days; loop() calls this often enough never to miss a wrap.
uint32_t uptimeSeconds() {
  static uint64_t totalMs = 0;
  static uint32_t lastMs  = 0;
  uint32_t ms = millis();
  totalMs += ms - lastMs;
  lastMs   = ms;
  return (uint32_t)(totalMs / 1000);
}

void sendUptime() {
  ESP_SERIAL.printf("UPTIME %lu\n", (unsigned long)uptimeSeconds());
}

void reportUptime() {
  static uint32_t lastMinute = 0;
  uint32_t minute = uptimeSeconds() / 60;
  if (minute != lastMinute) {
    lastMinute = minute;
    sendUptime();
  }
}

void handleEspCommand(char* line) {
  if (handleFwCommand(line)) return;
  if (strcmp(line, "VERSION") == 0) { sendVersion(); return; }
  if (strcmp(line, "UPTIME")  == 0) { sendUptime();  return; }

  char* cmd  = strtok(line, " ");
  char* arg1 = strtok(nullptr, " ");
  char* arg2 = strtok(nullptr, " ");
  if (cmd == nullptr) return;   // blank line

  Serial.printf("ESP32 -> %s%s%s%s%s\n", cmd,
                arg1 ? " " : "", arg1 ? arg1 : "",
                arg2 ? " " : "", arg2 ? arg2 : "");

  if (strcmp(cmd, "PING") == 0) { ESP_SERIAL.print("PONG\n"); return; }
  if (strcmp(cmd, "GET")  == 0) { sendCountsToEsp();          return; }

  if (strcmp(cmd, "BRIGHT") == 0) {
    if (arg1 != nullptr) {
      char* end;
      long v = strtol(arg1, &end, 10);
      if (end == arg1 || *end != '\0' || v < 0 || v > BRIGHT_MAX) {
        ESP_SERIAL.printf("ERR brightness must be 0-%d\n", BRIGHT_MAX);
        return;
      }
      setBrightness((int)v);
    }
    ESP_SERIAL.printf("BRIGHT %d\n", brightness);
    return;
  }

  for (StatusLed& led : leds) {
    if (strcmp(cmd, led.command) != 0) continue;
    if (arg1 == nullptr || (strcmp(arg1, "0") != 0 && strcmp(arg1, "1") != 0)) {
      ESP_SERIAL.printf("ERR %s must be 0 or 1\n", led.command);
    } else {
      setLed(led, arg1[0] == '1');
      led.lastMs = millis();
      ESP_SERIAL.printf("%s %d\n", led.command, led.on ? 1 : 0);
    }
    return;
  }

  uint8_t group;
  bool isSet   = strcmp(cmd, "SET")   == 0;
  bool isInc   = strcmp(cmd, "INC")   == 0;
  bool isDec   = strcmp(cmd, "DEC")   == 0;
  bool isReset = strcmp(cmd, "RESET") == 0;

  if (!(isSet || isInc || isDec || isReset)) {
    ESP_SERIAL.print("ERR unknown command\n");
    return;
  }
  if (!parseGroup(arg1, group)) {
    ESP_SERIAL.print("ERR group must be 1-4\n");
    return;
  }

  int  current = *displayCounts[group];
  int  target  = current;
  bool saveNow = false;

  if (isSet) {
    char* end;
    long v = arg2 ? strtol(arg2, &end, 10) : -1;
    if (arg2 == nullptr || end == arg2 || *end != '\0' || v < COUNT_MIN || v > COUNT_MAX) {
      ESP_SERIAL.printf("ERR value must be %d-%d\n", COUNT_MIN, COUNT_MAX);
      return;
    }
    target = (int)v;
  } else if (isInc) {
    target = current + 1;
  } else if (isDec) {
    target = current - 1;
  } else {               // RESET
    target  = 0;
    saveNow = true;
  }

  // setCount sends COUNTS itself if the value changed; reply anyway if not,
  // so every command gets exactly one answer.
  if (!setCount(group, target, saveNow)) sendCountsToEsp();
  Serial.printf("  -> display_count_%u = %d", group + 1, *displayCounts[group]);
  printCounts();
}

// Collect bytes from the ESP32 into lines and handle each complete line.
void pollEspLink() {
  while (ESP_SERIAL.available()) {
    char c = (char)ESP_SERIAL.read();
    if (c == '\r') continue;
    if (c == '\n') {
      if (espLineOverflow) {
        ESP_SERIAL.print("ERR line too long\n");
      } else {
        espLine[espLineLen] = '\0';
        handleEspCommand(espLine);
      }
      espLineLen      = 0;
      espLineOverflow = false;
    } else if (espLineLen < ESP_LINE_MAX - 1) {
      espLine[espLineLen++] = c;
    } else {
      espLineOverflow = true;     // drop the rest of this line
    }
  }
}

// ---------------- Arduino ----------------

void setup() {
  displayInit();   // first, so the displays don't show garbage
  ledInit();
  pinMode(LED_BUILTIN, OUTPUT);

  Serial.begin(115200);

  ESP_SERIAL.begin(ESP_BAUD);
  ESP_SERIAL.addMemoryForRead(espRxExtra, sizeof(espRxExtra));

  for (uint8_t i = 0; i < NUM_BUTTONS; i++) {
    pinMode(buttonPins[i], BUTTON_ACTIVE_LOW ? INPUT_PULLUP : INPUT);
  }

  loadCounts();
  loadBrightness();
  startupCount();   // ends by showing the loaded counts

  unsigned long now = millis();
  for (uint8_t i = 0; i < NUM_BUTTONS; i++) {
    bool p = readPressed(buttonPins[i]);
    lastReading[i]  = p;
    stableState[i]  = p;   // don't count a button held at boot as a press
    lastChangeMs[i] = now;
  }
  for (uint8_t g = 0; g < NUM_GROUPS; g++) {
    // A pair held through boot must be released before it can reset a group.
    resetArmed[g]      = !(stableState[g * 2] || stableState[g * 2 + 1]);
    bothHeld[g]        = stableState[g * 2] && stableState[g * 2 + 1];
    bothHeldSinceMs[g] = now;
  }

  ESP_SERIAL.clear();          // drop anything that arrived during the startup count
  ESP_SERIAL.print("\nREADY\n");   // leading newline: ends any power-up noise on the line
  sendCountsToEsp();

  // Down here because a serial monitor needs a moment to connect after power-up.
  Serial.printf("SpaceDisplayCode %s\n", FW_VERSION);
  checkPinMap();
  printCounts();
  Serial.println("Ready.");
}

void loop() {
  unsigned long now = millis();
  digitalWriteFast(LED_BUILTIN, now % HEARTBEAT_MS < HEARTBEAT_ON_MS);

  for (uint8_t i = 0; i < NUM_BUTTONS; i++) {
    bool reading = readPressed(buttonPins[i]);

    if (reading != lastReading[i]) {
      lastReading[i]  = reading;
      lastChangeMs[i] = now;
    }

    if ((now - lastChangeMs[i]) >= DEBOUNCE_MS && reading != stableState[i]) {
      stableState[i] = reading;
      if (stableState[i]) {      // act on press, not release
        onButtonPressed(i);
      }
    }
  }

  checkGroupResets(now);
  pollEspLink();
  checkFwTimeout();
  checkLedTimeout();
  reportUptime();

  // Save once the buttons have been idle for a moment.
  // millis(), not now: lastCountChange may have been set later in this pass.
  if (saveDirty && (millis() - lastCountChange) >= SAVE_DELAY_MS) {
    saveCounts();
  }
  if (brightDirty && (millis() - lastBrightChange) >= SAVE_DELAY_MS) {
    saveBrightness();
  }
}
