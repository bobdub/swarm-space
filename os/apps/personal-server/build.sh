#!/usr/bin/env bash
# Builds the Personal Server as an application of its own: Swarm-Personal-Server.deb, the package swarm-personal-server.
# It is the first app that reaches a SwarmOS in use through "sudo swarm-get upgrade", with no new image (bobdub asked
# for that on 29 December 2026). Its files are the ones of the image, in os/files, so the two never differ. The image
# is built with this package in it (os/build.sh).
#
#   bash os/apps/personal-server/build.sh [folder for the result, default os/dist]
#
# A change to the Personal Server needs a higher number in the file "version" beside this, or no SwarmOS takes it.
# SWARM_APP_VERSION=<version> is for the tests. Beside the package it writes Swarm-Personal-Server.app, the entry for
# the signed list of our apps (os/apps/release.sh).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=$(mkdir -p "${1:-$here/../../dist}" && cd "${1:-$here/../../dist}" && pwd)
shared=$here/../../files
version=${SWARM_APP_VERSION:-$(cat "$here/version")}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "The version has three numbers, like 1.0.0." >&2; exit 1; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
root=$work/root
install -D "$shared/usr/lib/swarmos/personal-server" "$root/usr/lib/swarmos/personal-server"
install "$shared/usr/lib/swarmos/personal-server-run" "$root/usr/lib/swarmos/personal-server-run"
install -D -m 644 "$shared/usr/lib/systemd/user/swarmos-personal-server.service" "$root/usr/lib/systemd/user/swarmos-personal-server.service"
install -m 644 "$shared/usr/lib/systemd/user/swarmos-signaling.service" "$root/usr/lib/systemd/user/swarmos-signaling.service"
mkdir "$root/DEBIAN"
cat > "$root/DEBIAN/control" <<CONTROL
Package: swarm-personal-server
Version: $version
Architecture: all
Maintainer: Swarm Space <noreply@swarm-space.invalid>
Depends: python3, bindfs, yad, xclip, curl
Section: net
Priority: optional
Description: Personal Server for SwarmOS
 A server of the person's own for SWARM's encrypted storage, with a drive of its own in Files.
CONTROL
chmod -R go-w "$root"
SOURCE_DATE_EPOCH=$(git -C "$here" log -1 --format=%ct 2> /dev/null || date +%s) dpkg-deb --root-owner-group --build "$root" "$out/Swarm-Personal-Server.deb" > /dev/null
# For the bootable SwarmOS only, for now: on top of another Linux its drive and its windows have no place yet.
jq -cn --arg version "$version" '{package: "swarm-personal-server", name: "Personal Server", version: $version, file: "Swarm-Personal-Server", for: "image"}' \
  > "$out/Swarm-Personal-Server.app"
echo "$out/Swarm-Personal-Server.deb"
