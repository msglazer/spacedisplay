// Stand-in for the Arduino core, so the real sketches can run on a PC.
// host.cpp has the behaviour. Built with -m32: like on both boards, long and
// pointers are 32 bits, so millis() arithmetic and address casts match.
#pragma once

#include <ctype.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <deque>
#include <string>
#include <type_traits>

#define HIGH 1
#define LOW 0
#define INPUT 0
#define OUTPUT 1
#define INPUT_PULLUP 2
#define SERIAL_8N1 0
#define FASTRUN
#define constrain(x, lo, hi) ((x) < (lo) ? (lo) : ((x) > (hi) ? (hi) : (x)))

uint32_t millis();
void delay(uint32_t ms);
inline void delayNanoseconds(uint32_t) {}

void pinMode(uint8_t pin, uint8_t mode);
int  digitalRead(uint8_t pin);
void digitalWriteFast(uint8_t pin, bool level);
void analogWriteResolution(int bits);
inline void analogWriteFrequency(uint8_t, float) {}
void analogWrite(uint8_t pin, int value);

class String {
 public:
  String(const char* text = "") : s(text ? text : "") {}
  explicit String(char c) : s(1, c) {}
  template <class T, class = std::enable_if_t<std::is_integral<T>::value>>
  explicit String(T n) : s(std::to_string(n)) {}

  const char* c_str() const { return s.c_str(); }
  unsigned    length() const { return s.size(); }
  bool        isEmpty() const { return s.empty(); }
  bool        startsWith(const char* p) const { return s.compare(0, strlen(p), p) == 0; }
  String      substring(unsigned from) const { return from < s.size() ? s.c_str() + from : ""; }
  void        trim() {
    while (!s.empty() && isspace((unsigned char)s.back()))  s.pop_back();
    while (!s.empty() && isspace((unsigned char)s.front())) s.erase(0, 1);
  }
  bool    concat(const char* t) { s += t; return true; }
  char    operator[](unsigned i) const { return i < s.size() ? s[i] : 0; }
  String& operator+=(char c) { s += c; return *this; }
  String& operator+=(const String& o) { s += o.s; return *this; }
  bool    operator==(const char* t) const { return s == t; }
  friend String operator+(String a, const String& b) { a += b; return a; }

 private:
  std::string s;
};
class StringSumHelper : public String {};   // named by ArduinoJson

class HostSerial {
 public:
  explicit HostSerial(const char* eventName) : event(eventName) {}
  template <class... A> void begin(A...) {}
  template <class... A> void addMemoryForRead(A...) {}
  explicit operator bool() const { return true; }
  void flush() {}
  void clear() { rx.clear(); }
  int  available() { return rx.size(); }
  int  read() {
    if (rx.empty()) return -1;
    uint8_t c = rx.front();
    rx.pop_front();
    return c;
  }
  void write(const char* data, size_t n);
  void print(const char* t) { write(t, strlen(t)); }
  void print(const String& t) { print(t.c_str()); }
  void print(char c) { write(&c, 1); }
  void println(const char* t = "") { print(t); print('\n'); }
  void println(const String& t) { println(t.c_str()); }
  __attribute__((format(printf, 2, 3))) void printf(const char* format, ...);

  std::deque<uint8_t> rx;

 private:
  const char* event;
};
extern HostSerial Serial;    // USB console
extern HostSerial Serial1;   // the link between the boards

// Path of a file in the folder that survives a power cycle.
std::string hostFile(const char* name);
// Report something to the test: one line on stdout.
void hostEvent(const char* name, const std::string& text);
// The program ends here, e.g. for a restart.
[[noreturn]] void hostExit(const char* event);
