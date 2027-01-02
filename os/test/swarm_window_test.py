#!/usr/bin/env python3
"""Tries how SWARM's window of SwarmOS (os/files/usr/lib/swarmos/swarm-window) speaks with the engine, with a made-up one, and its words.

    python3 os/test/swarm_window_test.py
"""
import importlib.machinery
import importlib.util
import json
import pathlib
import socket
import sys
import tempfile
import threading
import unittest

PROGRAM = pathlib.Path(__file__).resolve().parents[1] / "files/usr/lib/swarmos/swarm-window"
sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader("swarm_window", str(PROGRAM))
window = importlib.util.module_from_spec(importlib.util.spec_from_loader("swarm_window", loader))
loader.exec_module(window)


class Door(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        window.DOOR = f"{folder.name}/door"

    def answer(self, said):
        """An engine that answers once, in two parts."""
        heard, door = [], socket.socket(socket.AF_UNIX)
        self.addCleanup(door.close)
        door.bind(window.DOOR)
        door.listen()

        def serve():
            line, _ = door.accept()
            with line, line.makefile("rb") as words:
                heard.append(json.loads(words.readline()))
                line.sendall(said[:5])
                line.sendall(said[5:])
        threading.Thread(target=serve, daemon=True).start()
        return heard

    def test_a_question_and_its_answer(self):
        heard = self.answer('{"lines":["ä 🐦"]}\n'.encode())
        self.assertEqual(window.ask("write", who="b", text='two\nlines and a "'), {"lines": ["ä 🐦"]})
        self.assertEqual(heard, [{"ask": "write", "choice": {"who": "b", "text": 'two\nlines and a "'}}])

    def test_no_engine_or_one_that_ends(self):
        self.assertRaises(window.Silent, window.ask, "status")
        for said in (b"", b"[]\n", b"{half"):
            with self.subTest(said):
                pathlib.Path(window.DOOR).unlink(missing_ok=True)
                self.answer(said)
                self.assertRaises(window.Silent, window.ask, "status")


class Words(unittest.TestCase):
    def test_how_swarm_is(self):
        self.assertEqual(window.how({})[0], "SWARM is starting")
        self.assertIn("moving", window.how({"moving": True})[0])
        self.assertEqual(window.how({"account": None, "peers": 0})[0], "Nobody is signed in")
        self.assertIn("can move", window.how({"browser": True, "movable": True})[1])
        self.assertNotIn("can move", window.how({"browser": True, "movable": False})[1])
        title, words = window.how({"account": {"name": "ada"}, "peers": 1, "memory": 121_400_000})
        self.assertEqual(title, "ada is on SWARM")
        self.assertIn("linked to 1 other.", words)
        self.assertIn("121 MB", words)

    def test_a_message(self):
        self.assertEqual(window.words_of({"text": "<b>hi</b>", "pictures": 0}), "<b>hi</b>")
        self.assertEqual(window.words_of({"text": "", "pictures": 2}), "(2 pictures, which Swarm Browser shows)")
        self.assertIn("can't be opened", window.words_of({"text": None, "pictures": 0}))

    def test_when(self):
        now = 1_798_848_000
        self.assertRegex(window.when(now * 1000, now), r"^\d\d:\d\d$")
        self.assertRegex(window.when((now - 800 * 86400) * 1000, now), r" \d{4} ")


if __name__ == "__main__":
    unittest.main()
