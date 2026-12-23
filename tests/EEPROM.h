// EEPROM that survives a simulated restart.
#pragma once
#include <string.h>
struct FakeEeprom {
  unsigned char bytes[64];
  template <class T> void get(int addr, T& out) { memcpy(&out, bytes + addr, sizeof(T)); }
  template <class T> void put(int addr, const T& in) { memcpy(bytes + addr, &in, sizeof(T)); }
};
inline FakeEeprom EEPROM;
