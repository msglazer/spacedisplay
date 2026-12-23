// ESP32 services: web requests come from the test, the rest does nothing.
#include <Arduino.h>
#include <ArduinoOTA.h>
#include <ESPmDNS.h>
#include <FFat.h>
#include <WebServer.h>
#include <WiFi.h>
#include <sstream>

HostWiFi WiFi;
HostEsp  ESP;
HostMdns MDNS;
HostOta  ArduinoOTA;
HostFat  FFat;
std::deque<HostRequest> hostRequests;
std::string fromHex(const std::string& hex);

void pinMode(uint8_t, uint8_t) {}

void hostCommand(const std::string& name, std::istringstream& args) {
  if (name != "http") return;
  HostRequest r;
  std::string word;
  args >> word >> r.path;
  r.method = word == "GET" ? HTTP_GET : word == "POST" ? HTTP_POST : HTTP_OPTIONS;
  args >> word;
  if (word != "-") r.args["plain"] = fromHex(word);
  while (args >> word) {
    size_t eq = word.find('=');
    r.args[word.substr(0, eq)] = fromHex(word.substr(eq + 1));
  }
  hostRequests.push_back(r);
}

void WebServer::handleClient() {
  if (hostRequests.empty()) return;
  now = hostRequests.front();
  hostRequests.pop_front();
  auto route = routes.find({now.path, now.method});
  if (route == routes.end()) notFound();
  else route->second();
}

void WebServer::send(int code, const char*, const String& body) {
  std::string hex;
  char pair[3];
  for (const char* p = body.c_str(); *p; p++) { snprintf(pair, sizeof(pair), "%02x", (uint8_t)*p); hex += pair; }
  hostEvent("http", std::to_string(code) + ' ' + hex);
}
