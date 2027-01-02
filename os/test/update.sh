#!/usr/bin/env bash
# Gives the SwarmOS that is published now the small update made from these files (os/apps/system), as a person's gets it:
# by the swarm-get that is in it, with Swarm Browser open. Then the updated SwarmOS has to do everything a new image has
# to (look.sh). Last comes an update that keeps the desktop from starting, which has to be taken back by itself.
# No image is built for this, so it takes minutes where boot.sh takes an hour.
#
#   bash os/test/update.sh [folder for pictures and logs, default os/dist/test] [image, default the published one]
#
# SWARM_ENGINE=<folder> has the package of SwarmOS's own engine (os/apps/node). Then it comes with the update, and the newest Swarm
# Browser too, and the SWARM account moves into SwarmOS (look-node.sh).
set -euo pipefail
out=$(mkdir -p "${1:-os/dist/test}" && cd "${1:-os/dist/test}" && pwd)
here=$(cd "$(dirname "$0")" && pwd)
iso=${2:-}
. "$here/machine.sh"
work=$(mktemp -d)
server=
trap '[ -z "$server" ] || kill "$server" 2> /dev/null || true; rm -rf "${work:?}"' EXIT

if [ -z "$iso" ]; then
  echo "== the published SwarmOS"
  from=$(cat "$here/../files/usr/share/swarmos/system-from")
  bash "$here/../signing-key.sh" > "$work/ours.pem"
  # Another one may be published at this moment, and then the first is gone.
  for try in 1 2 3; do
    curl -fsSL --retry 3 -o "$work/swarmos.json" "$from/swarmos$suffix.json"
    "$here/../files/usr/lib/swarmos/verify-system" "$work/swarmos.json" "$work/ours.pem" > "$work/plan" 2> /dev/null
    read -r version _ sum < "$work/plan"
    iso=$work/SwarmOS.iso
    if tail -n +2 "$work/plan" | while read -r name _; do curl -fsSL --retry 3 "$from/$name"; done > "$iso" &&
      [ "$(sha256sum "$iso" | cut -d' ' -f1)" = "$sum" ]; then break; fi
    [ "$try" != 3 ] || { echo "The published SwarmOS could not be fetched."; exit 1; }
    sleep 60
  done
  echo "It is $version."
  if [[ $version < $(cat "$here/../apps/system/needs") ]]; then
    echo "::notice::This update needs a newer image than the published one ($version), so it can't be tried on that. The image has to be built for it: raise the number in os/image."
    exit 0
  fi
fi

stick=$out/stick.img
cp --sparse=always "$iso" "$stick"
truncate -s 8G "$stick"
cp "$variables" "$out/vars.fd"

# Our releases lie side by side, as on GitHub, signed with a key made here. publish <folder with the packages>
openssl genrsa -out "$work/key.pem" 2048 2> /dev/null
openssl rsa -in "$work/key.pem" -pubout -out "$work/key.pub" 2> /dev/null
publish() {
  bash "$here/../apps/release.sh" "$1" "$work/site/swarm-apps"
  openssl dgst -sha256 -sign "$work/key.pem" -out "$work/signature" "$work/site/swarm-apps/swarm-apps.list"
  node "$here/../../scripts/app-release.mjs" seal "$work/site/swarm-apps/swarm-apps.list" "$work/signature" "$work/site/swarm-apps/swarm-apps.json"
}
SWARM_APP_VERSION=2098.01.01.0000 bash "$here/../apps/system/build.sh" "$work/good"
SWARM_APP_VERSION=2099.01.01.0000 bash "$here/../apps/system/build.sh" "$work/broken"
# The apps are published together, and some of the desktop's services come with the Personal Server.
for to in good broken; do bash "$here/../apps/personal-server/build.sh" "$work/$to"; done
if [ -n "${SWARM_ENGINE:-}" ]; then
  for to in good broken; do cp "$SWARM_ENGINE"/Swarm-Node* "$work/$to/"; done
  # The browser as it is published, in a list with the signature that is believed here.
  at=$(sed 's#/[^/]*$#/swarm-browser#' "$here/../files/usr/share/swarmos/system-from") to=$work/site/swarm-browser
  mkdir -p "$to"
  curl -fsSL --retry 3 -o "$work/theirs.json" "$at/swarm-browser-desktop.json"
  jq -ej .list "$work/theirs.json" > "$to/swarm-browser-desktop.list"
  for file in $(jq -r '.files | keys[] | select(test("\\.deb$"))' "$to/swarm-browser-desktop.list"); do curl -fsSL --retry 3 -o "$to/$file" "$at/$file"; done
  openssl dgst -sha256 -sign "$work/key.pem" -out "$work/signature" "$to/swarm-browser-desktop.list"
  node "$here/../../scripts/app-release.mjs" seal "$to/swarm-browser-desktop.list" "$work/signature" "$to/swarm-browser-desktop.json"
fi
dpkg-deb -R "$work/broken/Swarm-System.deb" "$work/opened"
printf '#!/bin/sh\nexit 1\n' > "$work/opened/usr/lib/swarmos/session"
dpkg-deb --root-owner-group --build "$work/opened" "$work/broken/Swarm-System.deb" > /dev/null
publish "$work/good"
port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$work/site" > /dev/null 2>&1 &
server=$!

# told <script> [mark]: what runs inside at the next start. With a mark, SwarmOS trusts the test's key and asks this computer.
told() {
  printf '%s\n' \
    'd /home/swarm/.config 0755 swarm swarm' \
    'd /home/swarm/.config/openbox 0755 swarm swarm' \
    "f+~ /home/swarm/.config/openbox/autostart 0644 swarm swarm - $(base64 -w0 "$here/$1")" > "$out/tmpfiles.extra"
  [ -z "$slow" ] || echo 'f /etc/swarmos-test-slow' >> "$out/tmpfiles.extra"
  [ -z "${2:-}" ] || printf '%s\n' \
    "f+~ /run/swarmos-test-key 0644 root root - $(base64 -w0 "$work/key.pub")" \
    "f+~ /run/swarmos-test-from 0644 root root - $(echo "http://10.0.2.2:$port/swarmos" | base64 -w0)" \
    "f+ /run/swarmos-test-update 0644 root root - $2" >> "$out/tmpfiles.extra"
}

# A stick for the full backup, as people have them.
truncate -s 3G "$out/other.img"
mkfs.vfat -F 32 -n SWARMTEST "$out/other.img" > /dev/null
told look-update.sh good
start small "${uefi[@]}" -drive "if=none,id=other,format=raw,file=$out/other.img" \
  -device qemu-xhci,id=sockets -device usb-storage,bus=sockets.0,drive=other,removable=on
rm -f "$out/other.img"

told look.sh
start after "${uefi[@]}"
grep -aq '^swarmos-test: ok   the password opened the stick' "$out/after.log" || { echo "Nothing asked for the password."; exit 1; }

if [ -n "${SWARM_ENGINE:-}" ]; then
  echo "== the SWARM account moves into SwarmOS"
  told look-node.sh
  start moves "${uefi[@]}"
  start moved "${uefi[@]}"
fi

echo "== an update that does not start"
publish "$work/broken"
told look-update.sh broken
start broken "${uefi[@]}"
whole=$minutes
minutes=3
for try in 1 2; do
  echo "This start has no desktop, and is switched off after $minutes minutes."
  if start "dark-$try" "${uefi[@]}"; then echo "The broken update did not break it, so nothing is tried here."; exit 1; fi
done
minutes=$whole
told look-update.sh mended
# Switched off at the wrong moment, a dark start leaves the lock of xauth behind. Here it always does.
echo 'f /home/swarm/.Xauthority-c 0600 swarm swarm' >> "$out/tmpfiles.extra"
start mended "${uefi[@]}"
rm -f "$stick" "$out/vars.fd" "$out/monitor" "$out/tmpfiles.extra"
echo "The published SwarmOS took the update without a new image, did all that a new image has to, and took back an update that did not start."
