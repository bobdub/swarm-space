#!/usr/bin/env bash
# Uses the desktop of SwarmOS on two screens of different sizes, side by side: a bar and the menu on each, and windows that go
# from one to the other. The screens are made up by Xorg's dummy driver, because a virtual machine shows only one.
# It puts the desktop's files where the image has them, so it needs root and a machine to throw away, such as GitHub's.
#
#   sudo bash os/test/screens.sh [folder for the pictures]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
files=$here/../files
out=$(mkdir -p "${1:-os/dist/test}" && cd "${1:-os/dist/test}" && pwd)
work=$(mktemp -d)
trap 'kill $(jobs -p) 2> /dev/null || true; rm -rf "$work"' EXIT
fail() {
  echo "FAIL $*"
  # What the desktop says of itself, for whoever reads the log.
  echo "the window in use: $(xdotool getactivewindow 2>&1), the keys go to: $(xdotool getwindowfocus 2>&1), menus still running: $(pgrep -x jgmenu | tr '\n' ' ')"
  wmctrl -lG || true
  import -window root "$out/screens-failed.png" || true
  exit 1
}
# Waits until something is so, and says so.
check() { local name=$1; shift; for _ in $(seq 100); do "$@" 2> /dev/null && { echo "ok   $name"; return; }; sleep 0.2; done; fail "$name"; }

mkdir -p /usr/lib/swarmos /usr/share/swarmos /etc/xdg/tint2 "$work/home"
cp "$files"/usr/lib/swarmos/{bar,start-menu,start-menu-list} /usr/lib/swarmos/
cp "$files/usr/share/swarmos/jgmenurc" /usr/share/swarmos/
cp "$files/etc/xdg/tint2/tint2rc" /etc/xdg/tint2/
sed -f "$files/usr/share/swarmos/openbox.sed" /etc/xdg/openbox/rc.xml > "$work/rc.xml"

cat > "$work/xorg.conf" <<'EOF'
Section "ServerFlags"
  Option "AutoAddDevices" "false"
  Option "DontVTSwitch" "true"
EndSection
Section "Device"
  Identifier "card"
  Driver "dummy"
  VideoRam 256000
EndSection
Section "Monitor"
  Identifier "monitor"
  HorizSync 5-1000
  VertRefresh 5-200
EndSection
Section "Screen"
  Identifier "screen"
  Device "card"
  Monitor "monitor"
  DefaultDepth 24
  SubSection "Display"
    Depth 24
    Modes "1920x1080" "1280x1024"
  EndSubSection
EndSection
EOF
export DISPLAY=:96 HOME=$work/home XDG_RUNTIME_DIR=$work
Xorg "$DISPLAY" -config "$work/xorg.conf" -logfile "$work/x.log" -noreset -novtswitch vt99 > /dev/null 2>&1 &
check 'the screens are there' xset q > /dev/null
xrandr --addmode DUMMY1 1280x1024
xrandr --output DUMMY1 --mode 1280x1024 --pos 1920x0
openbox --config-file "$work/rc.xml" > /dev/null 2>&1 &
/usr/lib/swarmos/bar > /dev/null 2>&1 &

# is <window> <left> <top> <width> <height>: where a window is, its frame left out.
is() { [ "$(xwininfo -id "$1" | sed -n 's/.*Absolute upper-left [XY]: *//p; s/^  Width: //p; s/^  Height: //p' | tr '\n' ' ')" = "$2 $3 $4 $5 " ]; }
bar_at() { local bar; for bar in $(xdotool search --class tint2); do is "$bar" "$@" && return; done; return 1; }
check 'the first screen has a bar' bar_at 0 1044 1920 36
check 'the second screen has a bar' bar_at 1920 988 1280 36

# The menu's button is at the left end of each bar.
menu_from() {
  local X=-1
  xdotool mousemove $(($1 + 22)) "$2" click 1
  sleep 1
  eval "$(xdotool search --onlyvisible --class jgmenu getwindowgeometry --shell)"
  [ "$X" = "$1" ]
}
# Closes the menu as a person does, with Escape, and goes on only when it is gone: while it is open, the keys are its own.
# This Escape is also the first key the server ever gets, and that matters. At the first key the server tells every
# program that there is a keyboard, and openbox lets go of its shortcuts and takes them again. A shortcut that comes in
# that instant is not caught, and the keys of this test follow each other in milliseconds, as no person's do. So the
# first key must not be a shortcut. When openbox puts the window further down in its place, it has its shortcuts again.
close_menu() { xdotool key Escape; check "the menu closes $1" not pgrep -x jgmenu; }
not() { ! "$@" > /dev/null; }
check 'the menu opens on the second screen' menu_from 1920 1006
import -window root "$out/screens-menu.png"
close_menu 'on the second screen'
sleep 1
check 'the menu opens on the first screen' menu_from 0 1062
close_menu 'on the first screen'

# on <screen>: whether the window lies wholly on that screen.
on() { local X=0 WIDTH=0; eval "$(xdotool getwindowgeometry --shell "$window")"; case $1 in first) [ $((X + WIDTH)) -le 1920 ] ;; second) [ "$X" -ge 1920 ] ;; esac; }
full() { local WIDTH=0; on "$1" && eval "$(xdotool getwindowgeometry --shell "$window")" && case $1 in first) [ "$WIDTH" = 1920 ] ;; second) [ "$WIDTH" = 1280 ] ;; esac; }
xdotool mousemove 2600 400
xterm -T 'Second screen' &
window=$(xdotool search --sync --onlyvisible --name '^Second screen$' | tail -n 1)
check 'a window opens where the pointer is' on second
xdotool windowactivate --sync "$window"
xdotool key super+shift+Left
check 'the keys take it to the first screen' on first
xdotool key super+shift+Right
check 'and back' on second
xdotool key super+Up
check 'it fills the second screen' full second
xdotool key super+shift+Left
check 'and then the first' full first
# By its title, as with a hand.
xdotool mousemove 900 9 mousedown 1
for x in 1100 1500 1900 2300 2600; do xdotool mousemove $x 100; sleep 0.1; done
xdotool mouseup 1
check 'its title drags it to the second screen, which it fills' full second
import -window root "$out/screens.png"

xrandr --output DUMMY1 --off
one_bar() { [ "$(xdotool search --class tint2 | wc -l)" = 1 ] && bar_at 0 1044 1920 36; }
check 'one screen has one bar' one_bar
xrandr --output DUMMY1 --mode 1280x1024 --pos 1920x0
check 'and a second bar comes with the second screen' bar_at 1920 988 1280 36
echo "Both screens can be used."
