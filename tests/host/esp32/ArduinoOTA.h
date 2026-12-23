#pragma once
typedef int ota_error_t;
struct HostOta {
  void setHostname(const char*) {}
  void setPassword(const char*) {}
  template <class F> HostOta& onStart(F) { return *this; }
  template <class F> HostOta& onEnd(F) { return *this; }
  template <class F> HostOta& onError(F) { return *this; }
  void begin() {}
  void handle() {}
};
extern HostOta ArduinoOTA;
