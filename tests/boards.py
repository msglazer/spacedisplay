"""Simulated boards for the tests: the real sketches running as PC programs.
This tests the software only; the hardware around it is not modelled.

Time is simulated in 1 ms steps, so nothing here waits in real time.
"""
import json
import os
import shutil
import struct
import subprocess
import tempfile
import unittest

BUILD = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "build", "tests")

# Segment patterns (bit 0 = A ... bit 6 = G), written out here so that a
# mistake in the sketch's own table shows up.
SEGMENTS = {
    "0": "ABCDEF", "1": "BC", "2": "ABDEG", "3": "ABCDG", "4": "BCFG",
    "5": "ACDFG", "6": "ACDEFG", "7": "ABC", "8": "ABCDEFG", "9": "ABCDFG",
    " ": "", "-": "G",
}
DIGITS = {sum(1 << "ABCDEFG".index(s) for s in on): d for d, on in SEGMENTS.items()}


class Board:
    """One processor. `dir` holds what survives a power cycle."""

    def __init__(self, program, folder, start_ms=0):
        self.dir = folder
        self.program = program
        self.start_ms = start_ms
        self.process = None

    def power_on(self):
        self.process = subprocess.Popen(
            [os.path.join(BUILD, self.program)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            env={**os.environ, "BOARD_DIR": self.dir}, text=True)
        self.now = self.start_ms
        self.events = []         # (name, [arguments]) since the last look
        self.sent = b""          # link bytes not yet taken by the test or the other board
        self.log = ""            # USB console
        self.ended = None        # "restart" once the program has asked for one
        if self.start_ms:
            self.send_command(f"clock {self.start_ms}")

    def power_off(self):
        if self.process:
            self.process.kill()
            self.process.communicate()
            self.process = None

    def send_command(self, text):
        self.process.stdin.write(text + "\n")

    def _read_until(self, wanted):
        self.process.stdin.flush()
        while True:
            line = self.process.stdout.readline()
            if not line:
                if self.ended:
                    return None
                raise AssertionError(f"{self.program} program crashed; its console:\n{self.log}")
            name, *args = line.split()
            if name == "tx":
                self.sent += bytes.fromhex(args[1])
            elif name == "log":
                self.log += bytes.fromhex(args[0]).decode("latin-1") if args else ""
            elif name == "restart":
                self.ended = name
            elif name == wanted:
                return args
            else:
                self.events.append((name, args))

    def run(self, ms):
        """Let `ms` of simulated time pass."""
        self.send_command(f"run {ms}")
        done = self._read_until("ok")
        if done:
            self.now = int(done[0])

    def receive(self, data):
        """Bytes arriving on the link."""
        self.send_command("rx " + data.hex())

    def take_lines(self):
        """Complete lines sent on the link since the last call."""
        whole, newline, self.sent = self.sent.rpartition(b"\n")
        return (whole + newline).decode("ascii").splitlines()


class Teensy(Board):
    # Pins from hardware/pin-map.md: (subtract, add) per group.
    BUTTONS = {1: (45, 32), 2: (43, 41), 3: (26, 44), 4: (42, 40)}
    BOOT_MS = 2600               # 10 startup digits of 250 ms, and a little more

    def __init__(self, folder, start_ms=0):
        super().__init__("teensy", folder, start_ms)
        self.write_file("eeprom.bin", b"\xff" * 4096)

    def write_file(self, name, data):
        with open(os.path.join(self.dir, name), "wb") as f:
            f.write(data)

    def boot(self):
        self.power_on()
        self.run(self.BOOT_MS)

    def ask(self, line):
        """Send one command; returns the lines that come back."""
        self.take_lines()
        self.receive(line.encode() + b"\n")
        self.run(2)
        return self.take_lines()

    def counts(self):
        reply, = self.ask("GET")
        return [int(n) for n in reply.removeprefix("COUNTS ").split()]

    def hold(self, group, *signs):
        for sign in signs:
            self.send_command(f"pin {self.BUTTONS[group][sign == '+']} 0")

    def release(self, group, *signs):
        for sign in signs:
            self.send_command(f"pin {self.BUTTONS[group][sign == '+']} 1")

    def press(self, group, sign, times=1):
        for _ in range(times):
            self.hold(group, sign)
            self.run(30)
            self.release(group, sign)
            self.run(30)

    def display(self):
        """The four groups as shown on the digits, e.g. ["0042", ...]."""
        self.send_command("display")
        segments, = self._read_until("display")
        text = "".join(DIGITS.get(b, "?") for b in bytes.fromhex(segments))
        return [text[i:i + 4] for i in range(0, 16, 4)]

    def saved_counts(self):
        with open(os.path.join(self.dir, "eeprom.bin"), "rb") as f:
            magic, *counts = struct.unpack("<I4h", f.read(12))
        return counts if magic == 0x53504431 else None


class Esp32(Board):
    def __init__(self, folder, start_ms=0):
        super().__init__("esp32", folder, start_ms)

    def boot(self):
        self.power_on()
        self.run(250)

    def request(self, method, path, body=None, **fields):
        """Queue a web request; `response` has the answer once it is there."""
        words = [method, path, body.encode().hex() if body else "-"]
        words += [f"{k}={str(v).encode().hex()}" for k, v in fields.items()]
        self.send_command("http " + " ".join(words))

    def response(self):
        for i, (name, args) in enumerate(self.events):
            if name == "http":
                del self.events[i]
                return int(args[0]), json.loads(bytes.fromhex(args[1]))
        return None


class Link:
    """Both boards, each getting what the other sent 1 ms earlier."""

    def __init__(self, teensy, esp32):
        self.teensy, self.esp32 = teensy, esp32
        self.connected = True
        self.traffic = []        # (from, line)
        self._partial = {"teensy": b"", "esp32": b""}

    def _carry(self, source, target):
        data, source.sent = source.sent, b""
        if not data:
            return
        *lines, self._partial[source.program] = (self._partial[source.program] + data).split(b"\n")
        self.traffic += [(source.program, line.decode("latin-1")) for line in lines]
        if self.connected:
            target.receive(data)

    def run(self, ms):
        for _ in range(ms):
            for board in (self.teensy, self.esp32):
                if not board.ended:
                    board.run(1)
            self._carry(self.teensy, self.esp32)
            self._carry(self.esp32, self.teensy)

    def run_until(self, condition, limit_ms):
        for _ in range(limit_ms):
            result = condition()
            if result:
                return result
            self.run(1)
        raise AssertionError(f"still waiting after {limit_ms} ms")

    def call(self, method, path, body=None, **fields):
        """One web request to the ESP32: (status code, JSON)."""
        self.esp32.request(method, path, body, **fields)
        return self.run_until(self.esp32.response, 1000)


class BoardTest(unittest.TestCase):
    def folder(self):
        folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, folder)
        return folder

    def teensy(self, start_ms=0):
        board = Teensy(self.folder(), start_ms)
        self.addCleanup(board.power_off)
        board.boot()
        return board

    def esp32(self):
        board = Esp32(self.folder())
        self.addCleanup(board.power_off)
        board.boot()
        return board

    def both(self):
        """Both boards, powered up together and already talking."""
        link = Link(Teensy(self.folder()), Esp32(self.folder()))
        for board in (link.teensy, link.esp32):
            self.addCleanup(board.power_off)
            board.power_on()
        link.run(3500)
        return link
