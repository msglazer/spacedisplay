// Runs one sketch as a normal program, steered over stdin/stdout by boards.py.
//
// Time is simulated: one pass of loop() takes 1 ms, and delay() lets the test
// step in, so waiting for the other board works. Commands, one per line:
//   run <ms>             run, then answer "ok <millis>"
//   rx <hex>             bytes arriving on the link
//   pin <n> <0|1>        level of an input pin
//   clock <ms>           jump the clock forward to this time
//   display              answer "display <16 segment bytes>"
//   http ...             see esp32/WebServer.h
// Events: tx <millis> <hex>, log <hex>, http <code> <hex>, restart.
#include <Arduino.h>
#include <stdarg.h>
#include <unistd.h>
#include <iostream>
#include <sstream>

void setup();
void loop();
void hostCommand(const std::string& name, std::istringstream& args);   // board specific

HostSerial Serial("log"), Serial1("tx");

static uint64_t clockMs = 0;
static uint32_t budget  = 0;
static bool     pins[64];

std::string hostFile(const char* name) { return std::string(getenv("BOARD_DIR")) + "/" + name; }

static std::string toHex(const char* data, size_t n) {
  std::string out;
  char pair[3];
  for (size_t i = 0; i < n; i++) { snprintf(pair, sizeof(pair), "%02x", (uint8_t)data[i]); out += pair; }
  return out;
}

std::string fromHex(const std::string& hex) {
  std::string out;
  for (size_t i = 0; i + 1 < hex.size(); i += 2) out += (char)strtoul(hex.substr(i, 2).c_str(), nullptr, 16);
  return out;
}

void hostEvent(const char* name, const std::string& text) { std::cout << name << ' ' << text << '\n'; }

void hostExit(const char* event) {
  hostEvent(event, "");
  std::cout.flush();
  _exit(0);
}

// Take commands until the next "run".
static void converse() {
  std::string line;
  while (budget == 0) {
    std::cout.flush();
    if (!std::getline(std::cin, line)) _exit(0);
    std::istringstream args(line);
    std::string name, hex;
    args >> name;
    if (name == "run")        args >> budget;
    else if (name == "clock") args >> clockMs;
    else if (name == "pin")   { int n, level; args >> n >> level; pins[n] = level; }
    else if (name == "rx")    { args >> hex; for (char c : fromHex(hex)) Serial1.rx.push_back(c); }
    else hostCommand(name, args);
  }
}

static void tick() {
  clockMs++;
  if (--budget == 0) {
    std::cout << "ok " << millis() << '\n';
    converse();
  }
}

uint32_t millis() { return (uint32_t)clockMs; }
int64_t  esp_timer_get_time() { return (int64_t)clockMs * 1000; }
void     delay(uint32_t ms) { while (ms--) tick(); }

void HostSerial::write(const char* data, size_t n) {
  std::string hex = toHex(data, n);
  hostEvent(event, event[0] == 't' ? std::to_string(millis()) + ' ' + hex : hex);
}

void HostSerial::printf(const char* format, ...) {
  char text[1024];
  va_list args;
  va_start(args, format);
  int n = vsnprintf(text, sizeof(text), format, args);
  va_end(args);
  write(text, n);
}

int digitalRead(uint8_t pin) { return pins[pin]; }

int main() {
  for (bool& p : pins) p = HIGH;   // pull-ups
  converse();
  setup();
  while (true) { loop(); tick(); }
}
