#!/usr/bin/env bash
# Builds SwarmOS's own files as a small package: Swarm-System.deb, the package swarm-system. It is how a changed menu,
# set-up page, setting, tool or service reaches a SwarmOS in use, through the Update Manager or "sudo swarm-get upgrade",
# with no new image (bobdub asked for that on 1 January 2027). Its files are the ones of the image, in os/files, and the
# image is built with this package in it (os/build.sh), so the two never differ.
#
#   bash os/apps/system/build.sh [folder for the result, default os/dist]
#
# What is not in it, because it has to fit the image it was built with or decides what is trusted:
#   data.sh, casper.conf and the initramfs hook   they run before the system is there, from the image's own copy
#   system-from, signing-key.pem                  where SwarmOS asks, and whose signature it believes
#   the Personal Server                           a package of its own (os/apps/personal-server)
#
# What /etc needs goes to /usr/share/swarmos/etc, and "settle" puts it in place: some of those files belong to Ubuntu's
# packages, and dpkg lets no package write over another's.
#
# The version is the time these files last changed on this branch, so it rises by itself. SWARM_APP_VERSION=<version> is
# for the tests. "needs" beside this names the oldest image it works on: raise it when a file here relies on something
# only a newer image has. OPENBOX_RC=<file> is openbox's own rc.xml. Without it, it is taken from Ubuntu's package.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
os=$here/../..
out=$(mkdir -p "${1:-$os/dist}" && cd "${1:-$os/dist}" && pwd)
# The merge into the branch counts, and not when the change was written: that may be before an earlier release.
version=${SWARM_APP_VERSION:-$(TZ=UTC git -C "$os" log -1 --first-parent -m --date=format-local:%Y.%m.%d.%H%M --format=%cd -- files apps/system ../TOS.md)}
[[ $version =~ ^[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[0-9]{4}$ ]] || { echo "The version is a time, like 2027.01.01.0915, and not '$version'." >&2; exit 1; }
needs=$(cat "$here/needs")
[[ $needs =~ ^[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[0-9]{4}$ ]] || { echo "needs names no version of the image." >&2; exit 1; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
root=$work/root
mkdir "$root"
cp -r --no-preserve=ownership "$os/files/usr" "$root/usr"
rm "$root/usr/lib/swarmos/data.sh" "$root/usr/share/swarmos/system-from" "$root/usr/lib/swarmos/personal-server" \
  "$root/usr/lib/swarmos/personal-server-run" "$root/usr/lib/systemd/user/swarmos-personal-server.service" \
  "$root/usr/lib/systemd/user/swarmos-signaling.service"
etc=$root/usr/share/swarmos/etc
cp -r --no-preserve=ownership "$os/files/etc" "$etc"
rm -r "$etc/casper.conf" "$etc/initramfs-tools"
# Typed without its capitals, swarm-UQRC is the same. The link is made here because two files whose names differ only in
# their case can't lie side by side where this is checked out on Windows or a Mac.
ln -s swarm-UQRC "$root/usr/bin/swarm-uqrc"

# The terms, which the set-up shows before it makes a SWARM account. The site's own sign-up shows the same file.
sed -E 's/^#+ //; s/\*\*//g; s/^---$//; s/  $//; s/\[([^]]*)\]\(([^)]*)\)/\1/g' "$os/../TOS.md" | cat -s > "$root/usr/share/swarmos/terms.txt"

# Openbox's settings are Ubuntu's, with ours put in.
rc=$etc/xdg/openbox/rc.xml
if [ -n "${OPENBOX_RC:-}" ]; then cp "$OPENBOX_RC" "$rc"
else
  (mkdir "$work/openbox" && cd "$work/openbox" && apt-get download -qq openbox && dpkg-deb -x openbox_*.deb .)
  cp "$work/openbox/etc/xdg/openbox/rc.xml" "$rc"
fi
sed -i -f "$os/files/usr/share/swarmos/openbox.sed" "$rc"
grep -q 'class="swarm\*"' "$rc"
# The Windows key with L locks the screen (lock). Only here: openbox.sed is also for the desktop on another system
# (os/app), which has that system's own lock.
sed -i 's#</keyboard>#  <keybind key="W-l"><action name="Execute"><command>/usr/lib/swarmos/lock --say</command></action></keybind>\n</keyboard>#' "$rc"
grep -q 'key="W-l"' "$rc"
# Ubuntu's openbox gives the Print Screen key to scrot, which is not in the image. Here it takes a picture that can be pasted
# at once (screenshot), and with Alt only the window in front.
sed -i -e 's#<command>scrot -s</command>#<command>/usr/lib/swarmos/screenshot --window</command>#' \
  -e 's#<command>scrot</command>#<command>/usr/lib/swarmos/screenshot</command>#' "$rc"
[ "$(grep -A1 -E 'key="(A-)?Print"' "$rc" | grep -c /usr/lib/swarmos/screenshot)" = 2 ]

# The files this puts in place, for the copy that is kept of those before it (snapshot).
(cd "$root" && find usr ! -type d ! -path 'usr/share/swarmos/etc/*' && cd "$etc" && find . ! -type d -printf 'etc/%P\n') | sort > "$work/files"
mkdir "$root/DEBIAN"
cat > "$root/DEBIAN/control" <<CONTROL
Package: swarm-system
Version: $version
Architecture: all
Maintainer: Swarm Space <noreply@swarm-space.invalid>
Section: misc
Priority: optional
Description: The desktop of SwarmOS
 SwarmOS's own menus, set-up, settings, tools and services, for the bootable SwarmOS.
CONTROL
# Before anything is replaced: is this image new enough, and a slim copy of what was there, whoever installs it. It is
# snapshot itself, which the SwarmOS that is updated may not have yet.
{
  echo '#!/bin/bash'
  echo "SWARM_SYSTEM_NEEDS=$needs"
  echo "SWARM_SYSTEM_FILES='$(cat "$work/files")'"
  tail -n +2 "$os/files/usr/lib/swarmos/snapshot"
} > "$root/DEBIAN/preinst"
cat > "$root/DEBIAN/postinst" <<'POSTINST'
#!/bin/sh
set -e
[ "$1" = configure ] || exit 0
/usr/lib/swarmos/settle
/usr/lib/swarmos/parts-guard try
POSTINST
chmod 755 "$root/DEBIAN/preinst" "$root/DEBIAN/postinst"
chmod -R go-w "$root"
chmod 600 "$etc/netplan/01-network-manager.yaml"
SOURCE_DATE_EPOCH=$(git -C "$here" log -1 --format=%ct 2> /dev/null || date +%s) dpkg-deb --root-owner-group --build "$root" "$out/Swarm-System.deb" > /dev/null
jq -cn --arg version "$version" --arg needs "$needs" \
  '{package: "swarm-system", name: "SwarmOS desktop", version: $version, file: "Swarm-System", for: "image", needs: $needs}' > "$out/Swarm-System.app"
echo "$out/Swarm-System.deb"
