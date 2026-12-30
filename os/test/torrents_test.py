#!/usr/bin/env python3
"""Tries what slows torrents down (os/files/usr/lib/swarmos/torrents) without Transmission, which the test of the image has.

    python3 os/test/torrents_test.py
"""
import importlib.machinery
import importlib.util
import json
import os
import sys
import tempfile
import unittest

PROGRAM = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../files/usr/lib/swarmos/torrents")
sys.dont_write_bytecode = True


def program():
    home = tempfile.mkdtemp()
    os.environ.update(SWARM_TORRENTS_HOME=home + "/config", SWARM_TORRENTS_RUN=home + "/run")
    loader = importlib.machinery.SourceFileLoader("torrents", PROGRAM)
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader("torrents", loader))
    loader.exec_module(module)
    return module


class Transmission:
    """What a Governor needs of it."""

    def __init__(self):
        self.has = {"alt-speed-enabled": False, "alt-speed-down": 70, "alt-speed-up": 7, "speed-limit-down": 100, "speed-limit-down-enabled": False,
                    "speed-limit-up": 500, "speed-limit-up-enabled": True}

    def ask(self, method, **arguments):
        if method == "session-set":
            self.has.update(arguments)
        return dict(self.has)


class Speed(unittest.TestCase):
    def setUp(self):
        self.t, self.app, self.fired, self.said = program(), Transmission(), [], "allow"
        self.governor = self.t.Governor(self.app, lambda: self.said, lambda *f: self.fired.append(f))

    def look(self, said, times=1):
        self.said = said
        for _ in range(times):
            self.governor.look()
        return self.app.has["alt-speed-enabled"], self.app.has["alt-speed-down"], self.app.has["alt-speed-up"]

    def test_slow_under_pressure_and_free_once_it_stays_calm(self):
        self.assertEqual(self.look("allow", 5), (False, 70, 7))
        self.assertEqual(self.look("throttle", 3), (True, 500, 50))
        self.assertEqual(self.look("defer"), (True, 100, 10))
        self.assertEqual(self.look("allow", 2), (True, 100, 10))
        self.assertEqual(self.look("throttle"), (True, 500, 50))
        self.assertEqual(self.look("allow", 2), (True, 500, 50))
        self.assertEqual(self.look("allow"), (False, 70, 7))  # with the person's own slower speeds as they were
        self.assertFalse(os.path.exists(self.t.SLOWED))
        self.assertEqual(self.fired, [("torrent.slow", 0, 0.15), ("torrent.free", 0, 0.15)])

    def test_slower_speeds_that_the_person_changes_meanwhile_stay(self):
        self.look("defer")
        self.app.has["alt-speed-down"] = 30
        self.assertEqual(self.look("defer"), (True, 30, 10))
        self.assertEqual(self.look("throttle"), (True, 30, 10))
        self.assertEqual(self.look("allow", 3), (False, 30, 7))

    def test_it_is_never_faster_than_the_person_allows(self):
        self.app.has.update({"speed-limit-down": 80, "speed-limit-down-enabled": True, "speed-limit-up": 20})
        self.assertEqual(self.look("throttle"), (True, 80, 20))
        self.app.has["speed-limit-up"] = 5  # changed while it is held down
        self.assertEqual(self.look("throttle"), (True, 80, 5))
        self.assertEqual(self.look("allow", 3), (False, 70, 7))

    def test_it_never_stops_anything(self):
        for speeds in self.t.SPEEDS.values():
            self.assertTrue(all(speed > 0 for speed in speeds.values()))

    def test_what_the_person_sets_is_left(self):
        self.app.has["alt-speed-enabled"] = True
        self.assertEqual(self.look("defer", 2), (True, 70, 7))
        self.assertEqual(self.look("allow", 5), (True, 70, 7))
        self.app.has["alt-speed-enabled"] = False
        self.assertEqual(self.look("defer"), (True, 100, 10))
        self.app.has["alt-speed-enabled"] = False  # the person clicks the turtle: the full speed, busy or not
        self.assertEqual(self.look("defer", 4), (False, 70, 7))
        self.look("allow", 3)
        self.assertEqual(self.look("defer"), (True, 100, 10))  # and the next time it is busy, slow again


class Calls(unittest.TestCase):
    def test_a_call_is_known_by_its_lock(self):
        os.environ["SWARM_LINK_RUN"] = tempfile.mkdtemp()
        try:
            t = program()
        finally:
            del os.environ["SWARM_LINK_RUN"]
        self.assertFalse(t.in_call())
        with open(t.CALL, "wb") as held:
            self.assertFalse(t.in_call())
            t.fcntl.flock(held, t.fcntl.LOCK_EX)
            self.assertTrue(t.in_call())
        self.assertFalse(t.in_call())


class Settings(unittest.TestCase):
    def setUp(self):
        self.t = program()

    def now(self):
        with open(self.t.SETTINGS) as file:
            return json.load(file)

    def test_it_starts_with_limits_and_no_door_on_the_network(self):
        self.t.prepare("/somewhere")
        now = self.now()
        for name, value in {"ratio-limit-enabled": True, "ratio-limit": 1.0, "speed-limit-up-enabled": True, "seed-queue-enabled": True, "download-queue-enabled": True,
                            "port-forwarding-enabled": False, "lpd-enabled": False, "download-dir": "/somewhere", "rpc-bind-address": "unix:" + self.t.DOOR}.items():
            self.assertEqual(now[name], value, name)
        self.assertEqual(os.stat(self.t.SETTINGS).st_mode & 0o777, 0o600)
        self.assertEqual(os.stat(self.t.RUN).st_mode & 0o777, 0o700)

    def test_what_the_person_changed_stays_but_the_door(self):
        self.t.keep(self.t.SETTINGS, {"ratio-limit": 3.0, "download-dir": "/mine", "rpc-bind-address": "0.0.0.0", "rpc-enabled": False})
        self.t.prepare("/somewhere")
        self.assertEqual(self.now(), {"ratio-limit": 3.0, "download-dir": "/mine", **self.t.ALWAYS})

    def test_it_does_not_stay_slow_after_it_ended_slow(self):
        self.t.keep(self.t.SETTINGS, {"alt-speed-enabled": True, "alt-speed-down": 100, "alt-speed-up": 10})
        self.t.keep(self.t.SLOWED, {"before": {"alt-speed-down": 70, "alt-speed-up": 7}, "held": {"alt-speed-down": 100, "alt-speed-up": 15}})
        for _ in range(2):
            self.t.prepare("/somewhere")
            self.assertEqual({k: v for k, v in self.now().items() if k.startswith("alt")}, {"alt-speed-enabled": False, "alt-speed-down": 70, "alt-speed-up": 10})  # the second changed by hand

    def test_settings_that_can_not_be_read_are_made_anew(self):
        self.t.keep(self.t.SETTINGS, [])
        self.t.prepare("/somewhere")
        self.assertEqual(self.now()["ratio-limit"], 1.0)

    def test_without_a_yes_nothing_starts(self):
        self.t.PROGRAM = "/nowhere"
        no = lambda *_, **__: type("Done", (), {"returncode": 1})
        self.t.subprocess, real = type("S", (), {"run": staticmethod(no)}), self.t.subprocess
        try:
            self.assertEqual(self.t.main(["magnet:?xt=urn:btih:x"]), 0)
        finally:
            self.t.subprocess = real
        self.assertFalse(os.path.exists(self.t.HOME))


if __name__ == "__main__":
    unittest.main()
