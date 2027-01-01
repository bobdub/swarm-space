#!/usr/bin/env python3
"""Tries who is this computer's node (os/files/usr/lib/swarmos/node): the browser or SwarmOS's own engine, with made-up ones.

    python3 os/test/node_test.py
"""
import os
import pathlib
import stat
import subprocess
import tempfile
import unittest

OS = pathlib.Path(__file__).resolve().parents[1]


class Node(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.at = pathlib.Path(self.dir.name)
        self.home, self.run, self.engine, self.browser = (self.at / name for name in ("home", "run", "engine", "browser"))
        for folder in (self.home, self.run, self.at / "bin"):
            folder.mkdir()
        self.lives = self.home / ".config/swarmos-engine"
        text = (OS / "files/usr/lib/swarmos/node").read_text()
        for old, new in (("app=/usr/lib/swarm-node", f"app={self.engine}"), ("/opt/Swarm Browser/resources", str(self.browser))):
            self.assertIn(old, text)
            text = text.replace(old, new)
        self.program(self.at / "bin/node", text)
        self.program(self.at / "bin/systemctl", '#!/bin/bash\necho "$*" >> "$LOG"\n')

    def tearDown(self):
        self.dir.cleanup()

    def program(self, path, text):
        path.write_text(text)
        path.chmod(0o755)

    def have(self, *, engine=False, browser=(), data=False):
        if engine:
            self.engine.mkdir()
            # It takes an account over once it was started for that.
            self.program(self.engine / "swarm-node", '#!/bin/bash\necho "ask $*" >> "$LOG"\n[ ! -e "$XDG_RUNTIME_DIR/swarm-node-move" ] || [ -e "$XDG_RUNTIME_DIR/deaf" ] || echo \'{"moving":true}\'\n')
        self.browser.mkdir()
        for name in browser:
            (self.browser / name).touch()
        if data:
            (self.home / ".config/Swarm Browser/IndexedDB/https_swarm.localhost_0.indexeddb.leveldb").mkdir(parents=True)

    def node(self, *words, said=""):
        log = self.at / "log"
        log.write_text("")
        env = {"PATH": f"{self.at}/bin:/usr/bin:/bin", "HOME": str(self.home), "XDG_RUNTIME_DIR": str(self.run), "LOG": str(log)}
        code = subprocess.run([str(self.at / "bin/node"), *words], env=env, input=said, text=True, check=False).returncode
        return code == 0, log.read_text().splitlines()

    def test_without_the_engine_it_is_the_browser(self):
        self.have(browser=["swarmos-node", "swarmos-window"])
        self.assertEqual(self.node("start"), (True, ["--user start --no-block swarmos-node"]))
        self.assertFalse(self.node("movable")[0])
        self.assertFalse(self.lives.exists())

    def test_an_account_in_the_browser_stays_there_until_it_is_moved(self):
        self.have(engine=True, browser=["swarmos-node", "swarmos-window"], data=True)
        self.assertEqual(self.node("start"), (True, ["--user start --no-block swarmos-node"]))
        self.assertTrue(self.node("movable")[0])
        self.assertTrue(self.node("move")[0])
        self.assertFalse(self.lives.exists(), "only the engine says that it has it")
        self.lives.write_text("there")
        self.assertEqual(self.node("start"), (True, ["--user start --no-block swarm-node"]))
        self.assertFalse(self.node("movable")[0])
        self.assertFalse(self.node("move")[0])

    def test_a_new_computer_has_it_in_swarmos(self):
        self.have(engine=True, browser=["swarmos-node", "swarmos-window"])
        done, log = self.node("account", "ada_1", said="zyx87654\n")
        self.assertTrue(done)
        self.assertEqual(log, ["--user start --no-block swarm-node", "ask ask account"])
        self.assertEqual(self.lives.read_text(), f"{self.engine}\n")
        waiting = self.run / "swarmos-node-account"
        self.assertEqual(waiting.read_text(), "ada_1\nzyx87654\n")
        self.assertEqual(stat.S_IMODE(os.stat(waiting).st_mode), 0o600)

    def test_an_older_browser_can_not_show_it(self):
        self.have(engine=True, browser=["swarmos-node"])
        self.assertEqual(self.node("start"), (True, ["--user start --no-block swarmos-node"]))
        self.assertFalse(self.lives.exists())

    def test_the_browser_is_closed_and_not_its_helpers(self):
        """Without them it falls over, and the service then starts it again in the middle of what it was closed for."""
        self.have(browser=["swarmos-node"])
        main = subprocess.Popen(["sleep", "600"])
        helper = subprocess.Popen(["bash", "-c", "read", "helper", "--type=renderer"], stdin=subprocess.PIPE)
        try:
            # Each of them for as long as it lives. The helper goes with the browser, as it does in Chromium.
            self.program(self.at / "bin/pgrep", f"""#!/bin/bash
echo "pgrep $*" >> "$LOG"
grep -q '^State:.[^Z]' /proc/{main.pid}/status 2> /dev/null && printf '%s\\n' {helper.pid} {main.pid}
""")
            done, log = self.node("close")
            self.assertTrue(done)
            self.assertEqual(log[0], "--user stop swarmos-node")
            self.assertEqual(main.wait(10), -15)
            self.assertIsNone(helper.poll())
        finally:
            for each in (main, helper):
                each.kill()
                each.communicate()


if __name__ == "__main__":
    unittest.main()
