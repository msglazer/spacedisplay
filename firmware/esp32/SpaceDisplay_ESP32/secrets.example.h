// Copy this file to secrets.h (same folder) and set your own passwords.
// secrets.h is ignored by git; never commit it.
#pragma once

// Needed for Wi-Fi updates of the ESP32 and, through it, the Teensy.
// "" = ESP32 updates need no password and Teensy updates are refused.
const char* OTA_PASSWORD = "change-me";

// For the Wi-Fi setup hotspot, 8 to 63 characters. Empty here, so that the sketch doesn't
// compile until you choose one. Anyone who has it can also install
// firmware on the ESP32 while the hotspot is open.
const char PORTAL_PASSWORD[] = "";
