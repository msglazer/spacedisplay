"""Both sketches talking to each other over the serial link, driven through the web API."""
import json
import unittest

from boards import BoardTest


class Counting(BoardTest):
    def test_boards_find_each_other_after_power_up(self):
        link = self.both()
        code, status = link.call("GET", "/api/status")
        self.assertEqual(code, 200)
        self.assertEqual(status["counts"], [0, 0, 0, 0])
        self.assertEqual(status["brightness"], 100)
        teensy = status["teensy"]
        self.assertTrue(teensy["online"])
        self.assertRegex(teensy["version"], r"^\d+\.\d+\.\d+$")
        self.assertIsNotNone(teensy["uptime_s"])

    def test_api_changes_counts_and_the_display(self):
        link = self.both()
        for path, fields, expected in (
                ("set", {"group": 2, "value": 1234}, [0, 1234, 0, 0]),
                ("inc", {"group": 2}, [0, 1235, 0, 0]),
                ("inc", {"group": 4}, [0, 1235, 0, 1]),
                ("dec", {"group": 2}, [0, 1234, 0, 1]),
                ("reset", {"group": 2}, [0, 0, 0, 1]),
                ("set", {"group": 1, "value": 9999}, [9999, 0, 0, 1]),
                ("inc", {"group": 1}, [9999, 0, 0, 1]),        # at the limit
                ("dec", {"group": 3}, [9999, 0, 0, 1])):       # at the limit
            answer = link.call("POST", f"/api/counts/{path}", json.dumps(fields))
            self.assertEqual(answer, (200, {"ok": True, "counts": expected}), (path, fields))
            self.assertEqual(link.teensy.display(), [f"{n:04}" for n in expected])

    def test_values_in_the_address_work_too(self):      # as web/index.html sends them
        link = self.both()
        self.assertEqual(link.call("POST", "/api/counts/set", group=1, value=42)[1]["counts"], [42, 0, 0, 0])
        self.assertEqual(link.call("POST", "/api/counts/inc", group=1)[1]["counts"], [43, 0, 0, 0])

    def test_button_presses_reach_the_api(self):
        link = self.both()
        link.teensy.hold(3, "+")
        link.run(100)
        code, answer = link.call("GET", "/api/counts")
        self.assertEqual((code, answer), (200, {"counts": [0, 0, 1, 0], "teensy_online": True}))

    def test_bad_requests_never_reach_the_teensy(self):
        link = self.both()
        link.traffic.clear()
        group, value = "group must be 1-4", "value must be 0-9999"
        for path, body, error in (
                ("counts/inc", '{}', group),
                ("counts/inc", '{"group":0}', group),
                ("counts/inc", '{"group":5}', group),
                ("counts/inc", '{"group":"x"}', group),
                ("counts/inc", '{"group":1.5}', group),
                ("counts/set", '{"group":1}', value),
                ("counts/set", '{"group":1,"value":-1}', value),
                ("counts/set", '{"group":1,"value":10000}', value),
                ("brightness", '{"value":101}', "value must be 0-100"),
                ("brightness", '{}', "value must be 0-100")):
            self.assertEqual(link.call("POST", "/api/" + path, body),
                             (400, {"ok": False, "error": error}), (path, body))
        code, answer = link.call("POST", "/api/counts/inc", '{"group":')
        self.assertEqual(code, 400)
        self.assertIn("invalid JSON", answer["error"])
        self.assertEqual(link.call("POST", "/api/counts/set", group=1, value="5x")[0], 400)
        self.assertEqual(link.call("GET", "/api/nothing")[0], 404)
        sent = {line for sender, line in link.traffic if sender == "esp32"}
        self.assertLessEqual(sent, {"GET"}, "only the heartbeat")

    def test_brightness(self):
        link = self.both()
        self.assertEqual(link.call("POST", "/api/brightness", '{"value":30}'),
                         (200, {"ok": True, "brightness": 30}))
        self.assertEqual(link.teensy.ask("BRIGHT"), ["BRIGHT 30"])
        self.assertEqual(link.call("GET", "/api/status")[1]["brightness"], 30)

    # Known fault, reported with these tests. The ESP32 takes the next COUNTS line as the
    # answer to its command, even if that line answers the heartbeat GET sent just before.
    # The count does change; only this one answer is out of date.
    # Remove the marker when it is fixed.
    @unittest.expectedFailure
    def test_answer_is_right_just_after_a_heartbeat(self):
        link = self.both()
        link.run_until(lambda: link.traffic[-1] == ("esp32", "GET"), 4000)
        code, answer = link.call("POST", "/api/counts/set", '{"group":1,"value":42}')
        self.assertEqual((code, answer["counts"]), (200, [42, 0, 0, 0]))


class Trouble(BoardTest):
    def test_teensy_missing(self):
        esp32 = self.esp32()
        for method, path, body in (("GET", "/api/counts", None),
                                   ("POST", "/api/counts/inc", '{"group":1}'),
                                   ("POST", "/api/brightness", '{"value":5}')):
            esp32.request(method, path, body)
            esp32.run(400)
            code, answer = esp32.response()
            self.assertEqual((code, answer["ok"]), (503, False), path)
        esp32.request("GET", "/api/status")
        esp32.run(10)
        code, status = esp32.response()
        self.assertEqual(code, 200)
        self.assertFalse(status["teensy"]["online"])
        self.assertIsNone(status["counts"])
        self.assertIsNone(status["brightness"])

    def test_offline_after_eight_silent_seconds_and_back(self):
        link = self.both()
        link.connected = False
        link.run(4000)
        self.assertTrue(link.call("GET", "/api/counts")[1]["teensy_online"])
        link.run(5000)
        self.assertFalse(link.call("GET", "/api/counts")[1]["teensy_online"])
        link.teensy.press(1, "+")                  # works without the ESP32
        link.teensy.sent = b""                     # that report is lost
        link.connected = True
        link.run(3100)
        self.assertEqual(link.call("GET", "/api/counts")[1],
                         {"counts": [1, 0, 0, 0], "teensy_online": True})

    def test_teensy_restart_is_noticed(self):
        link = self.both()
        link.call("POST", "/api/counts/set", '{"group":1,"value":5}')
        link.call("POST", "/api/brightness", '{"value":30}')
        link.run(1100)                             # saved
        link.call("POST", "/api/counts/set", '{"group":1,"value":6}')
        link.teensy.power_off()                    # before 6 is saved
        link.teensy.power_on()
        link.run(3000)
        status = link.call("GET", "/api/status")[1]
        self.assertEqual(status["counts"], [5, 0, 0, 0])
        self.assertEqual(status["brightness"], 30)
        self.assertLess(status["teensy"]["uptime_s"], 5)

    def test_noise_before_ready_does_not_hide_it(self):
        link = self.both()
        link.teensy.power_off()
        link.esp32.receive(b"\xff\x00\xfe")        # power-up noise, no line end
        link.teensy.power_on()
        link.run(3000)
        self.assertIn("Teensy booted", link.esp32.log.split("Teensy -> READY")[-1])

    def test_damaged_counts_are_ignored(self):
        esp32 = self.esp32()
        esp32.receive(b"COUNTS 1 2 3 4\nCOUNTS 9 9\nCOUNTS x\nCOUNTS\n")
        esp32.run(5)
        esp32.request("GET", "/api/counts")
        esp32.run(5)
        self.assertEqual(esp32.response()[1]["counts"], [1, 2, 3, 4])


if __name__ == "__main__":
    unittest.main()
