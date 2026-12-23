// Web server fed by the test:
//   http <method> <path> <body hex or -> [<name>=<value hex>]...
#pragma once
#include <Arduino.h>
#include <functional>
#include <map>

enum HTTPMethod { HTTP_GET, HTTP_POST, HTTP_OPTIONS };
enum HTTPUploadStatus { UPLOAD_FILE_START, UPLOAD_FILE_WRITE, UPLOAD_FILE_END, UPLOAD_FILE_ABORTED };
struct HTTPUpload {
  HTTPUploadStatus status;
  String           filename;
  size_t           currentSize;
  uint8_t          buf[1436];
};

struct HostRequest {
  HTTPMethod method = HTTP_GET;
  std::string path;
  std::map<std::string, std::string> args;   // "plain" = the body
};
extern std::deque<HostRequest> hostRequests;

class WebServer {
 public:
  using Handler = std::function<void()>;
  explicit WebServer(int) {}
  void on(const char* path, HTTPMethod m, Handler h, Handler = nullptr) { routes[{path, m}] = h; }
  void onNotFound(Handler h) { notFound = h; }
  void begin() {}
  void handleClient();
  bool hasArg(const char* n) { return now.args.count(n); }
  String arg(const char* n) { return hasArg(n) ? now.args[n].c_str() : ""; }
  HTTPMethod method() { return now.method; }
  String uri() { return now.path.c_str(); }
  HTTPUpload& upload() { return up; }
  bool authenticate(const char*, const char*) { return false; }
  void sendHeader(const char*, const char*) {}
  void send(int code, const char* type = "", const String& body = "");

 private:
  std::map<std::pair<std::string, HTTPMethod>, Handler> routes;
  Handler     notFound;
  HostRequest now;
  HTTPUpload  up;
};
