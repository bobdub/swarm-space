#!/usr/bin/env bash
# Installs SwarmOS.deb on this computer, opens it over a desktop as a person would, and leaves it again: on the older kind
# of desktop (X11) and on a Wayland one. For a machine to throw away with a sudo that asks nothing, such as GitHub's.
#
#   bash os/app/test.sh os/dist/SwarmOS.deb [folder for the pictures]
set -euo pipefail
deb=$(realpath "$1")
out=$(mkdir -p "${2:-os/dist/test}" && cd "${2:-os/dist/test}" && pwd)
fail() { echo "FAIL $*"; exit 1; }
trap 'kill $(jobs -p) 2> /dev/null || true' EXIT

sudo apt-get install -y "$deb"
# Nobody is there to type the password of an administrator.
printf '#!/bin/sh\nexec sudo "$@"\n' | sudo tee /usr/local/bin/pkexec > /dev/null
sudo chmod 755 /usr/local/bin/pkexec

inside() { # runs something on the screen of SwarmOS
  local keys=$XDG_RUNTIME_DIR/swarmos/keys
  env XAUTHORITY="$keys" DISPLAY=":$(xauth -f "$keys" list | sed -n 's/.*unix:\([0-9]*\) .*/\1/p' | tail -1)" "$@"
}

# A title proves little: the page has to be on screen. Where nothing is drawn yet, it has a handful of colors.
page_opens() {
  local colors=0
  for _ in $(seq 120); do
    if inside import -window root "$out/$1.png" 2> /dev/null; then
      colors=$(convert "$out/$1.png" -gravity center -crop 80%x60%+0+0 +repage -format %k info:)
      if [ "$colors" -gt 500 ] && inside xdotool search --name 'Imagination.* - Swarm Browser' > /dev/null 2>&1; then break; fi
    fi
    sleep 2
  done
  echo "$1: the page has $colors colors, on a screen of $(identify -format %wx%h "$out/$1.png")"
  [ "$colors" -gt 500 ] || fail "$1: the page is not there"
  inside xdotool search --class tint2 > /dev/null || fail "$1: the bar is not there"
}

leaves_nothing() {
  inside openbox --exit
  for _ in $(seq 60); do
    pgrep -f '/usr/bin/swarmos|usr/lib/swarmos|usr/share/swarmos|Swarm Browser|Xephyr|Xwayland' > /dev/null || { echo "$1: left, and nothing still runs"; return; }
    sleep 1
  done
  pgrep -af 'swarmos|Swarm Browser|Xephyr|Xwayland'
  fail "$1: something still runs"
}

echo "== over an X11 desktop"
Xvfb :95 -screen 0 1280x800x24 &
export DISPLAY=:95
for _ in $(seq 50); do xset q > /dev/null 2>&1 && break; sleep 0.2; done
openbox &
swarmos &
# The first start offers to install Swarm Browser.
xdotool search --sync --onlyvisible --name '^SwarmOS$' > /dev/null
for _ in $(seq 60); do
  pgrep -f -- '--button=Install:0' > /dev/null || break
  eval "$(xdotool search --onlyvisible --name '^SwarmOS$' getwindowgeometry --shell)"
  xdotool mousemove $((X + WIDTH - 60)) $((Y + HEIGHT - 45)) click 1
  sleep 1
done
page_opens x11
leaves_nothing x11

echo "== over a Wayland desktop"
unset DISPLAY
weston --backend=headless --width=1600 --height=900 --renderer=pixman --socket=swarmos-test --idle-time=0 > /dev/null 2>&1 &
for _ in $(seq 50); do [ -S "$XDG_RUNTIME_DIR/swarmos-test" ] && break; sleep 0.2; done
WAYLAND_DISPLAY=swarmos-test swarmos &
page_opens wayland
leaves_nothing wayland
