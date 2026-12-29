#!/usr/bin/env bash
# Opens SwarmOS.app over the desktop of a Mac as a person would, uses its menu (a tool, Sleep, Restart, Close) and
# leaves it again. What is on the screen is asked of macOS itself (look.swift), not of SwarmOS. For a Mac to throw
# away, such as GitHub's: it opens and closes Calculator and TextEdit.
#
#   bash os/mac/test.sh os/dist/mac/SwarmOS.app [folder for the pictures]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
app=$(cd "$1" && pwd)
out=$(mkdir -p "${2:-os/dist/mac/test}" && cd "${2:-os/dist/mac/test}" && pwd)
bin=$app/Contents/MacOS/SwarmOS
work=$(mktemp -d)
state=$work/state.json
xcrun swiftc -O -o "$work/look" "$here/look.swift"

look() { "$work/look"; }
picture() { screencapture -x "$out/$1.png" 2> /dev/null || echo "No picture of $1: this Mac lets nothing look at its screen."; }
fail() {
  echo "FAIL $*"
  echo "--- on the screen:"; look || true
  echo "--- SwarmOS says:"; cat "$state" 2> /dev/null || true; echo
  echo "--- its notes:"; cat "$work/log" 2> /dev/null || true
  picture failed
  exit 1
}
tidy() { # under "set -e" a failing line here would become the result of the whole test
  set +e
  pkill -x SwarmOS
  pkill -x Calculator
  pkill -x TextEdit
  pkill -x "Swarm Browser"
  return 0
}
trap tidy EXIT

# Tries for so many seconds. Nothing here waits a fixed time for a result.
within() {
  local tries=$(($1 * 4))
  shift
  for _ in $(seq "$tries"); do
    if "$@"; then return 0; fi
    sleep 0.25
  done
  return 1
}
not() { ! "$@"; }
gone() { ! kill -0 "$1" 2> /dev/null; }
runs() { pgrep -x "$1" > /dev/null; }
on_screen() { look | grep -q "^$1|"; }
# The bar lies just over the Dock (layer 21), the picture under every window, and an open menu far above them.
bar_there() { look | awk -F'|' '$1 == "SwarmOS" && $2 == 21 { found = 1 } END { exit !found }'; }
picture_there() { look | awk -F'|' '$1 == "SwarmOS" && $2 < 0 { found = 1 } END { exit !found }'; }
menu_there() { look | awk -F'|' '$1 == "SwarmOS" && $2 > 50 { found = 1 } END { exit !found }'; }
finder_windows() { look | awk -F'|' '$1 == "Finder" && $2 == 0' | wc -l | tr -d ' '; }
tell() { "$bin" --tell "$1"; }
says() { # what SwarmOS says of itself under this name, as JSON
  rm -f "$state"
  tell state
  within 10 test -s "$state" || return 1
  python3 -c 'import json, sys; print(json.dumps(json.load(open(sys.argv[1]))[sys.argv[2]]))' "$state" "$1"
}
holds() { [ "$(says "$1")" = "$2" ]; }
names() { says "$1" | grep -q "\"$2\""; }

echo "== One app for both chips"
chips=$(lipo -archs "$bin")
[[ $chips == *arm64* && $chips == *x86_64* ]] || fail "The app is for $chips only"
codesign --verify --strict "$app" || fail "The signature is wrong: macOS would call the app damaged"
"$bin" --version
if arch -x86_64 /usr/bin/true 2> /dev/null; then
  arch -x86_64 "$bin" --version || fail "The program for Intel's chips does not run"
else
  echo "This Mac can't run programs for Intel's chips: that half was built and not run."
fi

echo "== Something is open in macOS"
defaults delete network.swarm-space.swarmos > /dev/null 2>&1 || true
pkill -x TextEdit || true
open -a Calculator
within 60 on_screen Calculator || fail "Calculator did not open in macOS"

picture 0-before
finder=$(finder_windows)

echo "== SwarmOS opens over it"
SWARMOS_TEST_STATE=$state "$bin" > "$work/log" 2>&1 &
within 60 bar_there || fail "The bar is not on the screen"
picture_there || fail "The picture is not behind the windows"
within 30 not on_screen Calculator || fail "What was open in macOS is still showing"
names before Calculator || fail "SwarmOS does not remember what it put away"
holds asleep false || fail "SwarmOS says it is asleep"
bar=$(says bar)
echo "The bar is at $bar"
[[ $bar == "[0, 0, "* ]] || fail "The bar is not along the bottom of the main screen"

echo "== The welcome comes once"
within 20 holds welcome true || fail "The welcome did not come at the first start"
picture 1-open
tell welcome-done
within 10 holds welcome false || fail "The welcome did not close"

if holds browser true; then
  echo "== Swarm Browser opens with it"
  within 90 runs "Swarm Browser" || fail "Swarm Browser did not open"
  within 20 names ours "Swarm Browser" || fail "SwarmOS does not know that it opened Swarm Browser"
else
  echo "No Swarm Browser on this Mac: SwarmOS is tried without it."
fi

echo "== The menu opens"
tell menu
within 4 menu_there || fail "The menu did not open"
picture 2-menu
within 20 not menu_there || fail "The menu did not close"

echo "== A tool opens in SwarmOS"
tell editor
within 60 runs TextEdit || fail "The text editor did not open"
within 20 names ours TextEdit || fail "SwarmOS does not know that it opened the text editor"
picture 3-tool

echo "== Sleep shows macOS, with everything left open"
tell sleep
within 20 not bar_there || fail "The bar is still on the screen"
within 20 not picture_there || fail "The picture is still on the screen"
within 30 on_screen Calculator || fail "What was open in macOS did not come back"
holds asleep true || fail "SwarmOS does not say it is asleep"
runs TextEdit || fail "Sleep closed what was open in SwarmOS"
picture 4-asleep

echo "== Opening SwarmOS again wakes it"
"$bin" || fail "A second SwarmOS did not hand over to the first"
within 20 bar_there || fail "The bar did not come back"
within 30 not on_screen Calculator || fail "What is open in macOS shows in SwarmOS after waking"
holds asleep false || fail "SwarmOS still says it is asleep"

echo "== Restart closes what SwarmOS opened and opens SwarmOS anew"
old=$(says pid)
tell restart
within 60 gone "$old" || fail "The old SwarmOS did not end"
within 30 not runs TextEdit || fail "Restart left open what SwarmOS had opened"
within 60 bar_there || fail "SwarmOS did not open again"
within 20 says pid > /dev/null || fail "The new SwarmOS does not answer"
[ "$(says pid)" != "$old" ] || fail "It is the same SwarmOS as before"
holds welcome false || fail "The welcome came a second time"
within 30 not on_screen Calculator || fail "What is open in macOS shows in SwarmOS after Restart"
if holds browser true; then within 90 runs "Swarm Browser" || fail "Swarm Browser did not open again"; fi

echo "== Close gives macOS back"
now=$(says pid)
tell close
within 60 gone "$now" || fail "SwarmOS did not end"
within 30 on_screen Calculator || fail "What was open in macOS did not come back"
not bar_there || fail "The bar is still on the screen"
if [ -d "/Applications/Swarm Browser.app" ]; then within 30 not runs "Swarm Browser" || fail "Close left Swarm Browser open"; fi
picture 5-closed
[ "$(finder_windows)" = "$finder" ] || fail "The Finder had $finder windows before SwarmOS and has $(finder_windows) after it"

echo "== Ended from outside, it gives macOS back too"
SWARMOS_TEST_STATE=$state "$bin" >> "$work/log" 2>&1 &
within 60 bar_there || fail "SwarmOS did not open a third time"
within 30 not on_screen Calculator || fail "What was open in macOS is still showing"
now=$(says pid)
kill -TERM "$now"
within 30 gone "$now" || fail "SwarmOS did not end when told to"
within 30 on_screen Calculator || fail "What was open in macOS stayed away after SwarmOS was ended"

echo "PASS"
