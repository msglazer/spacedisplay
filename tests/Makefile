# -fpermissive: the updater casts 32-bit flash addresses, which a PC compiler objects to.
# PIN_LED: any free pin, because the real one isn't in the sketch yet.
test:
	@mkdir -p ../build
	g++ -std=gnu++17 -fpermissive -w -DPIN_LED=20 -I. -o ../build/test_teensy test_teensy.cpp
	../build/test_teensy

.PHONY: test
