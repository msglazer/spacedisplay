#pragma once
#include <WiFi.h>
struct WiFiManager {
  bool autoConnect(const char*, const char* = "") { return true; }
  bool process() { return false; }
  bool getConfigPortalActive() { return false; }
  bool getWiFiIsSaved() { return true; }
  void stopConfigPortal() {}
  void resetSettings() {}
  void setConfigPortalBlocking(bool) {}
  void setConnectTimeout(int) {}
  void setHostname(const char*) {}
};
