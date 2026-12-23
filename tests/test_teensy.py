"""Teensy sketch on its own: counts, buttons, resets, saving, serial commands.

Expected behaviour comes from the sketch header and docs/serial-protocol.md.
"""
import unittest

from boards import BoardTest


class Counts(BoardTest):
    def test_first_start_shows_zeros_and_announces_itself(self):
        t = self.teensy()
        self.assertEqual(t.take_lines(), ["", "READY", "COUNTS 0 0 0 0"])
        self.assertEqual(t.display(), ["0000"] * 4)

    def test_startup_counts_every_digit_up(self):
        t = self.teensy()
        t.power_off()
        t.power_on()
        t.run(100)
        for digit in "0123456789":
            self.assertEqual(t.display(), [digit * 4] * 4)
            t.run(250)

    def test_each_button_changes_only_its_own_group(self):
        t = self.teensy()
        for group in range(1, 5):
            t.ask(f"SET {group} 10")
        expected = [10] * 4
        for group in range(1, 5):
            for sign, change in (("+", 3), ("-", 2)):
                t.press(group, sign, change)
                expected[group - 1] += change if sign == "+" else -change
                self.assertEqual(t.counts(), expected, f"group {group} {sign}")
                self.assertEqual(t.display(), [f"{n:04}" for n in expected])

    def test_every_digit_place(self):
        t = self.teensy()
        for group, value in enumerate((1234, 5678, 9012, 3456), start=1):
            t.ask(f"SET {group} {value}")
        self.assertEqual(t.display(), ["1234", "5678", "9012", "3456"])

    def test_carry_and_borrow(self):
        t = self.teensy()
        t.ask("SET 1 999")
        t.press(1, "+")
        self.assertEqual(t.display()[0], "1000")
        t.press(1, "-")
        self.assertEqual(t.display()[0], "0999")

    def test_buttons_stop_at_both_limits(self):
        t = self.teensy()
        for group in range(1, 5):
            t.take_lines()
            t.press(group, "-", 2)
            self.assertEqual(t.take_lines(), [], "nothing changed, so nothing to report")
            t.ask(f"SET {group} 9998")
            t.press(group, "+", 3)
            self.assertEqual(t.counts()[group - 1], 9999)
            self.assertEqual(t.display()[group - 1], "9999")
            t.press(group, "-")
            self.assertEqual(t.counts()[group - 1], 9998)
            t.ask(f"SET {group} 0")

    def test_contact_bounce_counts_once(self):
        t = self.teensy()
        for _ in range(5):              # chatter shorter than the 20 ms debounce
            t.hold(1, "+")
            t.run(5)
            t.release(1, "+")
            t.run(5)
        self.assertEqual(t.counts()[0], 0)
        t.hold(1, "+")
        t.run(1000)                     # holding does not repeat
        self.assertEqual(t.counts()[0], 1)

    def test_button_held_at_power_up_is_not_a_press(self):
        t = self.teensy()
        t.power_off()
        t.power_on()
        t.hold(1, "+")
        t.run(t.BOOT_MS + 100)
        self.assertEqual(t.counts()[0], 0)


class Resets(BoardTest):
    def reset_group(self, t, group):
        t.hold(group, "-", "+")
        t.run(5100)

    def test_holding_both_buttons_resets_only_that_group(self):
        for group in range(1, 5):
            t = self.teensy()
            for g in range(1, 5):
                t.ask(f"SET {g} 50")
            self.reset_group(t, group)
            expected = [0 if g == group else 50 for g in range(1, 5)]
            self.assertEqual(t.counts(), expected)
            self.assertEqual(t.display(), [f"{n:04}" for n in expected])

    def test_needs_the_full_five_seconds(self):
        t = self.teensy()
        t.ask("SET 1 50")
        t.hold(1, "+")
        t.run(100)
        t.hold(1, "-")
        t.run(4950)
        self.assertEqual(t.counts()[0], 51, "first button counts, second doesn't")
        t.release(1, "-", "+")
        t.run(5000)
        self.assertEqual(t.counts()[0], 51)

        t.hold(1, "-", "+")
        t.run(5050)
        self.assertEqual(t.counts()[0], 0)

    def test_both_buttons_must_be_released_before_the_next_reset(self):
        t = self.teensy()
        self.reset_group(t, 1)
        t.ask("SET 1 50")
        t.run(6000)                     # still held
        self.assertEqual(t.counts()[0], 50)
        t.release(1, "-")
        t.run(50)
        self.reset_group(t, 1)          # "+" was never released
        self.assertEqual(t.counts()[0], 50)
        t.release(1, "-", "+")
        t.run(50)
        self.reset_group(t, 1)
        self.assertEqual(t.counts()[0], 0)

    def test_pair_held_through_power_up_does_not_reset(self):
        t = self.teensy()
        t.ask("SET 1 50")
        t.run(1100)
        t.power_off()
        t.power_on()
        t.hold(1, "-", "+")
        t.run(t.BOOT_MS + 6000)
        self.assertEqual(t.counts()[0], 50)

    def test_buttons_of_different_groups_do_not_reset(self):
        t = self.teensy()
        t.ask("SET 1 50")
        t.ask("SET 2 50")
        t.hold(1, "+")
        t.hold(2, "-")
        t.run(6000)
        self.assertEqual(t.counts(), [51, 49, 0, 0])

    def test_reset_is_saved_at_once(self):
        t = self.teensy()
        t.ask("SET 1 50")
        t.run(1100)
        t.hold(1, "-", "+")
        t.run(5030)
        self.assertEqual(t.saved_counts(), [0, 0, 0, 0])
        t.release(1, "-", "+")

        t.ask("SET 2 60")
        t.run(1100)
        t.ask("RESET 2")
        self.assertEqual(t.saved_counts(), [0, 0, 0, 0])


class Saving(BoardTest):
    def restart(self, t):
        t.power_off()
        t.boot()

    def test_counts_survive_a_power_cut(self):
        t = self.teensy()
        for group, value in enumerate((1, 9999, 0, 1234), start=1):
            t.ask(f"SET {group} {value}")
        t.run(1100)
        self.restart(t)
        self.assertEqual(t.take_lines()[-1], "COUNTS 1 9999 0 1234")
        self.assertEqual(t.display(), ["0001", "9999", "0000", "1234"])

    def test_saves_one_second_after_the_last_change(self):
        t = self.teensy()
        for _ in range(4):
            t.ask("INC 1")
            t.run(900)
            self.assertEqual(t.saved_counts()[0], 0, "still being changed")
        t.run(150)
        self.assertEqual(t.saved_counts()[0], 4)

    def test_change_just_before_a_power_cut_is_lost(self):
        t = self.teensy()
        t.ask("SET 1 7")
        t.run(500)
        self.restart(t)
        self.assertEqual(t.counts()[0], 0)

    def test_damaged_saved_counts_start_at_zero(self):
        for data in (b"\0" * 12,
                     bytes.fromhex("31445053" "0100" "1027" "0000" "0000"),    # 10000
                     bytes.fromhex("31445053" "0100" "ffff" "0000" "0000")):   # -1
            t = self.teensy()
            t.power_off()
            t.write_file("eeprom.bin", data.ljust(4096, b"\xff"))
            t.boot()
            self.assertEqual(t.counts(), [0, 0, 0, 0])
            self.assertEqual(t.saved_counts(), [0, 0, 0, 0])

    def test_saving_works_when_the_clock_wraps(self):
        t = self.teensy(start_ms=2**32 - 3000)      # millis() wraps after 49.7 days
        t.ask("SET 1 5")
        t.run(600)
        self.assertLess(t.now, 1000)
        self.assertEqual(t.saved_counts()[0], 0)
        t.run(600)
        self.assertEqual(t.saved_counts()[0], 5)

    def test_reset_works_when_the_clock_wraps(self):
        t = self.teensy(start_ms=2**32 - 5000)
        t.ask("SET 1 50")
        t.hold(1, "-", "+")
        t.run(4900)
        self.assertNotEqual(t.counts()[0], 0)
        t.run(200)
        self.assertEqual(t.counts()[0], 0)


class SerialCommands(BoardTest):
    def test_replies(self):
        t = self.teensy()
        for command, reply in (
                ("PING", "PONG"),
                ("GET", "COUNTS 0 0 0 0"),
                ("SET 2 1234", "COUNTS 0 1234 0 0"),
                ("INC 2", "COUNTS 0 1235 0 0"),
                ("DEC 2", "COUNTS 0 1234 0 0"),
                ("RESET 2", "COUNTS 0 0 0 0"),
                ("BRIGHT", "BRIGHT 100"),
                ("BRIGHT 60", "BRIGHT 60"),
                ("UPTIME", "UPTIME 2"),
                ("GET\r", "COUNTS 0 0 0 0")):
            self.assertEqual(t.ask(command), [reply], command)

    def test_one_reply_even_when_nothing_changes(self):
        t = self.teensy()
        self.assertEqual(t.ask("DEC 1"), ["COUNTS 0 0 0 0"])
        self.assertEqual(t.ask("RESET 1"), ["COUNTS 0 0 0 0"])
        self.assertEqual(t.ask("SET 1 0"), ["COUNTS 0 0 0 0"])
        t.ask("SET 1 9999")
        self.assertEqual(t.ask("INC 1"), ["COUNTS 9999 0 0 0"])

    def test_invalid_commands_get_one_error_and_change_nothing(self):
        t = self.teensy()
        t.ask("SET 1 5")
        group, value = "ERR group must be 1-4", "ERR value must be 0-9999"
        for command, reply in (
                ("HELLO", "ERR unknown command"),
                ("get", "ERR unknown command"),
                ("INC", group), ("INC 0", group), ("INC 5", group), ("INC -1", group),
                ("INC 1x", group), ("INC x", group), ("INC 257", group),
                ("INC 4294967297", group),
                ("SET 0 1", group), ("SET 5 1", group),
                ("SET 1", value), ("SET 1 -1", value), ("SET 1 10000", value),
                ("SET 1 x", value), ("SET 1 5x", value), ("SET 1 4294967296", value),
                ("BRIGHT -1", "ERR brightness must be 0-100"),
                ("BRIGHT 101", "ERR brightness must be 0-100"),
                ("BRIGHT x", "ERR brightness must be 0-100")):
            self.assertEqual(t.ask(command), [reply], command)
        self.assertEqual(t.counts(), [5, 0, 0, 0])
        self.assertEqual(t.ask("BRIGHT"), ["BRIGHT 100"])

    def test_line_too_long_is_refused_and_the_next_one_works(self):
        t = self.teensy()
        self.assertEqual(t.ask("SET 1 " + "0" * 2000 + "7"), ["ERR line too long"])
        self.assertEqual(t.ask("SET 1 7"), ["COUNTS 7 0 0 0"])

    def test_command_arriving_in_pieces(self):
        t = self.teensy()
        t.take_lines()
        for piece in (b"SE", b"T 3 4", b"2"):
            t.receive(piece)
            t.run(50)
            self.assertEqual(t.take_lines(), [])
        t.receive(b"\nINC 3\nGET\n")
        t.run(2)
        self.assertEqual(t.take_lines(), ["COUNTS 0 0 42 0"] + ["COUNTS 0 0 43 0"] * 2)

    def test_every_button_change_is_reported_once(self):
        t = self.teensy()
        t.take_lines()
        t.press(3, "+", 2)
        t.press(3, "-")
        self.assertEqual(t.take_lines(), ["COUNTS 0 0 1 0", "COUNTS 0 0 2 0", "COUNTS 0 0 1 0"])

    def test_uptime_is_sent_every_minute(self):
        t = self.teensy()
        t.take_lines()
        t.run(180_000)
        self.assertEqual(t.take_lines(), ["UPTIME 60", "UPTIME 120", "UPTIME 180"])

    def test_uptime_keeps_counting_when_the_clock_wraps(self):
        t = self.teensy(start_ms=2**32 - 10_000)
        before = int(t.ask("UPTIME")[0].split()[1])
        t.run(20_000)
        self.assertLess(t.now, 20_000)
        self.assertEqual(t.ask("UPTIME"), [f"UPTIME {before + 20}"])


class Brightness(BoardTest):
    def test_saved_after_a_second(self):
        t = self.teensy()
        t.ask("BRIGHT 30")
        t.run(1100)
        t.power_off()
        t.boot()
        self.assertEqual(t.ask("BRIGHT"), ["BRIGHT 30"])

    def test_off_is_not_kept_over_a_power_cycle(self):
        t = self.teensy()
        t.ask("BRIGHT 30")
        t.run(1100)
        t.ask("BRIGHT 0")
        t.run(1100)
        t.press(1, "+")
        self.assertEqual(t.counts()[0], 1, "buttons still count while dark")
        t.power_off()
        t.boot()
        self.assertEqual(t.ask("BRIGHT"), ["BRIGHT 30"])


    # Known fault, reported with these tests: the header says power-up restores the last
    # non-zero brightness, but one that was set less than a second before "off" is not saved.
    # Remove the marker when it is fixed.
    @unittest.expectedFailure
    def test_last_brightness_before_a_quick_off_is_kept(self):
        t = self.teensy()
        t.ask("BRIGHT 30")
        t.run(500)
        t.ask("BRIGHT 0")
        t.run(1100)
        t.power_off()
        t.boot()
        self.assertEqual(t.ask("BRIGHT"), ["BRIGHT 30"])


if __name__ == "__main__":
    unittest.main()
