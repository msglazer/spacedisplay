# -fpermissive: the updater casts 32-bit flash addresses, which a PC compiler objects to.
test:
	@mkdir -p ../build
	g++ -std=gnu++17 -fpermissive -w -I. -o ../build/test_teensy test_teensy.cpp
	../build/test_teensy

.PHONY: test
