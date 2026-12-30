#!/usr/bin/env python3
"""Tries the link between manifolds (os/files/usr/bin/swarm-link) with several computers made up on this one.

    python3 os/test/swarm_link_test.py
"""
import importlib.machinery
import importlib.util
import json
import os
import re
import hashlib
import socket
import ssl
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import warnings

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER_PROGRAM = os.path.join(HERE, "../files/usr/lib/swarmos/personal-server-run")
PROGRAM, UQRC = os.path.join(HERE, "../files/usr/bin/swarm-link"), os.path.join(HERE, "../files/usr/bin/uqrc")
sys.dont_write_bytecode = True

STATE = {"q": 0.01789, "context": 0.3, "field": "allow", "rule": "allow", "pressure": {"cpu": 0.1}, "ticks": 5,
         "synapses": [{"id": "app.open.secret-program"}], "links": [{"a": "x", "b": "y"}]}


def computer():
    """The program as one more computer has it: with a home of its own."""
    home = tempfile.mkdtemp()
    os.environ.update(SWARM_LINK_HOME=home + "/config", SWARM_LINK_RUN=home + "/run", SWARM_LINK_ADDRESSES="127.0.0.1", SWARM_LINK_UQRC=UQRC,
                      SWARM_LINK_SERVER=home + "/server")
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


class Files(unittest.TestCase):
    def setUp(self):
        self.a, self.b = computer(), computer()
        paired(self.a, self.b)
        self.folder = tempfile.mkdtemp()
        os.environ["SWARM_LINK_DOWNLOADS"] = self.folder
        self.asked, self.told, self.fired, self.answer = [], [], [], True
        self.link = self.a.Link(lambda: STATE, lambda *f: self.fired.append(f), lambda *q: self.asked.append(q) or self.answer, lambda *t: self.told.append(t))
        self.door = door(self.link)
        self.who = next(iter(self.b.peers()))
        self.there()
        self.said = []

    def tearDown(self):
        self.door.close()
        del os.environ["SWARM_LINK_DOWNLOADS"]

    def there(self):
        self.b.keep(os.path.join(self.b.RUN, "seen"), json.dumps({self.who: {"address": "127.0.0.1", "port": self.door.getsockname()[1]}}))

    def file(self, content, name="holiday.jpg"):
        path = os.path.join(tempfile.mkdtemp(), name)
        with open(path, "wb") as file:
            file.write(content)
        os.chmod(path, 0o755)
        return path

    def refused(self, path, why):
        with self.assertRaises(SystemExit) as end:
            self.b.send("alpha", path, self.said.append)
        self.assertIn(why, str(end.exception))
        self.assertEqual(os.listdir(self.folder), [])

    def test_a_file_that_is_taken_arrives_whole(self):
        content = os.urandom(3_000_001)
        path = self.file(content)
        self.b.send("alpha", path, self.said.append)
        self.b.send(self.who, path, self.said.append)
        self.assertEqual(self.asked, [("beta", "holiday.jpg", len(content))] * 2)
        self.assertEqual(sorted(os.listdir(self.folder)), ["holiday (2).jpg", "holiday.jpg"])  # never over another
        for name in os.listdir(self.folder):
            with open(os.path.join(self.folder, name), "rb") as file:
                self.assertEqual(file.read(), content)
            self.assertEqual(os.stat(os.path.join(self.folder, name)).st_mode & 0o777, 0o600)  # not a program, whatever it was
        self.assertEqual(self.said[-1], "alpha has holiday.jpg.")
        self.assertEqual(self.told[0], ("beta", "holiday.jpg", os.path.join(self.folder, "holiday.jpg")))
        self.assertEqual(self.fired, [("link.file", 0, 0.15)] * 2)

    def test_an_empty_file_arrives(self):
        self.b.send("alpha", self.file(b"", "empty"), self.said.append)
        self.assertEqual(os.listdir(self.folder), ["empty"])

    def test_a_no_keeps_nothing_and_is_not_asked_again_at_once(self):
        self.answer = False
        self.refused(self.file(b"x"), "did not take it")
        self.answer = True
        self.refused(self.file(b"x"), "can't be asked just now")
        self.assertEqual(len(self.asked), 1)

    def test_one_question_at_a_time(self):
        self.link.taking.acquire()
        self.refused(self.file(b"x"), "can't be asked just now")
        self.assertEqual(self.asked, [])

    def test_a_file_that_does_not_fit_is_not_asked_about(self):
        self.a.SPARE = 1 << 80
        self.refused(self.file(b"x"), "not enough room")
        self.assertEqual(self.asked, [])

    def test_only_a_file(self):
        self.refused(tempfile.mkdtemp(), "Only a file")
        pipe = os.path.join(tempfile.mkdtemp(), "pipe")
        os.mkfifo(pipe)
        self.refused(pipe, "Only a file")
        self.refused("/nowhere/at-all", "can't be read")
        self.assertEqual(self.asked, [])

    def test_a_computer_forgotten_while_it_asks_is_not_taken_from(self):
        self.link.person = lambda *_: self.a.remove("beta") or True
        self.refused(self.file(b"x"), "did not take it")

    def raw(self, *lines, cert=None):
        """What a computer sends that keeps to no rule, and what it hears."""
        c = cert or self.b
        context = self.b.guard(ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT), [self.a.own()[2]]) if not cert else ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        if cert:
            context.check_hostname, context.verify_mode = False, ssl.CERT_NONE
            context.load_cert_chain(*c.own()[:2])
        heard = []
        try:
            with socket.create_connection(self.door.getsockname(), timeout=60) as link, context.wrap_socket(link) as safe:
                for line in lines:
                    safe.sendall(line)
                    heard.append(safe.recv(4096))
        except OSError:
            pass
        return heard

    def test_a_file_that_breaks_off_leaves_nothing(self):
        self.raw(b'{"ask":"file","name":"x","size":50}\n')
        self.assertTrue(eventually(lambda: self.told == [("beta", "x", None)]))
        self.assertTrue(eventually(lambda: os.listdir(self.folder) == []))
        self.assertTrue(eventually(lambda: not self.link.taking.locked()))

    def test_what_a_stopped_program_left_is_removed_at_the_next_start(self):
        for name in (".swarm-link-0123456789abcdef.part", ".swarm-link-mine.part", "holiday.part"):
            self.a.keep(os.path.join(self.folder, name), "x")
        self.a.remove("beta")  # so that it ends by itself
        self.link.run()
        self.assertEqual(sorted(os.listdir(self.folder)), [".swarm-link-mine.part", "holiday.part"])

    def test_a_stranger_can_not_ask(self):
        stranger = computer()
        self.raw(b'{"ask":"file","name":"x","size":5}\n', cert=stranger)
        self.assertEqual((self.asked, os.listdir(self.folder)), ([], []))

    def test_nonsense_is_not_asked_about(self):
        for offer in ({"name": 5, "size": 5}, {"name": "x", "size": -1}, {"name": "x", "size": True}, {"name": "x", "size": "5"}, {"name": "x"}, {}):
            self.raw(json.dumps({"ask": "file", **offer}).encode() + b"\n")
        self.assertEqual(self.asked, [])

    def test_a_name_stays_in_the_folder(self):
        for given, kept in (("../../.bashrc", "bashrc"), ("/etc/passwd", "passwd"), ("C:\\x\\y.txt", "y.txt"), ("..", "file"), ("", "file"), (".", "file"),
                            ("a\u202egpj.exe", "agpj.exe"), ("a\nb\x1b[2J.txt", "ab[2J.txt"), ("\u00e9t\u00e9.pdf", "\u00e9t\u00e9.pdf"), (" .x ", "x"), ("\ud800", "file")):
            self.assertEqual(self.a.file_name(given), kept)
        long = self.a.file_name("\u00e9" * 500 + ".tar")
        self.assertTrue(len(long.encode()) <= 200 and long.endswith(".tar"))
        self.assertLessEqual(len(self.a.file_name("x." + "y" * 900).encode()), 200)
        self.assertIsNone(self.a.file_name(None))


class Messages(unittest.TestCase):
    def setUp(self):
        self.a, self.b = computer(), computer()
        paired(self.a, self.b)
        self.told, self.fired, self.said = [], [], []
        self.link = self.a.Link(lambda: STATE, lambda *f: self.fired.append(f), tell_message=lambda *t: self.told.append(t))
        self.door = door(self.link)
        self.at_b, self.at_a = next(iter(self.b.peers())), next(iter(self.a.peers()))  # alpha as beta knows it, and the other way round
        self.b.keep(os.path.join(self.b.RUN, "seen"), json.dumps({self.at_b: {"address": "127.0.0.1", "port": self.door.getsockname()[1]}}))
        self.here, self.there = self.b.Chat(self.at_b), self.a.Chat(self.at_a)

    def tearDown(self):
        self.door.close()

    def on(self):
        self.here.turn(True)
        self.there.turn(True)

    def refused(self, text, why):
        with self.assertRaises(SystemExit) as end:
            self.b.tell("alpha", text, self.said.append)
        self.assertIn(why, str(end.exception))

    def texts(self, chat):
        return [(m["mine"], m["text"]) for m in chat.said()]

    def test_both_have_to_turn_it_on(self):
        self.refused("hello", "is off here")
        self.here.turn(True)
        self.refused("hello", "not turned on at alpha")
        self.assertEqual((self.texts(self.here), self.texts(self.there), self.told), ([], [], []))
        self.there.turn(True)
        self.b.tell("alpha", "hello", self.said.append)
        self.assertEqual((self.texts(self.here), self.texts(self.there)), ([(True, "hello")], [(False, "hello")]))
        self.assertEqual((self.said, self.fired), (["alpha has it."], [("link.message", 0, 0.15)]))
        self.assertTrue(eventually(lambda: self.told == [(self.at_a, "beta")]))  # who wrote, not what
        self.there.turn(False)
        self.refused("again", "not turned on at alpha")
        self.assertEqual(os.stat(self.there.path).st_mode & 0o777, 0o600)

    def test_words_arrive_as_they_were_and_nothing_else(self):
        self.on()
        for given, kept in (("T\u00eana koe \U0001f469\u200d\U0001f680\r\n  two", "T\u00eana koe \U0001f469\u200d\U0001f680\n  two"),
                            ("\u202egpj.exe\x1b[2J\x07 \ud800", "gpj.exe[2J"), ("<b>&amp; %h $(reboot)", "<b>&amp; %h $(reboot)"), ('"\\\n' * 660, ('"\\\n' * 660).strip())):
            self.b.tell("alpha", given, self.said.append)
            self.assertEqual((self.texts(self.here)[-1], self.texts(self.there)[-1]), ((True, kept), (False, kept)))
        for nothing in ("", " \n ", "\u202e"):
            self.refused(nothing, "no words")
        self.refused("\u00e9" * 1001, "too long")

    def raw(self, asked, c=None):
        c = c or self.b
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.check_hostname, context.verify_mode = False, ssl.CERT_NONE
        context.load_cert_chain(*c.own()[:2])
        try:
            with socket.create_connection(self.door.getsockname(), timeout=60) as link, context.wrap_socket(link) as safe:
                safe.sendall(json.dumps(asked).encode() + b"\n")
                return safe.recv(4096)
        except OSError:
            return b""

    def test_nonsense_and_strangers_are_left(self):
        self.on()
        good = {"ask": "message", "id": "ab" * 16, "text": "x"}
        self.assertEqual(self.raw(good, computer()), b"")
        for bad in ({"id": 5}, {"id": "../x"}, {"id": None}, {"text": 5}, {"text": ""}, {"text": "\x07"}, {"text": "y" * 2001}, {"text": ["x"]}):
            self.assertEqual(self.raw({**good, **bad}), b"", bad)
        self.assertEqual((self.texts(self.there), self.told), ([], []))
        # The same one twice, because its answer was lost, is kept once.
        for _ in range(2):
            self.assertIn(b"kept", self.raw(good))
        self.assertEqual(self.texts(self.there), [(False, "x")])

    def test_a_flood_is_not_taken(self):
        self.on()
        self.a.CHAT_BURST = (3, 3600)
        for n in range(3):
            self.b.tell("alpha", str(n), self.said.append)
        self.refused("one more", "no more messages")
        self.assertEqual(len(self.texts(self.there)), 3)

    def test_what_did_not_arrive_is_not_kept_as_sent(self):
        self.on()
        with socket.create_server(("127.0.0.1", 0)) as gone:
            port = gone.getsockname()[1]
        self.b.keep(os.path.join(self.b.RUN, "seen"), json.dumps({self.at_b: {"address": "127.0.0.1", "port": port}}))
        self.refused("hello", "may not have arrived")
        self.b.keep(os.path.join(self.b.RUN, "seen"), "{}")
        self.refused("hello", "not seen now")
        self.assertEqual(self.texts(self.here), [])

    def test_only_the_last_ones_are_kept(self):
        self.on()
        self.a.CHAT_KEPT = 10
        for n in range(25):
            self.there.add(f"{n:032x}", False, str(n))
        kept = [int(text) for _, text in self.texts(self.there)]
        self.assertEqual(kept, list(range(kept[0], 25)))
        self.assertTrue(10 <= len(kept) <= 20)

    def test_a_line_that_broke_off_spoils_no_other(self):
        self.on()
        for first in ("0", "1"):  # broken off at the very beginning, and later
            with open(self.there.path, "a") as file:
                file.write('{"id": "1", "at": 1, "mi')
            self.there.add(first * 32, False, first)
        self.assertEqual(self.texts(self.there), [(False, "0"), (False, "1")])

    def test_forgotten_with_the_computer(self):
        self.on()
        self.b.tell("alpha", "hello", self.said.append)
        self.here.forget()
        self.assertEqual((self.texts(self.here), self.texts(self.there)), ([], [(False, "hello")]))
        self.a.remove("beta")
        self.assertEqual((self.texts(self.there), self.a.chats_with(self.at_a)), ([], False))
        self.assertFalse(self.there.add("3" * 32, False, "late"))  # one that was on its way

    def test_nobody_is_told_while_the_chat_is_open(self):
        opened = []
        self.a.window = lambda *w: opened.append(w)
        os.makedirs(self.a.RUN, exist_ok=True)
        for lock in ("chat-", "wrote-"):
            with open(os.path.join(self.a.RUN, lock + self.at_a), "wb") as held:
                self.a.fcntl.flock(held, self.a.fcntl.LOCK_EX)
                self.a.tell_message(self.at_a, "beta")
        self.assertEqual(opened, [])
        self.a.tell_message(self.at_a, "beta")
        self.assertEqual(opened, [("wrote", {"id": self.at_a, "from": "beta"}, False)])


class Calls(unittest.TestCase):
    def setUp(self):
        self.a, self.b = computer(), computer()
        paired(self.a, self.b)
        self.rang, self.fired, self.windows = [], [], []
        self.link = self.a.Link(lambda: STATE, lambda *f: self.fired.append(f), ring=lambda link, who, name: self.rang.append(name) or self.ring(link, who, name))
        self.ring = lambda *_: None
        self.door = door(self.link)
        self.at_b, self.at_a = next(iter(self.b.peers())), next(iter(self.a.peers()))
        self.b.keep(os.path.join(self.b.RUN, "seen"), json.dumps({self.at_b: {"address": "127.0.0.1", "port": self.door.getsockname()[1]}}))

    def tearDown(self):
        self.door.close()

    def desktop(self, answers):
        """The real ring, with a window that is a thread. It keeps what the window sees."""
        self.ring = self.a.ring

        def opened(kind, about, wait):
            near = socket.socket(socket.AF_UNIX)
            near.connect(about["door"])
            self.windows.append((kind, about["from"], near))
            if answers:
                near.sendall(answers)
            return True
        self.a.window = opened

    def refused(self, why):
        with self.assertRaises(SystemExit) as end:
            self.b.dial("alpha")
        self.assertIn(why, str(end.exception))

    def test_after_a_yes_the_two_windows_hear_each_other(self):
        self.desktop(b"yes\n")
        with self.b.dial("alpha") as far:
            near = self.windows[0][2]
            for from_, to, said in ((far, near, b"x" * 200_000), (near, far, b"y" * 200_000), (far, near, b"over")):
                threading.Thread(target=from_.sendall, args=(said,), daemon=True).start()
                self.assertEqual(self.a.exactly(to, len(said)), said)
            self.assertEqual((self.windows[0][:2], self.fired), (("ring", "beta"), [("link.call", 0, 0.15)]))
            self.assertTrue(self.link.calling.locked())
        self.assertEqual(near.recv(10), b"")  # hung up there, so it is over here
        self.assertTrue(eventually(lambda: not self.link.calling.locked()))
        self.assertEqual([f for f in os.listdir(self.a.RUN) if f.startswith("ring-")], [])

    def test_what_the_window_says_right_after_the_yes_reaches_the_caller(self):
        self.desktop(b'yes\n{"shows": "nothing"}\n')
        with self.b.dial("alpha") as far:
            far.settimeout(60)
            self.assertEqual(self.a.exactly(far, 21), b'{"shows": "nothing"}\n')

    def test_no_window_no_answer_and_a_no_are_a_no(self):
        for answers in (b"no\n", b"y\n", b"yes!\n"):
            self.link.unrung.clear()
            self.desktop(answers)
            self.refused("Nobody at alpha answered")
        self.link.unrung.clear()
        self.a.window = lambda *_: False
        self.refused("Nobody at alpha answered")
        self.link.unrung.clear()
        self.a.RING_SECONDS = 1
        self.desktop(b"")
        self.refused("Nobody at alpha answered")
        self.refused("can't be called just now")  # and not again at once
        self.assertEqual(self.fired, [])

    def test_a_no_to_a_file_is_no_no_to_a_call(self):
        self.link.quiet[self.at_a] = time.monotonic() + 3600
        self.desktop(b"yes\n")
        self.b.dial("alpha").close()

    def test_a_caller_who_hangs_up_ends_the_ringing(self):
        self.desktop(b"")
        context = self.b.guard(ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT), [self.a.own()[2]])
        with socket.create_connection(self.door.getsockname(), timeout=60) as link, context.wrap_socket(link) as safe:
            safe.sendall(b'{"ask":"call"}\n')
            self.assertTrue(eventually(lambda: self.windows))
        self.windows[0][2].settimeout(60)
        self.assertEqual(self.windows[0][2].recv(10), b"")

    def test_one_call_at_a_time(self):
        self.link.calling.acquire()
        self.refused("can't be called just now")
        self.link.calling.release()
        os.makedirs(self.a.RUN, exist_ok=True)
        with open(os.path.join(self.a.RUN, "call"), "wb") as held:  # the person here calls somebody
            self.a.fcntl.flock(held, self.a.fcntl.LOCK_EX)
            self.refused("can't be called just now")
        self.assertEqual(self.rang, [])

    def test_strangers_and_the_forgotten_do_not_get_through(self):
        stranger = computer()
        stranger.keep_peer("alpha", self.a.own()[2], b"k" * 32)
        stranger.keep(os.path.join(stranger.RUN, "seen"), json.dumps({self.at_b: {"address": "127.0.0.1", "port": self.door.getsockname()[1]}}))
        with self.assertRaises(SystemExit):
            stranger.dial("alpha")
        self.assertEqual(self.rang, [])
        ends = socket.socketpair()
        self.ring = lambda *_: self.a.remove("beta") or ends[0]
        self.refused("Nobody at alpha answered")


class Windows(unittest.TestCase):
    def test_two_at_once_are_each_about_their_own(self):
        a, started = computer(), []
        a.subprocess = type("S", (), {"run": staticmethod(lambda words, **_: started.append(words) or type("Done", (), {"returncode": 0})), "SubprocessError": Exception})
        for name in ("beta", "gamma"):
            a.window("wrote", {"from": name}, False)
        read = []
        for words in started:
            self.assertEqual(words[-2], "--wrote")
            with open(words[-1]) as file:
                read.append(json.load(file)["from"])
        self.assertEqual(read, ["beta", "gamma"])


def program(path):
    loader = importlib.machinery.SourceFileLoader("server", path)
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader("server", loader))
    loader.exec_module(module)
    return module


class Servers(unittest.TestCase):
    """The pieces of two Personal Servers, kept by the store of the real one."""

    def setUp(self):
        self.a, self.b = computer(), computer()
        paired(self.a, self.b)
        run = program(SERVER_PROGRAM)
        self.stores = []
        for c in (self.a, self.b):
            c.keep(c.SERVER_SETTINGS + "/mounted", "Home\n")
            self.stores.append(run.Store(c.SERVER_KEPT + "/Home", dropped=c.SERVER_SETTINGS + "/dropped/Home"))
        self.at_a, self.at_b = self.stores
        self.who_b, self.who_a = next(iter(self.a.peers())), next(iter(self.b.peers()))
        self.door = door(self.a.Link(lambda: STATE, lambda *_: None))
        self.fired = []
        self.link = self.b.Link(lambda: None, lambda *f: self.fired.append(f))

    def tearDown(self):
        self.door.close()

    def put(self, store, content):
        name = hashlib.sha256(content).hexdigest()
        self.assertTrue(store.put(name, content))
        return name

    def both_on(self):
        self.a.sync("beta", True)
        self.b.sync("alpha", True)

    def round(self):
        self.link.room.acquire()
        self.link.sync(self.who_a, self.b.peers()[self.who_a], "127.0.0.1", self.door.getsockname()[1])
        return self.link.syncs.get(self.who_a, {}).get("state")

    def test_what_is_missing_comes_and_nothing_else_changes(self):
        names = [self.put(self.at_a, os.urandom(size)) for size in (0, 1, 65536, 3_000_000)]
        mine = self.put(self.at_b, b"only here")
        self.both_on()
        self.assertEqual(self.round(), "done")
        self.assertEqual(sorted(self.b.Pieces()), sorted([*names, mine]))
        self.assertEqual(sorted(self.a.Pieces()), sorted(names))  # that one fetches for itself
        for name in names:
            with open(self.at_b.path(name), "rb") as file:
                self.assertEqual(hashlib.sha256(file.read()).hexdigest(), name)
        self.assertEqual(self.fired, [("link.sync", 0, 0.15)])
        self.assertEqual(self.b.linked()[0]["sync"], {"state": "done", "came": 4})
        self.assertEqual(self.round(), "done")
        self.assertEqual(self.b.linked()[0]["sync"]["came"], 4)

    def test_both_have_to_turn_it_on(self):
        name = self.put(self.at_a, b"x")
        self.b.sync("alpha", True)
        self.assertEqual(self.round(), "off there")
        self.assertFalse(os.path.exists(self.at_b.path(name)))
        self.a.sync("beta", True)
        self.b.sync("alpha", False)
        self.round()
        self.assertFalse(os.path.exists(self.at_b.path(name)))
        self.assertIsNone(self.b.linked()[0]["sync"])

    def test_it_is_off_again_after_a_new_pairing(self):
        self.both_on()
        self.b.remove("alpha")
        self.assertFalse(self.b.synced_with(self.who_a))

    def test_what_was_deleted_stays_deleted_here_and_kept_there(self):
        name = self.put(self.at_a, b"x")
        self.both_on()
        self.round()
        self.at_b.delete(name)
        self.assertEqual(self.round(), "done")
        self.assertFalse(os.path.exists(self.at_b.path(name)))
        self.assertTrue(os.path.exists(self.at_a.path(name)))
        self.put(self.at_b, b"x")  # SWARM wants it again
        os.unlink(self.at_b.path(name))  # lost, and not deleted
        self.round()
        self.assertTrue(os.path.exists(self.at_b.path(name)))

    def test_a_server_that_is_unmounted_gives_no_more(self):
        name = self.put(self.at_a, b"x")
        near, far = socket.socketpair()
        giving = threading.Thread(target=self.a.give, args=(far, lambda: True), daemon=True)
        giving.start()
        near.sendall(b'{"want":"list"}\n')
        self.assertEqual(self.b.exactly(near, 64), bytes.fromhex(name) + bytes(32))
        self.a.keep(self.a.SERVER_SETTINGS + "/mounted", "Another\n")
        near.sendall(b'{"want":"' + name.encode() + b'"}\n')
        giving.join(60)
        self.assertFalse(giving.is_alive())
        near.setblocking(False)
        self.assertRaises(BlockingIOError, near.recv, 1)

    def test_a_piece_deleted_while_it_comes_does_not_stay(self):
        """The server deletes at the worst moment: when swarm-link is about to look and to keep it."""
        name = self.put(self.at_a, b"x")
        near, far = socket.socketpair()
        pieces = self.b.Pieces()
        taking = threading.Thread(target=pieces.take, args=(near, name, 1), daemon=True)
        taking.start()
        self.assertTrue(eventually(lambda: any(files for _, _, files in os.walk(self.at_b.folder))))
        with self.at_b.alone():
            far.sendall(b"x")
            taking.join(0.5)
            self.assertTrue(taking.is_alive())  # waits for the server
            os.makedirs(self.at_b.dropped, exist_ok=True)
            open(os.path.join(self.at_b.dropped, name), "wb").close()
        taking.join(60)
        self.assertEqual([f for _, _, files in os.walk(self.at_b.folder) for f in files], [])

    def test_no_server_is_mounted(self):
        self.both_on()
        os.remove(self.a.SERVER_SETTINGS + "/mounted")
        self.assertEqual(self.round(), "none there")
        os.remove(self.b.SERVER_SETTINGS + "/mounted")
        self.assertEqual(self.round(), "none here")

    def test_a_piece_that_is_another_is_not_kept(self):
        name = self.put(self.at_a, b"right")
        with open(self.at_a.path(name), "wb") as file:
            file.write(b"wrong")
        self.both_on()
        self.assertEqual(self.round(), "broken")
        self.assertEqual([f for _, _, files in os.walk(self.at_b.folder) for f in files], [])

    def test_a_full_drive_takes_nothing(self):
        self.put(self.at_a, b"x")
        self.both_on()
        self.b.SPARE = 1 << 80
        self.assertEqual(self.round(), "full")
        self.assertEqual(list(self.b.Pieces()), [])

    def test_two_pieces_do_not_count_on_the_same_room(self):
        """The room of a piece is taken before it has come, so that another sees it."""
        size, pieces, (near, far) = 20 << 20, self.b.Pieces(), socket.socketpair()
        content = os.urandom(size)
        coming = threading.Thread(target=pieces.take, args=(near, hashlib.sha256(content).hexdigest(), size), daemon=True)
        coming.start()
        new = lambda: [os.path.join(where, f) for where, _, files in os.walk(self.at_b.folder) for f in files]
        self.assertTrue(eventually(lambda: new() and os.stat(new()[0]).st_blocks * 512 >= size))
        far.sendall(content)
        coming.join(60)
        self.assertEqual(list(pieces), [hashlib.sha256(content).hexdigest()])

    def test_only_pieces_are_given(self):
        near, far = socket.socketpair()
        self.put(self.at_a, b"x")
        threading.Thread(target=self.a.give, args=(far, lambda: True), daemon=True).start()
        near.sendall(b'{"want":"' + b"0" * 64 + b'"}\n')
        self.assertEqual(struct.unpack(">q", self.b.exactly(near, 8)), (-1,))
        near.sendall(b'{"want":"../../../settings/mounted"}\n')
        far_ended = lambda: not any(t.is_alive() and t._target is self.a.give for t in threading.enumerate())
        self.assertTrue(eventually(far_ended))
        for sent in ([], struct.pack(">q", 1 << 40)):
            near, far = socket.socketpair()
            wanted = hashlib.sha256(b"y").digest()
            far.sendall(wanted + bytes(32) + (sent or struct.pack(">q", -5)))
            self.assertRaises(OSError, self.b.fetch, near, self.b.Pieces(), lambda: True)

    def test_it_waits_for_the_gate(self):
        self.put(self.at_a, b"x")
        self.both_on()
        answers, slept = ["defer", "throttle", "allow"], []
        self.link.gate = lambda: answers.pop(0)
        real, self.b.time.sleep = time.sleep, slept.append
        try:
            self.assertEqual(self.round(), "done")
        finally:
            self.b.time.sleep = real
        self.assertEqual((answers, slept), ([], [15, 15]))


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
    unittest.main(argv=sys.argv, warnings="ignore")
