#!/usr/bin/env bash
# Tries SwarmOS.rpm in Fedora, the way test.sh does on the computer itself. Runs as root in a container to throw away
# (.github/workflows/swarmos.yml), and tests as an ordinary person, because Chromium's sandbox takes no root.
#
#   bash os/app/test-fedora.sh <SwarmOS.rpm> <folder for the pictures>
set -euo pipefail
dnf install -y /usr/bin/{sudo,Xvfb,weston,xdotool,import,convert,identify,openbox,tint2,wmctrl,xauth,xset,pgrep,runuser} dejavu-sans-fonts
useradd -m someone
echo 'someone ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/someone
run=/run/user/$(id -u someone)
install -d -o someone -m 700 "$run"
install -d -o someone "$2"
status=0
runuser -u someone -- env HOME=/home/someone XDG_RUNTIME_DIR="$run" bash "$(dirname "$0")/test.sh" "$1" "$2" || status=$?
chmod -R a+rwX "$2"
exit $status
