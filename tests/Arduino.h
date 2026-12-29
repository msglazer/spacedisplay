// Just enough of the Arduino core to run the Teensy sketch on a PC.
#pragma once
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <string>

#define HIGH 1
#define LOW 0
#define INPUT 0
#define OUTPUT 1
#define INPUT_PULLUP 2
#define FASTRUN
#define LED_BUILTIN 13
#define constrain(x, lo, hi) ((x) < (lo) ? (lo) : ((x) > (hi) ? (hi) : (x)))

inline uint32_t clockMs = 0;          // simulated time
inline bool     pinLow[64];           // true = button pressed

inline uint32_t millis() { return clockMs; }
inline void delay(uint32_t ms) { clockMs += ms; }
inline int  digitalRead(uint8_t pin) { return pinLow[pin] ? LOW : HIGH; }
inline void delayNanoseconds(uint32_t) {}
inline void pinMode(uint8_t, uint8_t) {}
inline bool pinLevel[64];
inline void digitalWriteFast(uint8_t pin, bool level) { pinLevel[pin] = level; }
inline void analogWriteResolution(int) {}
inline void analogWriteFrequency(uint8_t, float) {}
inline void analogWrite(uint8_t, int) {}

struct FakeSerial {
  std::string in, out;
  void begin(int) {}
  void addMemoryForRead(void*, size_t) {}
  explicit operator bool() { return true; }
  void flush() {}
  void clear() { in.clear(); }
  int  available() { return in.size(); }
  int  read() { char c = in[0]; in.erase(0, 1); return c; }
  void print(const char* t) { out += t; }
  void println(const char* t) { out += t; out += '\n'; }
  void printf(const char* format, ...) {
    char text[1024];
    va_list args;
    va_start(args, format);
    vsnprintf(text, sizeof(text), format, args);
    va_end(args);
    out += text;
  }
};
inline FakeSerial Serial, Serial1;    // USB console, link to the ESP32

// Named by the firmware updater, which the tests never run.
inline void __disable_irq() { abort(); }
inline uint32_t SYST_CSR;
#define SYST_CSR_TICKINT 2
