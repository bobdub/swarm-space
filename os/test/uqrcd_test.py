#!/usr/bin/env python3
"""Tries the manifold of SwarmOS (os/files/usr/lib/swarmos/uqrcd) and its client (os/files/usr/bin/uqrc) without an image.

    python3 os/test/uqrcd_test.py
"""
import importlib.machinery
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
DAEMON = os.path.join(HERE, "../files/usr/lib/swarmos/uqrcd")
CLIENT = os.path.join(HERE, "../files/usr/bin/uqrc")
sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader("uqrcd", DAEMON)
u = importlib.util.module_from_spec(importlib.util.spec_from_loader("uqrcd", loader))
loader.exec_module(u)


class Clock:
    def __init__(self):
        self.at = 0.0

    def __call__(self):
        return self.at


def manifold():
    clock = Clock()
    return u.Manifold(now=clock), clock


def run(m, clock, seconds, levels=None, fire=None):
    """Lets time pass: four steps a second, the pressures read once a second."""
    for tick in range(int(seconds * 4)):
        clock.at += u.TICK_SECONDS
        if tick % 4 == 0:
            for name in ("cpu", "memory", "heat", "battery", "drive"):
                m.sense(name, (levels or {}).get(name, 0.0))
            if fire:
                fire(tick // 4)
        u.step(m.field)


class TheField(unittest.TestCase):
    def test_it_is_the_field_of_the_app(self):
        # What src/lib/uqrc/field.ts gives for the same bumps and pin (bun, 29 December 2026), to its float32.
        f = u.Field()
        u.inject(f, 10, 0.3, 0)
        u.inject(f, 40, 0.5, 1)
        u.inject(f, 250, -0.4, 2)
        f.pins[(2, 100)] = 1
        f.axes[2][100] = 1
        found = []
        for i in range(1, 201):
            u.step(f)
            if i in (1, 10, 50, 200):
                found.append(u.q_score(f))
        for mine, theirs in zip(found, [0.10424427514355487, 0.09489581615931565, 0.06922258541809269, 0.03987517198096709]):
            self.assertAlmostEqual(mine, theirs, places=6)
        self.assertAlmostEqual(f.axes[0][10], 0.24881313741207123, places=6)
        self.assertAlmostEqual(f.axes[2][100], 0.9987137317657471, places=6)

    def test_a_name_has_the_place_textSites_gives_it(self):
        self.assertEqual([u.site_of(n) for n in ("app.open.krita", "pressure.cpu", "window.focus")], [48, 84, 33])

    def test_nothing_leaves_its_bounds(self):
        m, clock = manifold()
        for i in range(20000):
            clock.at += 0.01
            m.fire(f"app.open.{i % 7}", i % 3, 1.0)
            if i % 25 == 0:
                u.step(m.field)
        self.assertTrue(all(abs(v) <= u.BOUND for axis in m.field.axes for v in axis))
        self.assertLessEqual(abs(m.field.axes[0][u.site_of("app.open.0")]), u.FIRE_CEILING + 1.0)
        self.assertLessEqual(len(m.synapses), u.MAX_SYNAPSES)


class TheGate(unittest.TestCase):
    def test_a_calm_computer_is_allowed(self):
        m, clock = manifold()
        run(m, clock, 60)
        self.assertEqual(m.gate("snaps.restore")["gate"], "allow")

    def test_what_happens_on_the_desktop_is_not_pressure(self):
        m, clock = manifold()
        run(m, clock, 180, fire=lambda second: [m.fire(f"focus.app{second % 9}", 0, 0.15), m.fire("app.open.krita", 0, 0.3)])
        answer = m.gate("snaps.restore")
        self.assertEqual(answer["gate"], "allow")
        self.assertEqual(answer["context"], 0)
        self.assertGreater(answer["q"], 0)

    def test_a_new_pressure_is_felt_by_the_lattice(self):
        m, clock = manifold()
        run(m, clock, 30)
        run(m, clock, 10, {"memory": 0.6})
        self.assertIn(m.gate("snaps.restore")["field"], ("throttle", "defer"))

    def test_a_severe_pressure_defers_however_long_it_lasts(self):
        # The lattice gets used to it: this is why the plain rule stands beside it.
        m, clock = manifold()
        run(m, clock, 3600, {"cpu": 1.0})
        answer = m.gate("snaps.restore")
        self.assertNotEqual(answer["field"], "defer")
        self.assertEqual(answer["rule"], "defer")
        self.assertEqual(answer["gate"], "defer")

    def test_it_is_never_laxer_than_the_plain_rule(self):
        for levels in ({"cpu": 0.5}, {"heat": 0.85}, {"cpu": 0.4, "memory": 0.4}, {"drive": 1.0, "battery": 0.6}):
            for seconds in (5, 120, 1200):
                m, clock = manifold()
                run(m, clock, seconds, levels)
                answer = m.gate("x")
                self.assertGreaterEqual(u.ORDER[answer["gate"]], u.ORDER[answer["rule"]], (levels, seconds))

    def test_it_counts_how_often_the_two_agree(self):
        m, clock = manifold()
        run(m, clock, 30)
        m.gate("x")
        run(m, clock, 3600, {"cpu": 1.0})
        m.gate("x")
        self.assertEqual((m.gates["asked"], m.gates["agree"]), (2, 1))


class TheSynapses(unittest.TestCase):
    def test_those_that_fire_together_are_linked(self):
        m, clock = manifold()
        for _ in range(5):
            m.fire("app.open.krita")
            clock.at += 0.5
            m.fire("focus.krita")
            clock.at += 30
            m.fire("update.check")
            clock.at += 30
        links = {(l["a"], l["b"]): l["weight"] for l in m.state()["links"]}
        self.assertGreater(links[("app.open.krita", "focus.krita")], 3)
        self.assertNotIn(("app.open.krita", "update.check"), links)

    def test_the_graph_costs_the_same_however_many_synapses_there_are(self):
        m, clock = manifold()
        for i in range(u.MAX_SYNAPSES + 50):
            clock.at += 1
            m.fire(f"app.open.{i}", i % 3, 0.3)
        self.assertEqual(len(m.synapses), u.MAX_SYNAPSES)
        site = next(iter(m.synapses.values()))["site"]
        one = u.heat_at(m.field, site)
        # Counted, not timed: the work for the graph must not grow with the synapses, whatever the machine.
        real, calls = u.commutator, []
        u.commutator = lambda *a: calls.append(1) or real(*a)
        try:
            state = m.state()
            many = len(calls)
            calls.clear()
            manifold()[0].state()
            few = len(calls)
        finally:
            u.commutator = real
        self.assertEqual(many, few)
        self.assertLessEqual(many, 9)
        self.assertAlmostEqual(next(s["heat"] for s in state["synapses"] if s["site"] == site), one)

    def test_one_process_cannot_flood_it(self):
        m, clock = manifold()
        taken = sum(m.call({"op": "fire", "id": "noise"}, 1000, 77).get("ok") is True for _ in range(1000))
        self.assertLessEqual(taken, u.BURST)
        self.assertEqual(m.dropped, 1000 - taken)
        self.assertTrue(m.call({"op": "fire", "id": "other"}, 1000, 78)["ok"])
        clock.at += 2
        self.assertTrue(m.call({"op": "fire", "id": "noise"}, 1000, 77)["ok"])

    def test_only_root_holds_a_place_still(self):
        m, _ = manifold()
        self.assertEqual(m.call({"op": "pin", "id": "drive.open", "axis": 1, "value": 0}, 1000, 5), {"error": "root"})
        self.assertEqual(m.call({"op": "unpin", "id": "drive.open", "axis": 1}, 1000, 5), {"error": "root"})
        self.assertTrue(m.call({"op": "pin", "id": "drive.open", "axis": 1, "value": 0}, 0, 5)["ok"])
        self.assertTrue(any(s["id"] == "drive.open" and s["pinned"] for s in m.state()["synapses"]))

    def test_a_place_is_let_go_even_when_its_synapse_was_forgotten(self):
        m, clock = manifold()
        m.call({"op": "pin", "id": "held.once", "axis": 1, "value": 1}, 0, 5)
        for i in range(u.MAX_SYNAPSES):
            clock.at += 1
            m.fire(f"other.{i}")
        self.assertNotIn("held.once", m.synapses)
        self.assertTrue(m.call({"op": "unpin", "id": "held.once", "axis": 1}, 0, 5)["ok"])
        self.assertNotIn((1, u.site_of("held.once")), m.field.pins)

    def test_nobody_speaks_for_the_computers_own_pressures(self):
        m, clock = manifold()
        run(m, clock, 5, {"cpu": 1.0})
        for uid in (0, 1000):
            self.assertIn("error", m.call({"op": "fire", "id": "pressure.cpu", "axis": 1, "amp": -1}, uid, 5))
            self.assertIn("error", m.call({"op": "unpin", "id": "pressure.cpu", "axis": 1}, uid, 5))
        self.assertEqual(m.gate("x")["gate"], "defer")

    def test_two_pressures_in_one_place_show_the_worse(self):
        # pressure.cpu and pressure.heat hash to the same place. A cool sensor must not hide a busy processor.
        self.assertEqual(u.site_of("pressure.cpu"), u.site_of("pressure.heat"))
        for levels in ({"cpu": 1.0}, {"heat": 1.0}):
            m, clock = manifold()
            run(m, clock, 30)
            run(m, clock, 5, levels)
            self.assertEqual(m.gate("x")["field"], "defer", levels)
            self.assertGreater(m.field.axes[1][u.site_of("pressure.cpu")], 0.95)

    def test_root_holds_no_place_of_a_pressure(self):
        m, clock = manifold()
        run(m, clock, 5, {"cpu": 1.0})
        twin = next(n for n in (f"fact.{i}" for i in range(100000)) if u.site_of(n) == u.site_of("pressure.cpu"))
        self.assertEqual(m.call({"op": "pin", "id": twin, "axis": 1, "value": 0}, 0, 5), {"error": "taken"})
        m.call({"op": "unpin", "id": twin, "axis": 1}, 0, 5)
        self.assertEqual(m.field.pins[(1, u.site_of("pressure.cpu"))], 1.0)
        self.assertTrue(m.call({"op": "pin", "id": twin, "axis": 0, "value": 0}, 0, 5)["ok"])

    def test_it_holds_what_the_system_knows_while_it_is_so(self):
        m, clock = manifold()
        m.know({"system.started": True, "drive.open": True, "drive.password": False})
        pinned = {s["id"] for s in m.state()["synapses"] if s["pinned"]}
        self.assertEqual(pinned, {"system.started", "drive.open"})
        self.assertEqual(m.call({"op": "unpin", "id": "system.started", "axis": 1}, 1000, 5), {"error": "root"})
        m.know({"system.started": True, "drive.open": False, "drive.password": False})
        self.assertEqual({s["id"] for s in m.state()["synapses"] if s["pinned"]}, {"system.started"})
        run(m, clock, 30)
        self.assertEqual(m.gate("x")["gate"], "allow")

    def test_what_makes_no_sense_is_refused(self):
        m, _ = manifold()
        for request in ({}, {"op": "fire"}, {"op": "fire", "id": "A B"}, {"op": "fire", "id": "x" * 65}, {"op": "fire", "id": "x", "axis": 3}, {"op": "fire", "id": "x", "axis": 1.0}, {"op": "fire", "id": "x", "axis": True}, {"op": "gate", "id": "x", "axis": "1"},
                        {"op": "fire", "id": "x", "amp": "1"}, {"op": "fire", "id": "x", "amp": float("nan")}, {"op": "fire", "id": "x", "amp": True},
                        {"op": "run", "id": "x"}, {"op": "pin", "id": "x", "value": float("inf")}):
            self.assertIn("error", m.call(request, 0, 5), request)
        self.assertEqual(len(m.synapses), 0)


class TheDoor(unittest.TestCase):
    """The daemon and its client, as two programs over a real socket."""

    def setUp(self):
        self.folder = tempfile.mkdtemp()
        self.door = os.path.join(self.folder, "manifold.sock")
        self.daemon = subprocess.Popen([sys.executable, DAEMON, self.door])
        until = time.monotonic() + 20
        while not os.path.exists(self.door) and time.monotonic() < until:
            time.sleep(0.05)
        self.assertTrue(os.path.exists(self.door))

    def tearDown(self):
        self.daemon.kill()
        self.daemon.wait()

    def uqrc(self, *words):
        return subprocess.run([sys.executable, CLIENT, *words], env={**os.environ, "UQRC_DOOR": self.door}, capture_output=True, text=True, timeout=60)

    def test_a_part_of_the_system_speaks_to_it(self):
        self.assertEqual(self.uqrc("fire", "update.check").returncode, 0)
        self.assertEqual(self.uqrc("gate", "snaps.restore").stdout.strip() in ("allow", "throttle", "defer"), True)
        state = json.loads(self.uqrc("state").stdout)
        self.assertEqual([s["fires"] for s in state["synapses"] if s["id"] == "update.check"], [1])
        self.assertTrue(any(s["id"].startswith("pressure.") for s in state["synapses"]))
        shown = self.uqrc("show").stdout
        self.assertIn("Q_Score", shown)
        self.assertIn("update.check", shown)
        # Root alone may pin, and the daemon knows who asks from the kernel.
        self.assertEqual(self.uqrc("pin", "drive.open").returncode, 0 if os.getuid() == 0 else 1)

    def test_it_steps_four_times_a_second(self):
        first = json.loads(self.uqrc("state").stdout)["ticks"]
        began = time.monotonic()
        steps = 0
        while steps < 4 and time.monotonic() - began < 120:  # waits for the steps, not for a time
            time.sleep(0.2)
            steps = json.loads(self.uqrc("state").stdout)["ticks"] - first
        passed = time.monotonic() - began
        self.assertGreaterEqual(steps, 4)
        self.assertLessEqual(steps, passed * 4 + 5)

    def test_nonsense_on_the_wire_does_not_stop_it(self):
        import socket
        for junk in (b"\x00\xff\n", b"[1,2]\n", b'{"op":"fire","id":"x","axis":1.0}\n', b'{"op":"fire","id":"x","amp":1' + b"0" * 400 + b"}\n", b'{"op":"pin","id":{},"value":[]}\n', b"{" * 5000, b'{"op":"fire","id":"x"}' * 100 + b"\n", b""):
            with socket.socket(socket.AF_UNIX) as link:
                link.connect(self.door)
                try:
                    link.sendall(junk)
                except OSError:
                    pass
        self.assertIsNone(self.daemon.poll())
        self.assertEqual(self.uqrc("fire", "still.there").returncode, 0)
        self.assertIn("still.there", self.uqrc("show").stdout)

    def test_everything_goes_on_without_it(self):
        self.daemon.kill()
        self.daemon.wait()
        began = time.monotonic()
        self.assertEqual(self.uqrc("fire", "update.check").returncode, 0)
        self.assertEqual(self.uqrc("gate", "snaps.restore").stdout.strip(), "allow")
        self.assertEqual(self.uqrc("wait", "snaps.restore", "600").returncode, 0)
        self.assertLess(time.monotonic() - began, 30)
        self.assertIn("not running", self.uqrc("show").stdout)


class TheDiagnosis(unittest.TestCase):
    """swarm-UQRC: what the computer is under and which programs cause it, without sudo and without the manifold."""

    def setUp(self):
        os.environ["UQRC_DAEMON"] = DAEMON
        os.environ["UQRC_DOOR"] = os.path.join(tempfile.mkdtemp(), "nobody-there")
        loader = importlib.machinery.SourceFileLoader("swarm_uqrc", os.path.join(HERE, "../files/usr/bin/swarm-UQRC"))
        self.d = importlib.util.module_from_spec(importlib.util.spec_from_loader("swarm_uqrc", loader))
        loader.exec_module(self.d)
        self.d.SECONDS = 0.5

    def test_it_names_the_program_that_works_the_most(self):
        # Two looks at made-up programs, a second apart at 100 ticks a second: nothing here depends on the machine.
        before = {"10": ("krita", 1000, 800 << 20), "11": ("krita", 50, 100 << 20), "20": ("lxterminal", 5, 20 << 20), "30": ("gone", 9, 1 << 20)}
        after = {"10": ("krita", 1090, 800 << 20), "11": ("krita", 55, 100 << 20), "20": ("lxterminal", 5, 20 << 20), "40": ("new", 70, 5 << 20),
                 "99": ("swarm-UQRC", 500, 9 << 20)}
        apps = {a["name"]: a for a in self.d.usage(before, after, 1.0, 100, self="99")}
        self.assertEqual(sorted(apps), ["krita", "lxterminal", "new"])
        self.assertEqual((apps["krita"]["processes"], round(apps["krita"]["cpu"]), apps["krita"]["memory"]), (2, 95, 900 << 20))
        self.assertEqual(apps["new"]["cpu"], 0)  # seen once, so nothing is known of its work
        self.d.measure = lambda: list(apps.values())
        self.d.manifold.pressures = lambda: {"cpu": 0.9, "memory": 0.1}
        found = self.d.diagnose()
        self.assertEqual(found["stress"], "severe")
        self.assertEqual([c["pressure"] for c in found["causes"]], ["cpu"])
        self.assertIn("krita (95% of a processor)", found["causes"][0]["text"])
        self.assertNotIn("lxterminal", found["causes"][0]["text"])
        self.assertEqual(found["applications"][0]["name"], "krita")
        self.assertIsNone(found["manifold"])
        shown = self.d.report(found)
        self.assertIn("Stress: severe", shown)
        self.assertIn("not running", shown)

    def test_it_says_who_holds_the_memory(self):
        self.d.measure = lambda: [{"name": "blender", "processes": 1, "cpu": 2.0, "memory": 3 << 30}, {"name": "sh", "processes": 4, "cpu": 0.0, "memory": 1 << 20}]
        self.d.manifold.pressures = lambda: {"cpu": 0.0, "memory": 0.6}
        found = self.d.diagnose()
        self.assertEqual(found["stress"], "raised")
        self.assertIn("blender (3.0 GB)", found["causes"][0]["text"])

    def test_it_reads_the_programs_of_this_computer(self):
        mine = self.d.programs()[str(os.getpid())]
        self.assertIn("python", mine[0])
        self.assertGreater(mine[2], 0)

    def test_a_calm_computer_has_no_cause(self):
        self.d.manifold.pressures = lambda: {"cpu": 0.0, "memory": 0.1, "drive": 0.0}
        found = self.d.diagnose()
        self.assertEqual((found["stress"], found["causes"]), ("calm", []))
        self.assertTrue(found["applications"])
        json.dumps(found)

    def test_it_reads_the_manifold_when_it_is_there(self):
        door = os.path.join(tempfile.mkdtemp(), "manifold.sock")
        daemon = subprocess.Popen([sys.executable, DAEMON, door])
        try:
            until = time.monotonic() + 20
            while not os.path.exists(door) and time.monotonic() < until:
                time.sleep(0.05)
            out = subprocess.run([sys.executable, os.path.join(HERE, "../files/usr/bin/swarm-UQRC"), "--json"], capture_output=True, text=True,
                                 env={**os.environ, "UQRC_DOOR": door, "UQRC_DAEMON": DAEMON}, timeout=60)
        finally:
            daemon.kill()
            daemon.wait()
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn(json.loads(out.stdout)["manifold"]["rule"], ("allow", "throttle", "defer"))

    def test_it_waits_for_a_manifold_that_answers_slowly(self):
        import socket
        import threading
        self.d.client.DOOR = os.path.join(tempfile.mkdtemp(), "manifold.sock")
        state = {"q": 0.1, "context": 0.0, "field": "allow", "rule": "defer", "gates": {}, "synapses": []}

        def answer():
            link, _ = door.accept()
            with link:
                link.recv(65536)
                time.sleep(1)
                try:
                    link.sendall(json.dumps(state).encode() + b"\n")
                except OSError:
                    pass  # nobody waited
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as door:
            door.bind(self.d.client.DOOR)
            door.listen(1)
            slow = threading.Thread(target=answer)
            slow.start()
            found = self.d.diagnose()
            slow.join()
        self.assertEqual(found["manifold"]["rule"], "defer")


if __name__ == "__main__":
    unittest.main()
