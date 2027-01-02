#!/usr/bin/env python3
"""Tries the windows of the backup (os/files/usr/lib/swarmos/backup) with a made-up desktop: what it says to the browser and the
node, and what is left of the account. The backup itself is a real one, of a home folder with a few files.

    python3 os/test/backup_test.py
"""
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

OS = pathlib.Path(__file__).resolve().parents[1]

# SwarmOS's own engine. One that can hold the account's file goes on writing beside it until it is let go.
ENGINE = r"""#!/bin/bash
case "$*" in
  "ask status") [ -e "$FAKE/engine" ] || exit 1; if [ -e "$FAKE/holds" ]; then echo '{"holds":true}'; else echo '{}'; fi ;;
  hold)
    [ -e "$FAKE/holds" ] || exit 2
    echo hold >> "$FAKE/log"; echo '{}'
    echo newer > "$HOME/.local/share/swarmos-node/swarm.db-wal"
    cat > /dev/null
    echo "let go" >> "$FAKE/log" ;;
esac
"""

# Each window takes the next answer: its exit status and what it prints. "stop" presses Stop once the work has begun.
YAD = r"""#!/bin/bash
next() { line=$(head -n 1 "$FAKE/answers"); sed -i 1d "$FAKE/answers"; }
case " $* " in
  *" --progress "*)
    if [ -e "$FAKE/stop-at" ]; then
      # However long that takes. Where the work ends without it, so does the window.
      until [ -e "$(cat "$FAKE/stop-at")" ]; do read -r -t 0.05; [ $? != 1 ] || exit 0; done
      exit 1
    fi
    cat > /dev/null; exit 0 ;;
esac
next
echo "window, node $(cat "$FAKE/node" 2> /dev/null || echo off)" >> "$FAKE/log"
[ -z "${line#* }" ] || printf '%b' "${line#* }"
exit "${line%% *}"
"""
STUBS = {
    "yad": YAD,
    "pgrep": '#!/bin/bash\n[ -e "$FAKE/browser" ]\n',
    "mountpoint": "#!/bin/bash\nexit 0\n",
    "findmnt": "#!/bin/bash\necho vfat\n",
    "systemctl": '#!/bin/bash\necho "systemctl $*" >> "$FAKE/log"\n',
    "pkexec": '#!/bin/bash\necho "pkexec $*" >> "$FAKE/log"\n[ ! -e "$FAKE/refused" ]\n',
    # "engine": SwarmOS's own, which goes on without the browser.
    "node": """#!/bin/bash
case $1 in
  start) echo on > "$FAKE/node"; if [ -e "$HOME/.config/swarmos-engine" ]; then touch "$FAKE/engine"; else touch "$FAKE/browser"; fi; echo "node start" >> "$FAKE/log" ;;
  close) [ -e "$FAKE/stubborn" ] && exit 1; rm -f "$FAKE/browser"; echo off > "$FAKE/node" ;;
  runs) [ -e "$FAKE/engine" ] ;;
  stop) rm -f "$FAKE/engine"; echo off > "$FAKE/node"; echo "node stop" >> "$FAKE/log" ;;
esac
""",
}


class Backup(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.at = pathlib.Path(self.dir.name)
        self.bin, self.home = self.at / "bin", self.at / "home"
        self.stick = self.at / "media" / "tester" / "STICK"
        self.profile = self.home / ".config" / "Swarm Browser"
        for folder in (self.bin, self.profile, self.stick, self.at / "copy"):
            folder.mkdir(parents=True)
        for name, text in {**STUBS, "swarm-node": ENGINE}.items():
            (self.bin / name).write_text(text)
            (self.bin / name).chmod(0o755)
        (self.bin / "dialogs.sh").write_text((OS / "files/usr/lib/swarmos/dialogs.sh").read_text())
        # The program as it is, looking for its parts and for drives here.
        text = (OS / "files/usr/lib/swarmos/backup").read_text()
        for old, new in (("/usr/lib/swarmos/", f"{self.bin}/"), ("/usr/lib/swarm-node/swarm-node", f"{self.bin}/swarm-node"), ("/usr/bin/pkexec", f"{self.bin}/pkexec"),
                         ('"/run/media/$USER"/*/', ""), ('"/media/$USER"', f'"{self.at}/media/$USER"'),
                         ("/var/lib/swarmos/snapshot/newest", f"{self.at}/copy")):
            self.assertIn(old, text)
            text = text.replace(old, new)
        self.program = self.bin / "backup"
        self.program.write_text(text)
        self.program.chmod(0o755)
        (self.profile / "account").write_text("mine")
        self.browser(True)

    def tearDown(self):
        self.dir.cleanup()

    def browser(self, runs):
        (self.at / "node").write_text("on" if runs else "off")
        (self.at / "browser").touch() if runs else (self.at / "browser").unlink(missing_ok=True)

    def run_with(self, *answers):
        (self.at / "answers").write_text("".join(f"{line}\n" for line in answers) + "1 \n")
        (self.at / "log").write_text("")
        env = {"PATH": f"{self.bin}:/usr/bin:/bin", "HOME": str(self.home), "USER": "tester", "FAKE": str(self.at), "LANG": "C.UTF-8", "TZ": "UTC"}
        subprocess.run([str(self.program)], env=env, check=False, stdin=subprocess.DEVNULL)
        return (self.at / "log").read_text().splitlines()

    def node(self):
        return (self.at / "node").read_text().strip()

    def make(self, browser=True):
        words = ["0 make", f"0 {self.stick}", "0 backup-pass\\nbackup-pass\\n"]
        return self.run_with(*words, *(["0 "] if browser else []), "0 ")

    def put_back(self, *after, password="backup-pass"):
        made = next(self.stick.glob("SwarmOS backup *"))
        return self.run_with("0 restore", f"0 {made}", f"0 {password}\\n", "0 ", *after)

    def test_a_backup_goes_back_on_swarm(self):
        log = self.make()
        self.assertEqual(len(list(self.stick.glob("SwarmOS backup *"))), 1)
        self.assertEqual(log.count("node start"), 1)
        # Before the window that says it is made, which may stay open for long.
        self.assertEqual(log[log.index("node start") + 1], "window, node on")

    def test_also_when_it_could_not_be_made(self):
        self.stick.chmod(0o555)
        if os.access(self.stick, os.W_OK):  # root writes anywhere
            self.stick.chmod(0o755)
            (self.bin / "gpg").write_text("#!/bin/bash\nexit 2\n")
            (self.bin / "gpg").chmod(0o755)
        self.make()
        self.stick.chmod(0o755)
        self.assertEqual(list(self.stick.glob("*/backup.00*not*")), [])
        self.assertEqual(self.node(), "on")

    def test_a_browser_that_was_off_stays_off(self):
        self.browser(False)
        self.assertNotIn("node start", self.make(browser=False))
        self.assertEqual(self.node(), "off")

    def test_putting_one_back_goes_back_on_swarm_unless_it_restarts(self):
        self.make()
        (self.profile / "account").write_text("newer")
        log = self.put_back("1 ")
        self.assertEqual((self.profile / "account").read_text(), "mine")
        self.assertEqual(log.count("node start"), 1)
        log = self.put_back("0 ")
        self.assertIn("systemctl reboot", log)
        self.assertNotIn("node start", log)

    def live_in_swarmos(self, account):
        self.browser(False)
        (self.at / "engine").touch()
        (self.home / ".config/swarmos-engine").write_text("here")
        (self.home / ".local/share/swarmos-node").mkdir(parents=True, exist_ok=True)
        (self.home / ".local/share/swarmos-node/swarm.db").write_text(account)

    def test_an_account_that_lives_in_swarmos_is_stopped_copied_and_put_back(self):
        self.live_in_swarmos("first")
        log = self.make()
        self.assertLess(log.index("node stop"), log.index("node start"))
        self.live_in_swarmos("second")
        self.put_back("1 ")
        self.assertEqual((self.home / ".local/share/swarmos-node/swarm.db").read_text(), "first")
        self.assertTrue((self.at / "engine").exists())

    def open_with_an_engine_that_holds(self):
        self.live_in_swarmos("first")
        (self.at / "holds").touch()
        self.browser(True)
        data = self.profile / "IndexedDB/https_x.indexeddb.leveldb"
        data.mkdir(parents=True, exist_ok=True)
        for name in ("000005.ldb", "000006.log", "CURRENT"):
            (data / name).write_text(name)
        (self.profile / "Code Cache").mkdir(exist_ok=True)
        (self.profile / "Code Cache/much").write_text("much")
        return data

    def test_with_an_engine_that_holds_the_browser_stays_open_and_swarm_goes_on(self):
        data = self.open_with_an_engine_that_holds()
        log = self.make(browser=False)
        self.assertEqual(len(list(self.stick.glob("SwarmOS backup *"))), 1)
        self.assertEqual([line for line in log if not line.startswith("window")], ["hold", "let go"])
        self.assertTrue((self.at / "browser").exists())
        self.assertFalse((self.home / ".cache/swarmos-backup").exists())
        for name in data.iterdir():
            name.write_text("newer")
        (self.profile / "account").write_text("newer")
        self.live_in_swarmos("second")
        self.put_back("1 ")
        self.assertEqual({each.name: each.read_text() for each in data.iterdir()}, {name: name for name in ("000005.ldb", "000006.log", "CURRENT")})
        self.assertEqual((self.profile / "account").read_text(), "mine")
        self.assertEqual(self.profile.stat().st_mode & 0o777, 0o700)
        self.assertFalse((self.profile / "Code Cache").exists())
        node = self.home / ".local/share/swarmos-node"
        self.assertEqual([(each.name, each.read_text()) for each in node.iterdir()], [("swarm.db", "first")])

    def test_what_can_not_be_linked_is_copied(self):
        data = self.open_with_an_engine_that_holds()
        # Links one of them, as on a drive that has no room for more links.
        (self.bin / "cp").write_text('#!/bin/bash\n/usr/bin/cp "$@" || exit\n[ "$1" != -l ]\n')
        (self.bin / "cp").chmod(0o755)
        self.make(browser=False)
        (data / "000005.ldb").write_text("newer")
        self.put_back("1 ")
        self.assertEqual((data / "000005.ldb").read_text(), "000005.ldb")

    def test_an_engine_that_ends_meanwhile_leaves_no_backup(self):
        self.open_with_an_engine_that_holds()
        (self.bin / "tar").write_text('#!/bin/bash\ncase " $* " in *" -cf "*) rm -f "$FAKE/engine" ;; esac\nexec /usr/bin/tar "$@"\n')
        (self.bin / "tar").chmod(0o755)
        self.make(browser=False)
        self.assertEqual(list(self.stick.iterdir()), [])
        self.assertFalse((self.home / ".cache/swarmos-backup").exists())

    def test_a_backup_from_before_the_move_has_the_account_in_the_browser_again(self):
        self.make()
        self.live_in_swarmos("moved")
        self.put_back("1 ")
        self.assertFalse((self.home / ".config/swarmos-engine").exists())
        self.assertFalse((self.home / ".local/share/swarmos-node").exists())
        self.assertTrue((self.at / "browser").exists())

    def test_one_that_can_not_be_put_back_leaves_the_account_in_swarmos(self):
        self.make()
        self.live_in_swarmos("moved")
        (self.bin / "tar").write_text('#!/bin/bash\ncase " $* " in *" -xf "*) /usr/bin/tar "$@"; exit 2 ;; *) exec /usr/bin/tar "$@" ;; esac\n')
        (self.bin / "tar").chmod(0o755)
        self.put_back("0 ")
        self.assertEqual((self.home / ".local/share/swarmos-node/swarm.db").read_text(), "moved")
        self.assertTrue((self.home / ".config/swarmos-engine").exists())
        self.assertTrue((self.at / "engine").exists())

    def test_a_wrong_password_leaves_the_browser_open(self):
        self.make()
        self.assertNotIn("node start", self.put_back("0 ", password="another"))
        self.assertEqual(self.node(), "on")

    def test_stopped_half_way_the_account_of_now_is_back_before_the_node_starts(self):
        self.make()
        (self.profile / "account").write_text("newer")
        # A tar that has begun to put things in place, and takes its time.
        (self.bin / "tar").write_text('#!/bin/bash\ncase " $* " in *" -xf "*) mkdir -p "$HOME/.config/Swarm Browser"; touch "$HOME/.config/Swarm Browser/half"; exec sleep infinity ;; *) exec /usr/bin/tar "$@" ;; esac\n')
        (self.bin / "tar").chmod(0o755)
        (self.at / "stop-at").write_text(str(self.profile / "half"))
        log = self.put_back()
        self.assertEqual((self.profile / "account").read_text(), "newer")
        self.assertFalse((self.profile / "half").exists())
        self.assertFalse(self.profile.with_name("Swarm Browser.before-backup").exists())
        self.assertEqual(log.count("node start"), 1)

    def test_stopped_once_it_is_in_place_the_account_of_the_backup_stays(self):
        self.make()
        (self.profile / "account").write_text("newer")
        (self.bin / "rm").write_text('#!/bin/bash\ncase "$*" in *before-backup.done) [ ! -e "$HOME/.config/Swarm Browser.before-backup.done" ] || { touch "$FAKE/deleting"; exec sleep infinity; } ;; esac\nexec /usr/bin/rm "$@"\n')
        (self.bin / "rm").chmod(0o755)
        (self.at / "stop-at").write_text(str(self.at / "deleting"))
        log = self.put_back()
        self.assertEqual((self.profile / "account").read_text(), "mine")
        self.assertEqual(log.count("node start"), 1)

    def test_going_back_to_the_account_of_before_an_update(self):
        (self.at / "copy" / "when").write_text("1798761600\n24.04\n-\naccount\n")
        log = self.run_with("0 account", "0 ", "1 ")
        self.assertEqual(log.count("node start"), 1)
        (self.at / "refused").touch()
        self.assertEqual(self.run_with("0 account", "0 ", "0 ").count("node start"), 1)
        (self.at / "refused").unlink()
        # The settings alone need no browser closed.
        self.assertNotIn("node start", self.run_with("0 settings", "0 ", "1 "))


if __name__ == "__main__":
    unittest.main(argv=[sys.argv[0], "-v"])
