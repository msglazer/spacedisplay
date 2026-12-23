// Copy this file to secrets.h (same folder) and set your own password.
// secrets.h is ignored by git; never commit it.
#pragma once

// Needed for Wi-Fi updates of the ESP32 and, through it, the Teensy.
// "" = ESP32 updates need no password and Teensy updates are refused.
const char* OTA_PASSWORD = "change-me";
