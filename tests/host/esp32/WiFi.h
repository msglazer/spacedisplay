// Wi-Fi that is always connected.
#pragma once
#include <Arduino.h>

int64_t esp_timer_get_time();

enum { WL_CONNECTED = 3, WIFI_STA = 1, ARDUINO_EVENT_WIFI_STA_DISCONNECTED = 5 };
typedef int WiFiEvent_t;
struct WiFiEventInfo_t { struct { uint8_t reason; } wifi_sta_disconnected; };
struct IPAddress {
  String toString() const { return "192.0.2.1"; }
  operator String() const { return toString(); }
};

struct HostWiFi {
  int       status() { return WL_CONNECTED; }
  bool      isConnected() { return true; }
  String    SSID() { return "test"; }
  IPAddress localIP() { return {}; }
  int       RSSI() { return -50; }
  int       softAPgetStationNum() { return 0; }
  void      reconnect() {}
  void      mode(int) {}
  void      setHostname(const char*) {}
  void      setAutoReconnect(bool) {}
  void      setSleep(bool) {}
  template <class F> void onEvent(F, int) {}
};
extern HostWiFi WiFi;

struct HostEsp { void restart() { hostExit("restart"); } };
extern HostEsp ESP;
