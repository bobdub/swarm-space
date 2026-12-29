#!/usr/bin/env bash
# Installs SwarmOS.deb or SwarmOS.rpm on this computer, opens it over a desktop as a person would, uses its menu (Sleep,
# Restart, Close) and leaves it again: on the older kind of desktop (X11) and on a Wayland one. For a machine to throw
# away with a sudo that asks nothing, such as GitHub's. Fedora is such a machine in a container (fedora.sh).
#
#   bash os/app/test.sh <SwarmOS.deb or SwarmOS.rpm> [folder for the pictures]
#
# With SWARMOS_VERSION set, the package that is installed has to say that version: swarm-get goes by it.
set -euo pipefail
package=$(realpath "$1")
out=$(mkdir -p "${2:-os/dist/test}" && cd "${2:-os/dist/test}" && pwd)
fail() {
  echo "FAIL $*"
  # What is open, on the desktop underneath and in SwarmOS, for whoever reads the log.
  [ -z "${DISPLAY:-}" ] || { wmctrl -lx; import -window root "$out/failed-underneath.png"; } || true
  { inside wmctrl -lx; inside import -window root "$out/failed.png"; } 2> /dev/null || true
  pgrep -af 'yad|usr/lib/swarmos' || true
  exit 1
}
trap 'kill $(jobs -p) 2> /dev/null || true' EXIT

case $package in
  *.rpm)
    sudo dnf install -y "$package"
    installed=$(rpm -q --queryformat '%{VERSION}' swarmos)
    ;;
  *)
    sudo apt-get install -y "$package"
    installed=$(dpkg-query -W -f '${Version}' swarmos)
    ;;
esac
[ -z "${SWARMOS_VERSION:-}" ] || [ "$installed" = "$SWARMOS_VERSION" ] || fail "the package says version $installed, not $SWARMOS_VERSION"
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

# pick <points>: opens the menu with its button on the bar, and presses the line that many points above its lower edge.
pick() {
  local X Y WIDTH HEIGHT menu=
  eval "$(inside xdotool getdisplaygeometry --shell)"
  for _ in $(seq 30); do
    inside xdotool mousemove 22 $((HEIGHT - 18)) click 1
    sleep 1
    menu=$(inside xdotool search --onlyvisible --class jgmenu 2> /dev/null | head -n 1) || true
    [ -z "$menu" ] || break
  done
  [ -n "$menu" ] || fail "the menu does not open"
  [ -z "${2:-}" ] || inside import -window root "$out/$2.png"
  eval "$(inside xdotool getwindowgeometry --shell "$menu")"
  inside xdotool mousemove $((X + 90)) $((Y + HEIGHT - $1))
  sleep 0.5
  inside xdotool click 1
}
restart=94 sleep=59 close=24

server() { pgrep -x 'Xephyr|Xwayland' | tr '\n' ' ' || true; }

# The menu is the image's, without what belongs to the system underneath, and nothing in it reaches the computer.
menu_works() {
  local list before line
  list=$(SWARMOS_GUEST=1 /usr/lib/swarmos/start-menu-list)
  for line in "Tools," "Applications," "Settings," "Calculator," "Restart SwarmOS,/usr/lib/swarmos/power restart," \
    "Sleep,/usr/lib/swarmos/power sleep," "Close SwarmOS,/usr/lib/swarmos/power close,"; do
    grep -q "^$line" <<< "$list" || fail "the menu has no line $line"
  done
  ! grep -Ei 'systemctl|poweroff|reboot|suspend|/software|/updates|app-center' <<< "$(cut -d, -f1,2 <<< "$list")" ||
    fail "the menu has something of the computer's"

  # Sleep shows the desktop underneath and leaves everything open. On X11 the window is put away, and starting SwarmOS
  # again brings it back. This Wayland desktop is neither GNOME nor KDE, so there SwarmOS says how to get there.
  before=$(server)
  pick $sleep "$1-menu"
  if [ "$1" = x11 ]; then
    for _ in $(seq 20); do xdotool search --onlyvisible --class Xephyr > /dev/null 2>&1 || break; sleep 0.5; done
    ! xdotool search --onlyvisible --class Xephyr > /dev/null 2>&1 || fail "$1: Sleep did not put SwarmOS away"
    swarmos
    for _ in $(seq 20); do xdotool search --onlyvisible --class Xephyr > /dev/null 2>&1 && break; sleep 0.5; done
    xdotool search --onlyvisible --class Xephyr > /dev/null 2>&1 || fail "$1: SwarmOS did not come back from Sleep"
  else
    for _ in $(seq 20); do pgrep -f 'text=Press Alt\+Tab' > /dev/null && break; sleep 0.5; done
    pkill -f 'text=Press Alt\+Tab' || fail "$1: Sleep said nothing"
  fi
  # Asked more than once: a window that is just closing, as the one above, makes the search itself fail.
  local open=
  for _ in $(seq 20); do
    if inside xdotool search --name 'Imagination.* - Swarm Browser' > /dev/null 2>&1; then open=1; break; fi
    sleep 0.5
  done
  [ "$(server)" = "$before" ] && [ -n "$open" ] || fail "$1: Sleep closed something"
  echo "$1: Sleep left everything open"

  # Restart closes SwarmOS and opens it anew, with a new screen.
  pick $restart
  for _ in $(seq 60); do [ -n "$(server)" ] && [ "$(server)" != "$before" ] && break; sleep 0.5; done
  [ -n "$(server)" ] && [ "$(server)" != "$before" ] || fail "$1: Restart did not open SwarmOS anew"
  page_opens "$1-restarted"
  [ "$(inside xdotool search --class tint2 | wc -l)" -le 2 ] || fail "$1: there is more than one bar after Restart"
}

leaves_nothing() {
  pick $close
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
# A bar of the desktop underneath, which SwarmOS has to leave alone. Fedora has none, so there it is a copy of the one
# SwarmOS brought, in a place of its own: what still runs from SwarmOS's folders counts as SwarmOS not having left.
underneath=$(command -v tint2) || { underneath=$(mktemp -d)/tint2; cp /usr/lib/swarmos/tint2 "$underneath"; }
"$underneath" > /dev/null 2>&1 &
own_bar=$!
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
menu_works x11
leaves_nothing x11
kill -0 $own_bar 2> /dev/null || fail "x11: SwarmOS ended the bar of the desktop underneath"
kill $own_bar

echo "== over a Wayland desktop"
unset DISPLAY
weston --backend=headless --width=1600 --height=900 --renderer=pixman --socket=swarmos-test --idle-time=0 > /dev/null 2>&1 &
for _ in $(seq 50); do [ -S "$XDG_RUNTIME_DIR/swarmos-test" ] && break; sleep 0.2; done
WAYLAND_DISPLAY=swarmos-test swarmos &
page_opens wayland
menu_works wayland
leaves_nothing wayland

# Last, because it leaves a made-up Swarm Browser behind: newer versions from the terminal.
echo "== swarm-get"
sudo bash "$(dirname "$0")/../test/swarm-get.sh" "$(realpath "$1")"
