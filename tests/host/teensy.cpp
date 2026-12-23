// What the Teensy sketch needs besides host.cpp. No hardware behaviour: the test
// reads the sketch's own `frame`, and Wi-Fi updates are not covered.
#include <Arduino.h>
#include <EEPROM.h>
#include <sstream>

extern uint8_t frame[16];   // in the sketch: segments for each digit

HostEeprom EEPROM;
volatile uint32_t SYST_CSR;

void pinMode(uint8_t, uint8_t) {}
void digitalWriteFast(uint8_t, bool) {}
void analogWriteResolution(int) {}
void analogWrite(uint8_t, int) {}

void hostCommand(const std::string& name, std::istringstream&) {
  if (name != "display") return;
  char text[33];
  for (int i = 0; i < 16; i++) snprintf(text + 2 * i, 3, "%02x", frame[i]);
  hostEvent("display", text);
}

static FILE* openEeprom(int addr) {
  FILE* f = fopen(hostFile("eeprom.bin").c_str(), "r+b");
  if (!f || fseek(f, addr, SEEK_SET)) abort();
  return f;
}

void HostEeprom::read(int addr, void* data, size_t n) {
  FILE* f = openEeprom(addr);
  if (fread(data, 1, n, f) != n) abort();
  fclose(f);
}

void HostEeprom::write(int addr, const void* data, size_t n) {
  FILE* f = openEeprom(addr);
  if (fwrite(data, 1, n, f) != n) abort();
  fclose(f);
}

extern "C" void eepromemu_flash_write(void*, const void*, uint32_t) { abort(); }
extern "C" void eepromemu_flash_erase_64K_block(void*) { abort(); }
