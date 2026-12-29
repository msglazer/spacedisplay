/*
  SpaceDisplay_ESP32.ino
  SparkFun MicroMod ESP32 - Wi-Fi to UART bridge for the SpaceDisplay Teensy.

  The Teensy owns the display counts. This board joins your Wi-Fi network,
  serves an HTTP/JSON API, and relays requests to the Teensy over UART.

  ---------------------------------------------------------------------------
  Arduino IDE setup
    Board package : "esp32" by Espressif Systems (Boards Manager)
    Board         : Tools > Board > ESP32 Arduino > SparkFun ESP32 MicroMod
    Libraries     : WiFiManager by tzapu      (Library Manager)
                    ArduinoJson by Benoit Blanchon, v7.x (Library Manager)
    Flash size    : 16 MB, with the 3 MB app / 9.9 MB FATFS partition scheme. Both
                    are needed: the defaults are for 4 MB, and Teensy updates over
                    Wi-Fi use the FATFS part.
    Exact versions and board options are in sketch.yaml. arduino-cli uses them
    with --profile esp32 (see docs/setup.md).

  ---------------------------------------------------------------------------
  Teensy link (Serial1, 115200 8N1)
    ESP32 GPIO16 (MicroMod pad 19, RX1) <- Teensy TX1
    ESP32 GPIO17 (MicroMod pad 17, TX1) -> Teensy RX1
    Protocol: see the header of SpaceDisplayCode.ino.

  ---------------------------------------------------------------------------
  Status LED
    The LED on the ESP32 board (LED_BUILTIN, GPIO2) gives a short
    blink every second while loop() runs, with or without Wi-Fi. It pauses
    while the ESP32 joins Wi-Fi at power-up (up to about 20 s) and while it
    receives an update, and stops if the program hangs.

  ---------------------------------------------------------------------------
  Wi-Fi setup
    On boot the ESP32 tries the saved network. If there is none, or it
    can't connect, it opens a setup hotspot named PORTAL_AP_NAME. Join it
    from a phone or laptop with PORTAL_PASSWORD (in secrets.h), pick your
    network, enter its password, save. The hotspot always needs a password,
    because WiFiManager's setup pages can also install firmware.
    The Teensy link keeps working while the portal is open.

    Rejoining after a drop (e.g. the access point restarts):
      - the core's auto-reconnect runs first; on top of that the sketch
        calls WiFi.reconnect() every WIFI_RETRY_MS while disconnected,
      - after WIFI_RESTART_MS offline the ESP32 restarts and starts over.
    If the saved network isn't up at boot (e.g. after a power cut the
    router is still booting), the portal opens; with saved credentials and
    nobody on the portal, the ESP32 restarts after WIFI_RESTART_MS to try
    the saved network again. The Teensy keeps the counts, so a restart
    loses nothing. Disconnect reasons are printed on the USB console.

    To forget the saved network and reopen the portal:
      - type  wifireset  in the USB serial monitor (115200), or
      - hold the BOOT button (GPIO0) for 5 s, if your PCB has one.

  ---------------------------------------------------------------------------
  HTTP API (port 80, http://spacedisplay.local/ or the IP printed at boot)
    Groups are 1..4, values 0..9999. Every response is JSON.
    CORS is open, so a local HTML page can call it.

    GET  /api/status          board, Wi-Fi and Teensy link status + counts
                              uptime_s        = this board, seconds since boot
                              teensy.uptime_s = as last reported by the Teensy
                              (once a minute), teensy.uptime_age_s seconds ago;
                              null if it hasn't reported one
    GET  /api/counts          {"counts":[c1,c2,c3,c4], "teensy_online":true}
    POST /api/counts/set      {"group":1, "value":42}
    POST /api/counts/inc      {"group":1}
    POST /api/counts/dec      {"group":1}
    POST /api/counts/reset    {"group":1}

    POST /api/brightness      {"value":60}   percent, 0 = display off -> {"ok":true,"brightness":60}
                              needs Teensy 0.4.0; "brightness" in /api/status is null without it

    POST /api/overhead        {"value":1}    1 = overhead LED on, 0 = off -> {"ok":true,"overhead_led":true}
                              needs Teensy 0.5.0, which turns the LED off after 30 s without
                              this request, so repeat it. "overhead_led" in /api/status is null
                              until the first one since the Teensy started
    POST /api/comm            the same for the comm pass LED ("comm_led"); needs Teensy 0.6.0

    POST bodies can also be sent as query/form fields: /api/counts/set?group=1&value=42
    Success: 200 {"ok":true,"counts":[...]}
    Errors : 400 bad request, 503 Teensy offline/not answering,
             with {"ok":false,"error":"..."}

    Example:
      curl -X POST http://spacedisplay.local/api/counts/set \
           -H "Content-Type: application/json" -d '{"group":2,"value":1234}'

  ---------------------------------------------------------------------------
  OTA updates
    Once on Wi-Fi, "spacedisplay" shows up under Tools > Port as a network
    port in the Arduino IDE. OTA_PASSWORD (in secrets.h) is the password.

  ---------------------------------------------------------------------------
  Teensy firmware update over Wi-Fi
    POST /api/teensy/update   multipart upload of the Teensy .hex (field "firmware")
                              HTTP Basic auth: user "admin", password OTA_PASSWORD
    GET  /api/teensy/update   progress: state, sent, size, error
    POST /api/teensy/update/abort   (auth) stop before the Teensy starts installing

      curl -u admin -F firmware=@SpaceDisplayCode.ino.hex http://192.168.1.21/api/teensy/update

    The .hex is checked and stored as a flash image (/teensy.bin on FFat),
    then sent to the Teensy in 256-byte blocks (protocol in the header of
    SpaceDisplayCode.ino). The Teensy installs it and restarts; the update
    counts as done only when the Teensy reports the same image size and
    CRC-32. While an update runs, count commands answer 503 and the
    regular GET stops. Needs a partition scheme with an FFat partition.
*/

#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>
#include <ArduinoOTA.h>
#include <WiFiManager.h>
#include <ArduinoJson.h>
#include <FFat.h>

// OTA_PASSWORD and PORTAL_PASSWORD live in secrets.h, which git ignores.
#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "secrets.h is missing: copy secrets.example.h to secrets.h and set the passwords"
#endif
static_assert(sizeof(PORTAL_PASSWORD) - 1 >= 8 && sizeof(PORTAL_PASSWORD) - 1 <= 63,
              "PORTAL_PASSWORD in secrets.h must have 8 to 63 characters");

// ---------------- Configuration ----------------

const char* FIRMWARE_NAME    = "SpaceDisplay_ESP32";
const char* FIRMWARE_VERSION = "0.7.0";

const char* HOSTNAME         = "spacedisplay";        // -> spacedisplay.local
const char* PORTAL_AP_NAME   = "SpaceDisplay-Setup";

const uint8_t  TEENSY_RX_PIN = 16;                    // MicroMod pad 19
const uint8_t  TEENSY_TX_PIN = 17;                    // MicroMod pad 17
const uint32_t TEENSY_BAUD   = 115200;
#define TEENSY Serial1

const unsigned long TEENSY_REPLY_TIMEOUT_MS = 300;    // wait for a reply to a command
const unsigned long TEENSY_POLL_MS          = 3000;   // send GET this often as a heartbeat
const unsigned long TEENSY_OFFLINE_MS       = 8000;   // no line for this long = offline

const unsigned long HEARTBEAT_MS    = 1000;           // LED_BUILTIN blinks this often
const unsigned long HEARTBEAT_ON_MS = 100;            // and stays on this long

const uint8_t       WIFI_RESET_PIN  = 0;              // BOOT button
const unsigned long WIFI_RESET_HOLD = 5000;

const unsigned long WIFI_RETRY_MS   = 30000;          // retry the saved network this often while down
const unsigned long WIFI_RESTART_MS = 300000;         // restart after this long without Wi-Fi

const uint8_t NUM_GROUPS = 4;
const int     COUNT_MIN  = 0;
const int     COUNT_MAX  = 9999;
const int     BRIGHT_MAX = 100;    // percent

// Teensy firmware update
const char*         ADMIN_USER          = "admin";       // Basic auth user; password is OTA_PASSWORD
const char*         TEENSY_FW_PATH      = "/teensy.bin";
const uint32_t      TEENSY_FLASH_BASE   = 0x60000000;
const uint32_t      TEENSY_FW_MAX       = 0x7C0000;      // must match FW_MAX_SIZE on the Teensy
const uint32_t      FW_BLOCK            = 256;
const unsigned long FW_BEGIN_TIMEOUT_MS = 60000;         // buffer erase
const unsigned long FW_BLOCK_TIMEOUT_MS = 2000;
const uint8_t       FW_BLOCK_TRIES      = 4;
const unsigned long FW_BOOT_TIMEOUT_MS  = 30000;         // install + restart until READY

// ---------------- State ----------------

WebServer   server(80);
WiFiManager wm;
bool        networkServicesStarted = false;

// Latest values reported by the Teensy
int           counts[NUM_GROUPS] = {0, 0, 0, 0};
bool          haveCounts         = false;
unsigned long lastTeensyLineMs   = 0;
bool          everHeardTeensy    = false;

// Reply tracking: each is bumped when that kind of line arrives
uint32_t countsSeq = 0;
uint32_t brightSeq = 0;
uint32_t errSeq    = 0;
uint32_t pongSeq   = 0;
String   lastErr;

int brightness = -1;                  // percent, -1 = not reported (Teensy older than 0.4.0)

struct StatusLed {
  const char* command;                // sets it on the Teensy, which answers with the same
  const char* field;                  // name in the JSON answers
  const char* needs;                  // first Teensy version that has it
  int         on;                     // 0/1, -1 = not reported since the Teensy started
  uint32_t    seq;                    // bumped with each report
};
StatusLed overheadLed = { "LED",     "overhead_led", "0.5.0", -1, 0 };
StatusLed commLed     = { "COMMLED", "comm_led",     "0.6.0", -1, 0 };

// UART line buffers
String teensyLine;
String usbLine;

unsigned long lastPollMs       = 0;
unsigned long resetPinDownMs   = 0;

// Wi-Fi watchdog: 0 = connected (or not yet tracking)
unsigned long wifiDownSinceMs  = 0;
unsigned long lastWifiRetryMs  = 0;

// Teensy firmware version, from its VERSION reply
String   teensyVersion;               // empty = unknown (older firmware answers ERR)
uint32_t teensyImageSize = 0;
uint32_t teensyImageCrc  = 0;
uint32_t teensyVersionSeq = 0;
uint32_t teensyReadySeq   = 0;
uint8_t  brightAsks       = 0;         // times BRIGHT was asked again because the answer was missed

// Teensy uptime, from its UPTIME lines (one a minute)
bool          haveTeensyUptime = false;
uint32_t      teensyUptimeS    = 0;
unsigned long teensyUptimeMs   = 0;    // millis() when it was received

// FW/ERR replies seen during an update
String   fwReply;
uint32_t fwReplySeq = 0;

bool fatOk = false;

enum FwState { FW_IDLE, FW_BEGINNING, FW_SENDING, FW_COMMITTING, FW_RESTARTING,
               FW_VERIFYING, FW_DONE, FW_FAILED };
const char* FW_STATE_NAMES[] = { "idle", "erasing", "sending", "committing", "restarting",
                                 "verifying", "done", "failed" };

struct {
  FwState       state = FW_IDLE;
  uint32_t      size = 0, crc = 0, sent = 0, chunkLen = 0;
  uint8_t       tries = 0;
  bool          waiting = false;
  uint32_t      seqAtSend = 0;
  uint32_t      readyAt = 0, versionAt = 0;   // READY / VERSION counts when COMMIT was sent
  unsigned long sentMs = 0, startMs = 0;
  String        error;
  File          file;
} fw;

bool fwBusy() { return fw.state != FW_IDLE && fw.state != FW_DONE && fw.state != FW_FAILED; }

// .hex upload parser
struct {
  String   line;
  uint32_t base = 0, pos = 0, crc = 0;
  bool     eof = false;
  String   error;
  File     file;
} hexIn;

// ---------------- Teensy link ----------------

bool teensyOnline() {
  return everHeardTeensy && (millis() - lastTeensyLineMs) < TEENSY_OFFLINE_MS;
}

void readLed(StatusLed& led, const String& line) {
  if (!line.endsWith(" 0") && !line.endsWith(" 1")) return;
  led.on = line.endsWith(" 1");
  led.seq++;
}

void handleTeensyLine(const String& line) {
  lastTeensyLineMs = millis();
  everHeardTeensy  = true;

  if (line.startsWith("COUNTS ")) {
    int c[NUM_GROUPS];
    if (sscanf(line.c_str(), "COUNTS %d %d %d %d", &c[0], &c[1], &c[2], &c[3]) == NUM_GROUPS) {
      for (uint8_t g = 0; g < NUM_GROUPS; g++) counts[g] = c[g];
      haveCounts = true;
      countsSeq++;
    }
  } else if (line.startsWith("ERR")) {
    lastErr = line.length() > 4 ? line.substring(4) : String("error");
    errSeq++;
    fwReply = line;
    fwReplySeq++;
  } else if (line.startsWith("FW ")) {
    fwReply = line;
    fwReplySeq++;
  } else if (line.startsWith("VERSION ")) {
    char ver[24];
    unsigned long size, crc;
    if (sscanf(line.c_str(), "VERSION %23s %lx %lx", ver, &size, &crc) == 3) {
      teensyVersion   = ver;
      teensyImageSize = size;
      teensyImageCrc  = crc;
      teensyVersionSeq++;
      brightAsks = 0;
      TEENSY.print("UPTIME\n");          // the rest of the start-up information
      TEENSY.print("BRIGHT\n");
    }
  } else if (line.startsWith("BRIGHT ")) {
    int b;
    if (sscanf(line.c_str(), "BRIGHT %d", &b) == 1) {
      brightness = b;
      brightSeq++;
    }
  } else if (line.startsWith("LED ")) {
    readLed(overheadLed, line);
  } else if (line.startsWith("COMMLED ")) {
    readLed(commLed, line);
  } else if (line.startsWith("UPTIME ")) {
    unsigned long s;
    if (sscanf(line.c_str(), "UPTIME %lu", &s) == 1) {
      teensyUptimeS    = s;
      teensyUptimeMs   = millis();
      haveTeensyUptime = true;
    }
  } else if (line == "PONG") {
    pongSeq++;
  } else if (line == "READY") {
    Serial.println("Teensy booted");
    teensyReadySeq++;
    haveTeensyUptime = false;            // the old values are from before the restart
    brightness       = -1;
    overheadLed.on   = -1;
    commLed.on       = -1;
    teensyVersion    = "";
    TEENSY.print("GET\n");
    TEENSY.print("VERSION\n");
  }
  // Anything unknown only refreshes lastTeensyLineMs.
}

void pollTeensy() {
  while (TEENSY.available()) {
    char c = (char)TEENSY.read();
    if (c == '\r') continue;
    if (c == '\n') {
      if (teensyLine.length()) {
        if (!teensyLine.startsWith("FW OK")) {    // one per block: too chatty
          Serial.print("Teensy -> ");
          Serial.println(teensyLine);
        }
        handleTeensyLine(teensyLine);
      }
      teensyLine = "";
    } else if (teensyLine.length() < 96) {
      teensyLine += c;
    }
  }
}

// Send one command line and wait for its reply.
// A COUNTS line may belong to an earlier heartbeat GET or a button press, so a
// PING follows the command: the Teensy answers in order, and once PONG arrives
// the command's own reply has been handled too.
// Returns true on the expected reply; false with errOut set on ERR or timeout.
// replySeq: the counter of the expected reply (countsSeq, brightSeq or an LED's seq).
bool teensyCommand(const String& cmd, const uint32_t& replySeq, String& errOut) {
  uint32_t seqBefore = replySeq, errBefore = errSeq, pongBefore = pongSeq;
  Serial.print("ESP32 -> Teensy: ");
  Serial.println(cmd);
  TEENSY.print(cmd);
  TEENSY.print("\nPING\n");

  unsigned long start = millis();
  while (millis() - start < TEENSY_REPLY_TIMEOUT_MS) {
    pollTeensy();
    if (pongSeq != pongBefore) {
      if (errSeq != errBefore)   { errOut = lastErr; return false; }
      if (replySeq != seqBefore) return true;
    }
    delay(1);
  }
  errOut = "teensy not responding";
  return false;
}

// ---------------- HTTP helpers ----------------

void addCorsHeaders() {
  server.sendHeader("Access-Control-Allow-Origin",  "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

void sendJson(int code, JsonDocument& doc) {
  String body;
  serializeJson(doc, body);
  addCorsHeaders();
  server.send(code, "application/json", body);
}

void sendError(int code, const String& message) {
  JsonDocument doc;
  doc["ok"]    = false;
  doc["error"] = message;
  sendJson(code, doc);
}

void addCounts(JsonDocument& doc) {
  JsonArray arr = doc["counts"].to<JsonArray>();
  for (uint8_t g = 0; g < NUM_GROUPS; g++) arr.add(counts[g]);
}

// Read an integer field from a JSON body, or from query/form args.
bool getIntParam(JsonDocument& body, bool haveBody, const char* name, long& out) {
  if (haveBody && body[name].is<long>()) {
    out = body[name].as<long>();
    return true;
  }
  if (server.hasArg(name)) {
    String s = server.arg(name);
    char* end;
    out = strtol(s.c_str(), &end, 10);
    return s.length() && *end == '\0';
  }
  return false;
}

// Shared handler for set/inc/dec/reset
// Checks shared by every command. Parses a JSON body if there is one;
// returns false after sending an error.
bool beginCommand(JsonDocument& body, bool& haveBody) {
  haveBody = false;
  if (fwBusy()) { sendError(503, "teensy firmware update in progress"); return false; }
  if (server.hasArg("plain") && server.arg("plain").length()) {
    DeserializationError e = deserializeJson(body, server.arg("plain"));
    if (e) { sendError(400, String("invalid JSON: ") + e.c_str()); return false; }
    haveBody = true;
  }
  return true;
}

void handleBrightness() {
  JsonDocument body;
  bool haveBody;
  if (!beginCommand(body, haveBody)) return;

  long value;
  if (!getIntParam(body, haveBody, "value", value) || value < 0 || value > BRIGHT_MAX) {
    sendError(400, "value must be 0-100");
    return;
  }
  String err;
  if (!teensyCommand("BRIGHT " + String(value), brightSeq, err)) {
    sendError(err == "teensy not responding" ? 503 : 400, err);
    return;
  }
  JsonDocument doc;
  doc["ok"]         = true;
  doc["brightness"] = brightness;
  sendJson(200, doc);
}

void handleLed(StatusLed& led) {
  JsonDocument body;
  bool haveBody;
  if (!beginCommand(body, haveBody)) return;

  long value;
  if (!getIntParam(body, haveBody, "value", value) || value < 0 || value > 1) {
    sendError(400, "value must be 0 or 1");
    return;
  }
  String err;
  if (!teensyCommand(String(led.command) + " " + String(value), led.seq, err)) {
    if (err == "unknown command") err = String("needs Teensy software ") + led.needs + " or newer";
    sendError(err == "teensy not responding" ? 503 : 400, err);
    return;
  }
  JsonDocument doc;
  doc["ok"]      = true;
  doc[led.field] = led.on == 1;
  sendJson(200, doc);
}

void handleCountCommand(const char* verb, bool needsValue) {
  JsonDocument body;
  bool haveBody;
  if (!beginCommand(body, haveBody)) return;

  long group, value = 0;
  if (!getIntParam(body, haveBody, "group", group) || group < 1 || group > NUM_GROUPS) {
    sendError(400, "group must be 1-4");
    return;
  }
  if (needsValue &&
      (!getIntParam(body, haveBody, "value", value) || value < COUNT_MIN || value > COUNT_MAX)) {
    sendError(400, "value must be 0-9999");
    return;
  }

  String cmd = String(verb) + " " + String(group);
  if (needsValue) cmd += " " + String(value);

  String err;
  if (!teensyCommand(cmd, countsSeq, err)) {
    sendError(err == "teensy not responding" ? 503 : 400, err);
    return;
  }

  JsonDocument doc;
  doc["ok"] = true;
  addCounts(doc);
  sendJson(200, doc);
}

// ---------------- Teensy firmware update ----------------

uint32_t crc32Update(uint32_t crc, const uint8_t* p, size_t n) {
  crc = ~crc;
  while (n--) {
    crc ^= *p++;
    for (uint8_t k = 0; k < 8; k++) crc = (crc >> 1) ^ (0xEDB88320UL & (0UL - (crc & 1)));
  }
  return ~crc;
}

bool authorizedRequest() {
  return strlen(OTA_PASSWORD) && server.authenticate(ADMIN_USER, OTA_PASSWORD);
}

// -- .hex upload -> flash image on FFat --

void hexWrite(const uint8_t* data, size_t n) {
  hexIn.file.write(data, n);
  hexIn.crc = crc32Update(hexIn.crc, data, n);
  hexIn.pos += n;
}

void hexLine(String l) {
  l.trim();
  if (l.length() == 0 || hexIn.eof) return;
  if (l[0] != ':' || (l.length() - 1) % 2) { hexIn.error = "not an Intel hex file"; return; }

  uint8_t rec[262];
  size_t  count = (l.length() - 1) / 2;
  if (count < 5 || count > sizeof(rec)) { hexIn.error = "bad hex record"; return; }
  uint8_t sum = 0;
  for (size_t i = 0; i < count; i++) {
    char pair[3] = { l[1 + 2 * i], l[2 + 2 * i], 0 };
    char* end;
    rec[i] = (uint8_t)strtoul(pair, &end, 16);
    if (*end) { hexIn.error = "bad hex digit"; return; }
    sum += rec[i];
  }
  uint8_t  len  = rec[0];
  uint16_t addr = (rec[1] << 8) | rec[2];
  uint8_t  type = rec[3];
  if (count != (size_t)len + 5) { hexIn.error = "bad hex record length"; return; }
  if (sum != 0)                 { hexIn.error = "hex checksum error"; return; }

  if (type == 0x00) {                                  // data
    uint32_t abs = hexIn.base + addr;
    if (abs < TEENSY_FLASH_BASE)             { hexIn.error = "address below Teensy flash"; return; }
    uint32_t off = abs - TEENSY_FLASH_BASE;
    if (off + len > TEENSY_FW_MAX)           { hexIn.error = "image too large"; return; }
    if (off < hexIn.pos)                     { hexIn.error = "hex records out of order"; return; }
    static const uint8_t blank[64] = { 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
      0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
      0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
      0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
      0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF };
    while (hexIn.pos < off) {                          // gap: erased flash
      size_t n = off - hexIn.pos;
      hexWrite(blank, n < sizeof(blank) ? n : sizeof(blank));
    }
    hexWrite(rec + 4, len);
  } else if (type == 0x01) {                           // end of file
    hexIn.eof = true;
  } else if (type == 0x04) {                           // extended linear address
    hexIn.base = ((uint32_t)rec[4] << 24) | ((uint32_t)rec[5] << 16);
  } else if (type == 0x02) {                           // extended segment address
    hexIn.base = (((uint32_t)rec[4] << 8) | rec[5]) << 4;
  }                                                    // 03/05: start address, ignored
}

void hexFeed(const uint8_t* data, size_t n) {
  for (size_t i = 0; i < n && hexIn.error.isEmpty(); i++) {
    char c = (char)data[i];
    if (c == '\n') { hexLine(hexIn.line); hexIn.line = ""; }
    else if (hexIn.line.length() < 600) hexIn.line += c;
    else hexIn.error = "hex line too long";
  }
}

void handleFwUpload() {
  HTTPUpload& up = server.upload();
  if (up.status == UPLOAD_FILE_START) {
    hexIn.line = ""; hexIn.base = 0; hexIn.pos = 0; hexIn.crc = 0;
    hexIn.eof = false; hexIn.error = "";
    if (!authorizedRequest())   { hexIn.error = "unauthorized"; return; }
    if (fwBusy())               { hexIn.error = "an update is already running"; return; }
    if (!fatOk)                 { hexIn.error = "no FFat storage (check the partition scheme)"; return; }
    if (!teensyOnline())        { hexIn.error = "teensy offline"; return; }
    hexIn.file = FFat.open(TEENSY_FW_PATH, FILE_WRITE);
    if (!hexIn.file)            { hexIn.error = "cannot create firmware file"; return; }
    Serial.printf("Teensy firmware upload: %s\n", up.filename.c_str());
  } else if (up.status == UPLOAD_FILE_WRITE) {
    if (hexIn.error.isEmpty()) hexFeed(up.buf, up.currentSize);
  } else if (up.status == UPLOAD_FILE_END) {
    if (hexIn.error.isEmpty() && hexIn.line.length()) hexLine(hexIn.line);
    if (hexIn.error.isEmpty() && !hexIn.eof) hexIn.error = "hex file has no end record";
    if (hexIn.error.isEmpty() && hexIn.pos < 0x2000) hexIn.error = "image too small";
    if (hexIn.file) hexIn.file.close();
  } else if (up.status == UPLOAD_FILE_ABORTED) {
    if (hexIn.error.isEmpty()) hexIn.error = "upload aborted";
    if (hexIn.file) hexIn.file.close();
  }
}

// -- sending to the Teensy --

void fwSend(const String& line) {
  fw.seqAtSend = fwReplySeq;
  fw.sentMs    = millis();
  fw.waiting   = true;
  TEENSY.print(line);
  TEENSY.print('\n');
}

void fwFail(const String& why) {
  if (fw.state == FW_BEGINNING || fw.state == FW_SENDING) TEENSY.print("FW ABORT\n");
  fw.error = why;
  fw.state = FW_FAILED;
  fw.waiting = false;
  if (fw.file) fw.file.close();
  Serial.printf("Teensy firmware update FAILED: %s\n", why.c_str());
}

void fwSendBlock() {
  static uint8_t data[FW_BLOCK];
  static char    hex[FW_BLOCK * 2 + 1];
  uint32_t n = fw.size - fw.sent;
  if (n > FW_BLOCK) n = FW_BLOCK;
  fw.file.seek(fw.sent);
  if (fw.file.read(data, n) != (int)n) { fwFail("cannot read firmware file"); return; }
  for (uint32_t i = 0; i < n; i++) sprintf(hex + 2 * i, "%02x", data[i]);
  fw.chunkLen = n;
  char head[40];
  snprintf(head, sizeof(head), "FW DATA %lx ", (unsigned long)fw.sent);
  char tail[12];
  snprintf(tail, sizeof(tail), " %08lx", (unsigned long)crc32Update(0, data, n));
  fwSend(String(head) + hex + tail);
}

void fwRetryBlock(const String& why) {
  if (++fw.tries >= FW_BLOCK_TRIES) { fwFail("block at " + String(fw.sent) + ": " + why); return; }
  Serial.printf("Teensy firmware: resending block at %lu (%s)\n", (unsigned long)fw.sent, why.c_str());
  fwSendBlock();
}

void fwStart(uint32_t size, uint32_t crc) {
  fw.file = FFat.open(TEENSY_FW_PATH, FILE_READ);
  if (!fw.file || fw.file.size() != size) { fw.state = FW_FAILED; fw.error = "stored image missing"; return; }
  fw.size = size; fw.crc = crc; fw.sent = 0; fw.tries = 0;
  fw.error = ""; fw.startMs = millis();
  fw.state = FW_BEGINNING;
  Serial.printf("Teensy firmware update: %lu bytes, crc %08lx\n", (unsigned long)size, (unsigned long)crc);
  char cmd[48];
  snprintf(cmd, sizeof(cmd), "FW BEGIN %lx %08lx", (unsigned long)size, (unsigned long)crc);
  fwSend(cmd);
}

// Called from loop(): advances the update one step at a time.
void fwTick() {
  if (!fwBusy()) return;
  unsigned long now = millis();
  bool   gotReply = fw.waiting && fwReplySeq != fw.seqAtSend;
  String reply    = fwReply;

  switch (fw.state) {
    case FW_BEGINNING:
      if (gotReply) {
        if (reply == "FW READY") { fw.state = FW_SENDING; fw.tries = 0; fwSendBlock(); }
        else fwFail("teensy: " + reply);
      } else if (now - fw.sentMs > FW_BEGIN_TIMEOUT_MS) fwFail("no answer to FW BEGIN");
      break;

    case FW_SENDING:
      if (gotReply) {
        unsigned long off;
        if (sscanf(reply.c_str(), "FW OK %lx", &off) == 1) {
          if (off != fw.sent) { fw.seqAtSend = fwReplySeq; break; }   // late reply to a resend
          fw.sent += fw.chunkLen;
          fw.tries = 0;
          if (fw.sent >= fw.size) {
            fw.state     = FW_COMMITTING;
            fw.readyAt   = teensyReadySeq;     // now, because the reply to COMMIT can be lost
            fw.versionAt = teensyVersionSeq;
            fwSend("FW COMMIT");
          }
          else fwSendBlock();
        } else if (reply == "ERR fw crc" || reply.startsWith("ERR line")) {
          fwRetryBlock("garbled on the link");
        } else {
          fwFail("teensy: " + reply);
        }
      } else if (now - fw.sentMs > FW_BLOCK_TIMEOUT_MS) {
        fwRetryBlock("no answer");
      }
      break;

    case FW_COMMITTING:
      if (gotReply && reply.startsWith("ERR")) {
        fwFail("teensy refused the image: " + reply);    // it is still running the old program
      } else if (gotReply || now - fw.sentMs > 5000) {    // INSTALLING, or the reply was lost
        fw.state   = FW_RESTARTING;
        fw.sentMs  = now;
        fw.waiting = false;
        if (fw.file) fw.file.close();
        Serial.println("Teensy firmware update: installing, waiting for the Teensy to restart");
      }
      break;

    case FW_RESTARTING:
      if (teensyReadySeq != fw.readyAt) {                 // READY also triggers a VERSION request
        fw.state  = FW_VERIFYING;
        fw.sentMs = now;
      } else if (now - fw.sentMs > FW_BOOT_TIMEOUT_MS) {
        fwFail("teensy did not restart; recover it over USB");
      }
      break;

    case FW_VERIFYING:
      if (teensyVersionSeq != fw.versionAt) {
        if (teensyImageSize == fw.size && teensyImageCrc == fw.crc) {
          fw.state = FW_DONE;
          Serial.printf("Teensy firmware update done: version %s, %lu s\n",
                        teensyVersion.c_str(), (now - fw.startMs) / 1000);
        } else {
          fwFail("teensy restarted but runs a different image");
        }
      } else if (now - fw.sentMs > 5000) {
        fwFail("teensy restarted but did not report its version");
      }
      break;

    default: break;
  }
}

// -- HTTP --

void addFwStatus(JsonObject o) {
  o["state"] = FW_STATE_NAMES[fw.state];
  if (fw.state != FW_IDLE) {
    o["size"] = fw.size;
    o["sent"] = fw.sent;
    char crc[9];
    snprintf(crc, sizeof(crc), "%08lx", (unsigned long)fw.crc);
    o["crc"] = crc;
    o["elapsed_s"] = (millis() - fw.startMs) / 1000;
  }
  if (fw.error.length()) o["error"] = fw.error;
}

void handleFwUploadDone() {
  if (!authorizedRequest()) { sendError(401, "password required (HTTP Basic, user admin)"); return; }
  if (hexIn.error.length()) {
    int code = hexIn.error == "teensy offline" ? 503
             : hexIn.error == "an update is already running" ? 409 : 400;
    sendError(code, hexIn.error);
    return;
  }
  fwStart(hexIn.pos, hexIn.crc);
  JsonDocument doc;
  doc["ok"] = fw.state != FW_FAILED;
  addFwStatus(doc["update"].to<JsonObject>());
  sendJson(fw.state == FW_FAILED ? 500 : 202, doc);
}

void handleFwStatus() {
  JsonDocument doc;
  addFwStatus(doc["update"].to<JsonObject>());
  JsonObject t = doc["teensy"].to<JsonObject>();
  t["online"] = teensyOnline();
  if (teensyVersion.length()) t["version"] = teensyVersion;
  sendJson(200, doc);
}

void handleFwAbort() {
  if (!authorizedRequest()) { sendError(401, "password required (HTTP Basic, user admin)"); return; }
  if (fw.state == FW_BEGINNING || fw.state == FW_SENDING) {
    fwFail("aborted");
  } else if (fwBusy()) {
    sendError(409, "too late to abort: the Teensy is installing");
    return;
  }
  handleFwStatus();
}

// ---------------- HTTP routes ----------------

void handleRoot() {
  JsonDocument doc;
  doc["name"]    = FIRMWARE_NAME;
  doc["version"] = FIRMWARE_VERSION;
  JsonArray ep = doc["endpoints"].to<JsonArray>();
  ep.add("GET  /api/status");
  ep.add("GET  /api/counts");
  ep.add("POST /api/counts/set    {group, value}");
  ep.add("POST /api/counts/inc    {group}");
  ep.add("POST /api/counts/dec    {group}");
  ep.add("POST /api/counts/reset  {group}");
  ep.add("POST /api/brightness    {value}");
  ep.add("POST /api/overhead      {value}");
  ep.add("POST /api/comm          {value}");
  ep.add("POST /api/teensy/update  multipart .hex (auth)");
  ep.add("GET  /api/teensy/update");
  ep.add("POST /api/teensy/update/abort  (auth)");
  sendJson(200, doc);
}

void handleStatus() {
  JsonDocument doc;
  doc["name"]     = FIRMWARE_NAME;
  doc["version"]  = FIRMWARE_VERSION;
  doc["hostname"] = String(HOSTNAME) + ".local";
  doc["uptime_s"] = (uint32_t)(esp_timer_get_time() / 1000000);   // 64-bit, unlike millis()

  JsonObject wifi = doc["wifi"].to<JsonObject>();
  wifi["ssid"] = WiFi.SSID();
  wifi["ip"]   = WiFi.localIP().toString();
  wifi["rssi"] = WiFi.RSSI();

  JsonObject t = doc["teensy"].to<JsonObject>();
  t["online"] = teensyOnline();
  if (everHeardTeensy) t["last_seen_ms_ago"] = millis() - lastTeensyLineMs;
  else                 t["last_seen_ms_ago"] = nullptr;
  if (teensyVersion.length()) {
    t["version"]    = teensyVersion;
    t["image_size"] = teensyImageSize;
    char crc[9];
    snprintf(crc, sizeof(crc), "%08lx", (unsigned long)teensyImageCrc);
    t["image_crc"]  = crc;
  } else {
    t["version"] = nullptr;
  }
  if (haveTeensyUptime) {
    t["uptime_s"]     = teensyUptimeS;
    t["uptime_age_s"] = (millis() - teensyUptimeMs) / 1000;
  } else {
    t["uptime_s"] = nullptr;
  }
  addFwStatus(doc["teensy_update"].to<JsonObject>());

  if (brightness >= 0) doc["brightness"] = brightness;
  else                 doc["brightness"] = nullptr;
  for (const StatusLed* led : { &overheadLed, &commLed }) {
    if (led->on >= 0) doc[led->field] = led->on == 1;
    else              doc[led->field] = nullptr;
  }
  if (haveCounts) addCounts(doc);
  else            doc["counts"] = nullptr;
  sendJson(200, doc);
}

void handleCounts() {
  if (!haveCounts) { sendError(503, "no counts received from teensy yet"); return; }
  JsonDocument doc;
  addCounts(doc);
  doc["teensy_online"] = teensyOnline();
  sendJson(200, doc);
}

void handleNotFound() {
  if (server.method() == HTTP_OPTIONS) {   // CORS preflight
    addCorsHeaders();
    server.send(204);
    return;
  }
  sendError(404, "not found: " + server.uri());
}

// ---------------- Network services ----------------

void startNetworkServices() {
  Serial.print("Wi-Fi connected: ");
  Serial.print(WiFi.SSID());
  Serial.print("  IP ");
  Serial.println(WiFi.localIP());

  ArduinoOTA.setHostname(HOSTNAME);              // also starts mDNS as HOSTNAME.local
  if (strlen(OTA_PASSWORD)) ArduinoOTA.setPassword(OTA_PASSWORD);
  ArduinoOTA
    .onStart([]() { Serial.println("OTA update starting"); })
    .onEnd([]()   { Serial.println("OTA update done, rebooting"); })
    .onError([](ota_error_t e) { Serial.printf("OTA error %u\n", e); });
  ArduinoOTA.begin();
  MDNS.addService("http", "tcp", 80);

  server.on("/",                  HTTP_GET,  handleRoot);
  server.on("/api/status",        HTTP_GET,  handleStatus);
  server.on("/api/counts",        HTTP_GET,  handleCounts);
  server.on("/api/counts/set",    HTTP_POST, []() { handleCountCommand("SET",   true);  });
  server.on("/api/counts/inc",    HTTP_POST, []() { handleCountCommand("INC",   false); });
  server.on("/api/counts/dec",    HTTP_POST, []() { handleCountCommand("DEC",   false); });
  server.on("/api/counts/reset",  HTTP_POST, []() { handleCountCommand("RESET", false); });
  server.on("/api/brightness",    HTTP_POST, handleBrightness);
  server.on("/api/overhead",      HTTP_POST, []() { handleLed(overheadLed); });
  server.on("/api/comm",          HTTP_POST, []() { handleLed(commLed); });
  server.on("/api/teensy/update", HTTP_POST, handleFwUploadDone, handleFwUpload);
  server.on("/api/teensy/update", HTTP_GET,  handleFwStatus);
  server.on("/api/teensy/update/abort", HTTP_POST, handleFwAbort);
  server.onNotFound(handleNotFound);
  server.begin();

  networkServicesStarted = true;
  Serial.printf("API ready at http://%s.local/  (or http://%s/)\n",
                HOSTNAME, WiFi.localIP().toString().c_str());
}

// Called from the Wi-Fi task: only print here.
void onWifiDisconnected(WiFiEvent_t event, WiFiEventInfo_t info) {
  Serial.printf("Wi-Fi disconnected, reason %u\n", info.wifi_sta_disconnected.reason);
}

// Keeps trying the saved network and restarts as a last resort.
void checkWifi() {
  unsigned long now = millis();

  if (WiFi.status() == WL_CONNECTED) {
    if (wifiDownSinceMs) {
      Serial.printf("Wi-Fi back after %lu s  IP %s\n",
                    (now - wifiDownSinceMs) / 1000, WiFi.localIP().toString().c_str());
      wifiDownSinceMs = 0;
    }
    return;
  }

  if (wifiDownSinceMs == 0) {
    wifiDownSinceMs = now;
    lastWifiRetryMs = now;
    return;
  }

  if (networkServicesStarted) {
    // Was connected: nudge a reconnect periodically.
    if (now - lastWifiRetryMs >= WIFI_RETRY_MS) {
      lastWifiRetryMs = now;
      Serial.printf("Wi-Fi down %lu s, retrying\n", (now - wifiDownSinceMs) / 1000);
      WiFi.reconnect();
    }
  } else {
    // Setup portal is open. Only restart if a network is saved and nobody
    // is using the portal; otherwise leave it open.
    if (!wm.getWiFiIsSaved() || WiFi.softAPgetStationNum() > 0) {
      wifiDownSinceMs = now;
      return;
    }
  }

  if (now - wifiDownSinceMs >= WIFI_RESTART_MS) {
    Serial.printf("No Wi-Fi for %lu s, restarting\n", (now - wifiDownSinceMs) / 1000);
    delay(100);
    ESP.restart();
  }
}

void forgetWifiAndRestart() {
  Serial.println("Forgetting saved Wi-Fi and restarting into the setup portal");
  wm.resetSettings();
  delay(200);
  ESP.restart();
}

// ---------------- USB serial console ----------------
//   wifireset      forget Wi-Fi and reopen the setup portal
//   status         print link and network status
//   > <command>    send a raw command to the Teensy, e.g. "> GET"

void pollUsbConsole() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c != '\n') { if (usbLine.length() < 96) usbLine += c; continue; }

    String line = usbLine;
    usbLine = "";
    line.trim();
    if (line == "wifireset") {
      forgetWifiAndRestart();
    } else if (line == "status") {
      Serial.printf("Wi-Fi: %s  IP %s  RSSI %d\n",
                    WiFi.isConnected() ? WiFi.SSID().c_str() : "(not connected)",
                    WiFi.localIP().toString().c_str(), WiFi.RSSI());
      if (wifiDownSinceMs)
        Serial.printf("Wi-Fi down for %lu s (restart at %lu s)\n",
                      (millis() - wifiDownSinceMs) / 1000, WIFI_RESTART_MS / 1000);
      Serial.printf("Teensy: %s  counts [%d, %d, %d, %d]\n",
                    teensyOnline() ? "online" : "offline",
                    counts[0], counts[1], counts[2], counts[3]);
    } else if (line.startsWith(">")) {
      String cmd = line.substring(1);
      cmd.trim();
      TEENSY.print(cmd);
      TEENSY.print('\n');
    } else if (line.length()) {
      Serial.println("Commands: wifireset | status | > <teensy command>");
    }
  }
}

void checkWifiResetButton() {
  if (digitalRead(WIFI_RESET_PIN) == LOW) {
    if (resetPinDownMs == 0) resetPinDownMs = millis();
    else if (millis() - resetPinDownMs >= WIFI_RESET_HOLD) forgetWifiAndRestart();
  } else {
    resetPinDownMs = 0;
  }
}

// ---------------- Arduino ----------------

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.printf("\n%s %s starting\n", FIRMWARE_NAME, FIRMWARE_VERSION);

  pinMode(WIFI_RESET_PIN, INPUT_PULLUP);
  pinMode(LED_BUILTIN, OUTPUT);

  TEENSY.begin(TEENSY_BAUD, SERIAL_8N1, TEENSY_RX_PIN, TEENSY_TX_PIN);
  TEENSY.print("GET\n");     // in case the Teensy is already running
  TEENSY.print("VERSION\n");

  fatOk = FFat.begin(true);  // formats the partition on first use
  if (fatOk) Serial.printf("FFat: %lu KB free\n", (unsigned long)(FFat.freeBytes() / 1024));
  else       Serial.println("FFat: not available (Teensy updates disabled; check the partition scheme)");

  WiFi.mode(WIFI_STA);
  WiFi.setHostname(HOSTNAME);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);      // no modem sleep: lower latency, more reliable mDNS (.local)
  WiFi.onEvent(onWifiDisconnected, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);

  // Non-blocking portal, so the Teensy link and console keep running.
  wm.setConfigPortalBlocking(false);
  wm.setConnectTimeout(20);
  wm.setHostname(HOSTNAME);
  bool connected = wm.autoConnect(PORTAL_AP_NAME, PORTAL_PASSWORD);

  if (connected) {
    startNetworkServices();
  } else {
    Serial.printf("No saved Wi-Fi (or it failed). Join the \"%s\" hotspot to set it up.\n",
                  PORTAL_AP_NAME);
  }
}

void loop() {
  digitalWrite(LED_BUILTIN, millis() % HEARTBEAT_MS < HEARTBEAT_ON_MS);

  if (!networkServicesStarted) {
    // Setup portal is open; process() returns true once new credentials work.
    if (wm.process() || WiFi.status() == WL_CONNECTED) {
      // Free port 80 if the portal is still up (e.g. the old network came back).
      if (wm.getConfigPortalActive()) wm.stopConfigPortal();
      startNetworkServices();
    }
  } else {
    server.handleClient();
    ArduinoOTA.handle();
  }

  pollTeensy();
  pollUsbConsole();
  checkWifiResetButton();
  checkWifi();
  fwTick();

  if (!fwBusy() && millis() - lastPollMs >= TEENSY_POLL_MS) {   // heartbeat + keep counts fresh
    lastPollMs = millis();
    TEENSY.print("GET\n");
    if (!teensyVersion.length()) TEENSY.print("VERSION\n");   // READY or its answer was missed
    else if (brightness < 0 && brightAsks < 3) {   // a few times only: Teensy software before 0.4.0 has no BRIGHT
      brightAsks++;
      TEENSY.print("BRIGHT\n");
    }
  }
}
