// EEPROM kept in a file, so it survives a simulated power cycle.
#pragma once
#include <Arduino.h>

struct HostEeprom {
  template <class T> T& get(int addr, T& out) { read(addr, &out, sizeof(T)); return out; }
  template <class T> const T& put(int addr, const T& in) { write(addr, &in, sizeof(T)); return in; }
  void read(int addr, void* data, size_t n);
  void write(int addr, const void* data, size_t n);
};
extern HostEeprom EEPROM;

// Only used while installing a firmware update, which the tests don't cover.
inline void __disable_irq() { abort(); }
extern volatile uint32_t SYST_CSR;
#define SYST_CSR_TICKINT 2
