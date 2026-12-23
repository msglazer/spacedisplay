// File storage that is never there: only firmware updates use it.
#pragma once
#include <Arduino.h>

#define FILE_READ "r"
#define FILE_WRITE "w"

struct File {
  explicit operator bool() const { return false; }
  size_t write(const uint8_t*, size_t) { return 0; }
  int    read(uint8_t*, size_t) { return 0; }
  bool   seek(uint32_t) { return false; }
  size_t size() { return 0; }
  void   close() {}
};
struct HostFat {
  bool     begin(bool) { return false; }
  uint32_t freeBytes() { return 0; }
  File     open(const char*, const char*) { return {}; }
};
extern HostFat FFat;
