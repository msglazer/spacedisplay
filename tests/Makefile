# Builds both sketches, unchanged, as Linux programs and runs the tests.
#   make -C tests        (Ubuntu: sudo apt install g++-multilib)
ROOT  := ..
OUT   := $(ROOT)/build/tests
TEENSY := firmware/teensy/SpaceDisplayCode/SpaceDisplayCode.ino
ESP32  := firmware/esp32/SpaceDisplay_ESP32/SpaceDisplay_ESP32.ino
HOST   := $(wildcard host/*) $(wildcard host/esp32/*)

# The library version the ESP32 sketch is pinned to.
JSON_VERSION := $(shell sed -n 's/.*ArduinoJson (\(.*\)).*/\1/p' $(ROOT)/$(dir $(ESP32))sketch.yaml)
JSON := $(OUT)/arduinojson-$(JSON_VERSION)

# 32-bit like the boards, so numbers overflow the same way.
CXXFLAGS := -m32 -std=gnu++17 -g -O1 -Wall -Wno-format-truncation -Wno-maybe-uninitialized -fno-pie -Ihost
LDFLAGS  := -no-pie

test: $(OUT)/teensy $(OUT)/esp32
	python3 -m unittest $(TESTS)

# The sketch is copied so a real secrets.h next to it is never used here.
$(OUT)/%.cpp: $(HOST) Makefile
	@mkdir -p $(OUT)
	{ echo '#include <Arduino.h>'; echo '#line 1 "$(SRC)"'; cat $(ROOT)/$(SRC); } > $@
$(OUT)/teensy_sketch.cpp: SRC := $(TEENSY)
$(OUT)/teensy_sketch.cpp: $(ROOT)/$(TEENSY)
$(OUT)/esp32_sketch.cpp: SRC := $(ESP32)
$(OUT)/esp32_sketch.cpp: $(ROOT)/$(ESP32)

$(OUT)/secrets.h: $(ROOT)/$(dir $(ESP32))secrets.example.h
	@mkdir -p $(OUT)
	cp $< $@

$(JSON)/ArduinoJson.h:
	@mkdir -p $(JSON)
	curl -fsSL --retry 3 -o $@.part https://github.com/bblanchon/ArduinoJson/releases/download/v$(JSON_VERSION)/ArduinoJson-v$(JSON_VERSION).h
	mv $@.part $@

$(OUT)/teensy: $(OUT)/teensy_sketch.cpp
	$(CXX) $(CXXFLAGS) $(LDFLAGS) -Wl,--defsym=_flashimagelen=0 -o $@ $< host/host.cpp host/teensy.cpp

$(OUT)/esp32: $(OUT)/esp32_sketch.cpp $(OUT)/secrets.h $(JSON)/ArduinoJson.h
	$(CXX) $(CXXFLAGS) $(LDFLAGS) -DARDUINOJSON_ENABLE_ARDUINO_STRING=1 -Ihost/esp32 -I$(JSON) -o $@ $< host/host.cpp host/esp32/esp32.cpp

.PHONY: test
