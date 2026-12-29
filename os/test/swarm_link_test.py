#!/usr/bin/env python3
"""Tries the link between manifolds (os/files/usr/bin/swarm-link) with several computers made up on this one.

    python3 os/test/swarm_link_test.py
"""
import importlib.machinery
import importlib.util
import json
import os
import re
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import warnings

HERE = os.path.dirname(os.path.abspath(__file__))
PROGRAM, UQRC = os.path.join(HERE, "../files/usr/bin/swarm-link"), os.path.join(HERE, "../files/usr/bin/uqrc")
sys.dont_write_bytecode = True

STATE = {"q": 0.01789, "context": 0.3, "field": "allow", "rule": "allow", "pressure": {"cpu": 0.1}, "ticks": 5,
         "synapses": [{"id": "app.open.secret-program"}], "links": [{"a": "x", "b": "y"}]}


def computer():
    """The program as one more computer has it: with a home of its own."""
    home = tempfile.mkdtemp()
    os.environ.update(SWARM_LINK_HOME=home + "/config", SWARM_LINK_RUN=home + "/run", SWARM_LINK_ADDRESSES="127.0.0.1", SWARM_LINK_UQRC=UQRC)
    loader = importlib.machinery.SourceFileLoader("swarm_link", PROGRAM)
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader("swarm_link", loader))
    loader.exec_module(module)
    return module


def eventually(true, seconds=90):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        if true():
            return True
        time.sleep(0.05)
    return False


def paired(a, b, name_a="alpha", name_b="beta"):
    a.my_name, b.my_name = (lambda: name_a), (lambda: name_b)
    code, said = a.new_code(), []
    host = threading.Thread(target=lambda: a.pair(said.append, 60, code), daemon=True)
    host.start()
    b.join(a.shown_code(code).lower(), said.append, 60)
    host.join(60)
    return said


def door(link):
    """The answering side of a link alone, without the calls."""
    listen = socket.create_server(("127.0.0.1", 0))

    def doorman():
        while True:
            try:
                got, (address, _) = listen.accept()
            except OSError:
                return
            link.begin(link.answer, got, address)

    threading.Thread(target=doorman, daemon=True).start()
    return listen


class Pairing(unittest.TestCase):
    def test_both_know_each_other_after_the_code(self):
        a, b = computer(), computer()
        said = paired(a, b)
        self.assertIn("Linked with beta.", said)
        self.assertIn("Linked with alpha.", said)
        (who_b, at_a), (who_a, at_b) = next(iter(a.peers().items())), next(iter(b.peers().items()))
        self.assertEqual((who_b, who_a), (b.mark(b.own()[2]), a.mark(a.own()[2])))
        self.assertEqual(at_a["key"], at_b["key"])
        for c in (a, b):
            for folder, _, files in os.walk(c.HOME):
                self.assertEqual(os.stat(folder).st_mode & 0o077, 0)
                for file in files:
                    self.assertEqual(os.stat(os.path.join(folder, file)).st_mode & 0o077, 0, file)

    def test_a_wrong_code_links_nobody(self):
        a, b = computer(), computer()
        cert, salt = a.own()[2], os.urandom(16)
        right, wrong = "ABCDEFGH2345", "ABCDEFGH2346"
        near, far = socket.socketpair()
        nonce, theirs = os.urandom(16), b.own()[2]
        near.sendall(json.dumps({"certificate": a.base64.b64encode(theirs).decode(), "name": "beta", "nonce": nonce.hex(),
                                 "proof": a.proof(a.secret_of(wrong, salt), "join", salt, nonce, theirs, b"beta")}).encode() + b"\n")
        self.assertIsNone(a.welcome(far, right, salt, cert))
        self.assertEqual(a.peers(), {})

    def test_a_certificate_can_not_be_changed_on_the_way(self):
        a, b, thief = computer(), computer(), computer()
        cert, salt, nonce, code = a.own()[2], os.urandom(16), os.urandom(16), "ABCDEFGH2345"
        near, far = socket.socketpair()
        near.sendall(json.dumps({"certificate": a.base64.b64encode(thief.own()[2]).decode(), "name": "beta", "nonce": nonce.hex(),
                                 "proof": a.proof(a.secret_of(code, salt), "join", salt, nonce, b.own()[2], b"beta")}).encode() + b"\n")
        self.assertIsNone(a.welcome(far, code, salt, cert))
        self.assertEqual(a.peers(), {})

    def test_a_code_is_read_as_people_type_it(self):
        a = computer()
        self.assertEqual(a.read_code(" abcd-efgh 2345"), "ABCDEFGH2345")
        for bad in ("", "ABCD-EFGH-234", "ABCD-EFGH-2340", "ABCD-EFGH-23456"):
            self.assertRaises(SystemExit, a.read_code, bad)


class WhatIsTold(unittest.TestCase):
    def test_four_things_and_nothing_else(self):
        a = computer()
        a.my_name = lambda: "alpha"
        self.assertEqual(a.status(STATE), {"name": "alpha", "stress": "calm", "q": 0.0179, "room": True})
        self.assertEqual(a.status({**STATE, "field": "throttle"})["room"], False)
        self.assertEqual(a.status({**STATE, "rule": "defer"})["stress"], "severe")
        self.assertEqual(a.status(None), {"name": "alpha", "stress": None, "q": None, "room": None})

    def test_what_another_computer_says_is_not_trusted(self):
        a = computer()
        said = {"name": "<b>x</b>\u001b[2J", "stress": "rm -rf", "q": 1e400, "room": "yes", "run": "reboot"}
        self.assertEqual(a.taken(json.dumps(said)), {"name": "computer", "stress": None, "q": None, "room": None})
        self.assertRaises(ValueError, a.taken, "[1]")
        self.assertEqual(a.taken('{"name":"beta","stress":"calm","q":0.5,"room":true}'), {"name": "beta", "stress": "calm", "q": 0.5, "room": True})


class TheLink(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.a, cls.b, cls.stranger = computer(), computer(), computer()
        paired(cls.a, cls.b)
        cls.link = cls.a.Link(lambda: STATE, lambda *_: None)
        cls.door = door(cls.link)
        cls.port = cls.door.getsockname()[1]

    @classmethod
    def tearDownClass(cls):
        cls.door.close()

    def test_a_paired_computer_is_told(self):
        fired = []
        link = self.b.Link(lambda: None, lambda *f: fired.append(f))
        who, peer = next(iter(self.b.peers().items()))
        link.begin(link.ask, who, peer, "127.0.0.1", self.port)
        self.assertTrue(eventually(lambda: link.seen))
        self.assertEqual({k: link.seen[who][k] for k in ("name", "stress", "q", "room")}, {"name": "alpha", "stress": "calm", "q": 0.0179, "room": True})
        self.assertTrue(eventually(lambda: fired == [("link.seen", 0, 0.15)]))
        self.assertTrue(eventually(lambda: self.b.linked()[0]["here"]))
        link.seen[who]["at"] -= 1000
        link.tell()
        self.assertEqual(fired[-1], ("link.lost", 2, -0.2))
        self.assertFalse(self.b.linked()[0]["here"])

    def heard_by(self, context):
        with socket.create_connection(("127.0.0.1", self.port), timeout=30) as link:
            try:
                with context.wrap_socket(link) as safe:
                    safe.sendall(b'{"ask":"status"}\n')
                    return safe.recv(4096)
            except OSError:
                return b""

    def test_a_stranger_is_told_nothing(self):
        bare = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        bare.check_hostname, bare.verify_mode = False, ssl.CERT_NONE
        self.assertEqual(self.heard_by(bare), b"")
        bare.load_cert_chain(*self.stranger.own()[:2])
        self.assertEqual(self.heard_by(bare), b"")
        with socket.create_connection(("127.0.0.1", self.port), timeout=30) as link:
            link.sendall(b'{"ask":"status"}\n')
            try:
                self.assertNotIn(b"calm", link.recv(4096))
            except OSError:
                pass

    def test_a_stranger_in_the_place_of_a_paired_computer_is_not_believed(self):
        """The call of a paired computer can be repeated by anybody, but not what comes after it."""
        thief = self.stranger
        thief.keep_peer("beta", self.b.own()[2], b"k" * 32)
        listen = door(thief.Link(lambda: STATE, lambda *_: None))
        link = self.b.Link(lambda: None, lambda *_: None)
        who, peer = next(iter(self.b.peers().items()))
        link.room.acquire()
        link.ask(who, peer, "127.0.0.1", listen.getsockname()[1])
        listen.close()
        self.assertEqual(link.seen, {})

    def test_a_call_says_nothing_to_others(self):
        message = self.link.message(4000)
        self.assertEqual(set(message), {"v", "nonce", "marks", "port"})
        self.assertEqual(len(message["marks"]), self.a.MAX_PEERS)
        self.assertNotIn("alpha", json.dumps(message))
        self.assertNotIn(self.link.me[:16], json.dumps(message))
        self.assertFalse(set(message["marks"]) & set(self.link.message(4000)["marks"]))
        for c, knows in ((self.b, True), (self.stranger, False)):
            link, asked = c.Link(lambda: None, lambda *_: None), []
            link.begin = lambda *work: asked.append(work) or True
            link.hear(message, "127.0.0.1")
            self.assertEqual(bool(asked), knows)
            link.hear(message, "127.0.0.1")  # a call repeated at once changes nothing
            self.assertEqual(len(asked), int(knows))

    def test_nonsense_in_a_call_is_left(self):
        for message in ({"nonce": 5, "marks": []}, {"nonce": "ab" * 16, "marks": "x"}, {"nonce": "ab" * 16, "marks": [None, {}, 1]}, {}):
            self.link.hear({"v": 1, "port": 1, **message}, "127.0.0.1")

    def test_only_the_same_network(self):
        for address, yes in (("192.168.1.5", True), ("10.0.0.1", True), ("169.254.3.4", True), ("8.8.8.8", False), ("x", False)):
            self.assertEqual(self.a.private(address), yes, address)


class TwoComputers(unittest.TestCase):
    """The programs as they are started, finding each other by their calls."""

    def test_they_find_each_other_and_part_again(self):
        def env(home):
            return {**os.environ, "SWARM_LINK_HOME": home + "/config", "SWARM_LINK_RUN": home + "/run", "SWARM_LINK_ADDRESSES": "127.0.0.1",
                    "SWARM_LINK_UQRC": UQRC, "UQRC_DOOR": home + "/nobody"}
        one, two = env(tempfile.mkdtemp()), env(tempfile.mkdtemp())
        self.assertEqual(subprocess.run([PROGRAM, "run"], env=one, timeout=60).returncode, 0)  # with nobody paired it ends
        host = subprocess.Popen([PROGRAM, "pair"], env=one, stdout=subprocess.PIPE, text=True)
        code = re.search(r"[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}", host.stdout.readline())[0]
        joined = subprocess.run([PROGRAM, "join", code], env=two, capture_output=True, text=True, timeout=120)
        self.assertEqual(joined.returncode, 0, joined.stderr)
        self.assertEqual(host.wait(60), 0)
        host.stdout.close()
        links = [subprocess.Popen([PROGRAM, "run"], env=e) for e in (one, two)]
        try:
            there = lambda e: json.loads(subprocess.run([PROGRAM, "--json"], env=e, capture_output=True, text=True).stdout)["computers"]
            for e in (one, two):
                self.assertTrue(eventually(lambda: there(e)[0]["here"]))
            name = there(one)[0]["name"]
            subprocess.run([PROGRAM, "remove", name], env=one, check=True)
            self.assertEqual(there(one), [])
            self.assertEqual(links[0].wait(60), 0)  # nobody is linked any more
        finally:
            for link in links:
                link.kill()
                link.wait()


if __name__ == "__main__":
    warnings.simplefilter("ignore", ResourceWarning)  # the sockets of the computers made up here end with the test
    unittest.main(argv=sys.argv[:1], warnings="ignore")
