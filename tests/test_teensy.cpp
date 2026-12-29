// Quick checks of the Teensy sketch's logic, run on a PC: make -C tests
#include <Arduino.h>
#include "../firmware/teensy/SpaceDisplayCode/SpaceDisplayCode.ino"

unsigned long _flashimagelen;
extern "C" void eepromemu_flash_write(void*, const void*, uint32_t) { abort(); }
extern "C" void eepromemu_flash_erase_64K_block(void*) { abort(); }

int failures = 0;

void check(const char* what, const std::string& got, const std::string& expected) {
  if (got == expected) return;
  printf("FAIL %s\n  expected: %s\n  got:      %s\n", what, expected.c_str(), got.c_str());
  failures++;
}

void run(int ms) { while (ms--) { loop(); clockMs++; } }

// Power on with whatever is in the EEPROM.
void restart() {
  for (int* count : displayCounts) *count = -1;
  memset(pinLow, 0, sizeof(pinLow));
  setup();
}

void factoryFresh() {
  memset(EEPROM.bytes, 0xFF, sizeof(EEPROM.bytes));
  saveDirty = brightDirty = false;
  restart();
}

// Send one command as the ESP32 would; returns everything sent back.
std::string ask(const std::string& command) {
  Serial1.out.clear();
  Serial1.in += command + "\n";
  run(1);
  return Serial1.out;
}

void press(uint8_t pin) {
  pinLow[pin] = true;  run(30);
  pinLow[pin] = false; run(30);
}

void testButtons() {
  factoryFresh();
  check("starts at zero", ask("GET"), "COUNTS 0 0 0 0\n");
  press(Button_2); press(Button_2); press(Button_1);
  press(Button_4); press(Button_6); press(Button_6); press(Button_8);
  check("each button changes its own group", ask("GET"), "COUNTS 1 1 2 1\n");
}

void testLimits() {
  factoryFresh();
  press(Button_1);
  check("stops at 0", ask("GET"), "COUNTS 0 0 0 0\n");
  ask("SET 1 9999");
  press(Button_2);
  check("stops at 9999", ask("GET"), "COUNTS 9999 0 0 0\n");
}

void testDigits() {
  factoryFresh();
  ask("SET 2 1234");
  const uint8_t expected[4] = { 0x06, 0x5B, 0x4F, 0x66 };   // 1 2 3 4
  check("digits of group 2", memcmp(frame + 4, expected, 4) ? "wrong" : "right", "right");
}

void testReset() {
  factoryFresh();
  ask("SET 1 50"); ask("SET 2 50");
  pinLow[Button_1] = pinLow[Button_2] = true;
  run(4900);
  check("no reset before 5 s", display_count_1 ? "kept" : "reset", "kept");
  run(200);
  check("reset after 5 s, one group only", ask("GET"), "COUNTS 0 50 0 0\n");
  ask("SET 1 7");
  run(6000);
  check("release before the next reset", ask("GET"), "COUNTS 7 50 0 0\n");
}

void testSaving() {
  factoryFresh();
  ask("SET 3 42"); ask("BRIGHT 30");
  run(1100);
  restart();
  check("counts survive a restart", ask("GET"), "COUNTS 0 0 42 0\n");
  check("brightness survives a restart", ask("BRIGHT"), "BRIGHT 30\n");
  ask("BRIGHT 60"); ask("BRIGHT 0");
  run(1100);
  restart();
  check("brightness survives a quick off", ask("BRIGHT"), "BRIGHT 60\n");
}

void testCommands() {
  factoryFresh();
  check("PING", ask("PING"), "PONG\n");
  check("SET", ask("SET 4 10"), "COUNTS 0 0 0 10\n");
  check("INC", ask("INC 4"), "COUNTS 0 0 0 11\n");
  check("DEC", ask("DEC 4"), "COUNTS 0 0 0 10\n");
  check("RESET", ask("RESET 4"), "COUNTS 0 0 0 0\n");
  check("answers even if nothing changes", ask("DEC 4"), "COUNTS 0 0 0 0\n");
  check("bad command", ask("HELLO"), "ERR unknown command\n");
  check("bad group", ask("INC 5"), "ERR group must be 1-4\n");
  check("bad value", ask("SET 1 10000"), "ERR value must be 0-9999\n");
  check("bad brightness", ask("BRIGHT 101"), "ERR brightness must be 0-100\n");
}

void testLed() {
  factoryFresh();
  check("LED on", ask("LED 1"), "LED 1\n");
  run(29000);
  ask("LED 1");                       // the app repeats it
  run(29000);
  check("LED stays on while the messages come", pinLevel[PIN_OVERHEAD_LED] ? "on" : "off", "on");
  Serial1.out.clear();
  run(1100);
  check("LED goes off after 30 s of silence", pinLevel[PIN_OVERHEAD_LED] ? "on" : "off", "off");
  check("and the ESP32 is told once", Serial1.out, "LED 0\n");
  ask("LED 1");
  check("LED off", ask("LED 0"), "LED 0\n");
  check("LED pin is off", pinLevel[PIN_OVERHEAD_LED] ? "on" : "off", "off");
  check("bad LED value", ask("LED 2"), "ERR LED must be 0 or 1\n");
  check("comm pass LED on", ask("COMMLED 1"), "COMMLED 1\n");
  check("it has its own pin", pinLevel[PIN_COMM_LED] && !pinLevel[PIN_OVERHEAD_LED] ? "yes" : "no", "yes");
  run(29000);
  ask("LED 1");                       // the other LED's messages don't count
  run(1100);
  check("each LED has its own 30 s", pinLevel[PIN_OVERHEAD_LED] && !pinLevel[PIN_COMM_LED] ? "yes" : "no", "yes");
}

void testHeartbeat() {
  factoryFresh();
  run(1);                               // may start in the middle of a blink
  int blinks = 0;
  for (int i = 0; i < 1000; i++) {      // 10 s
    bool was = pinLevel[LED_BUILTIN];
    run(10);
    blinks += pinLevel[LED_BUILTIN] && !was;
  }
  check("status LED blinks once a second", std::to_string(blinks), "10");
}

int main() {
  testButtons();
  testLimits();
  testDigits();
  testReset();
  testSaving();
  testCommands();
  testLed();
  testHeartbeat();
  puts(failures ? "Some checks failed" : "All checks passed");
  return failures != 0;
}
