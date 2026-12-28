#!/usr/bin/env bash
# For one run only, and then deleted: finds out why "the keys take it to the first screen" in screens.sh fails on ARM.
# It ends the menu with a signal, as screens.sh did, again and again, and says how often the menu is still there when
# the next key would be pressed, and what it is doing then.
#
#   sudo bash os/test/probe.sh <rounds>
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
files=$here/../files
work=$(mktemp -d)
trap 'kill $(jobs -p) 2> /dev/null; pkill -9 -x jgmenu; rm -rf "$work"' EXIT
mkdir -p /usr/lib/swarmos /usr/share/swarmos /etc/xdg/tint2 "$work/home"
cp "$files"/usr/lib/swarmos/{bar,start-menu,start-menu-list} /usr/lib/swarmos/
cp "$files/usr/share/swarmos/jgmenurc" /usr/share/swarmos/
cp "$files/etc/xdg/tint2/tint2rc" /etc/xdg/tint2/
sed -f "$files/usr/share/swarmos/openbox.sed" /etc/xdg/openbox/rc.xml > "$work/rc.xml"
printf 'Section "ServerFlags"\n Option "AutoAddDevices" "false"\n Option "DontVTSwitch" "true"\nEndSection\nSection "Device"\n Identifier "card"\n Driver "dummy"\n VideoRam 256000\nEndSection\nSection "Screen"\n Identifier "screen"\n Device "card"\n DefaultDepth 24\n SubSection "Display"\n  Depth 24\n  Modes "1920x1080"\n EndSubSection\nEndSection\n' > "$work/xorg.conf"
export DISPLAY=:97 HOME=$work/home XDG_RUNTIME_DIR=$work
Xorg "$DISPLAY" -config "$work/xorg.conf" -logfile "$work/x.log" -noreset -novtswitch vt98 > /dev/null 2>&1 &
for _ in $(seq 200); do xset q > /dev/null 2>&1 && break; sleep 0.2; done
openbox --config-file "$work/rc.xml" > /dev/null 2>&1 &
/usr/lib/swarmos/bar > /dev/null 2>&1 &
for _ in $(seq 300); do xdotool search --class tint2 > /dev/null 2>&1 && break; sleep 0.2; done
sleep 1
opened=0 late=0 stuck=0
for round in $(seq "$1"); do
  [ $((round % 2)) = 0 ] || rm -rf "$HOME/.cache/jgmenu"
  xdotool mousemove 22 1062 click 1
  sleep 1
  xdotool search --onlyvisible --class jgmenu > /dev/null 2>&1 || { pkill -9 -x jgmenu; sleep 1; continue; }
  opened=$((opened + 1))
  pkill -x jgmenu
  sleep 0.5
  if pid=$(pgrep -x jgmenu | head -n 1) && [ -n "$pid" ]; then
    late=$((late + 1))
    echo "round $round: the menu ($pid) is still there half a second after the signal"
    for task in /proc/"$pid"/task/*; do
      echo "  thread ${task##*/}: $(grep '^State' "$task/status" 2> /dev/null | tr -s '\t ' ' '), in system call $(cut -d' ' -f1 "$task/syscall" 2> /dev/null)"
      sed 's/^/    /' "$task/stack" 2> /dev/null | head -n 6
    done
    sleep 2.5
    if pgrep -x jgmenu > /dev/null; then
      stuck=$((stuck + 1))
      # Does it still take the keys? Escape closes a menu that listens.
      xdotool key Escape
      sleep 0.5
      echo "  and after three seconds. Escape $(pgrep -x jgmenu > /dev/null && echo 'does not close it' || echo 'closes it')."
      pkill -9 -x jgmenu
    fi
  fi
  sleep 0.6
done
echo "The menu opened $opened times and was ended with a signal each time: $late times it was still there half a second later, $stuck times after three seconds."
