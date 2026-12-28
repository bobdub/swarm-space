#!/usr/bin/env bash
# Tries swarm-get on a computer that has SwarmOS.deb or SwarmOS.rpm installed: it stands in for our releases with a server on this
# computer and a key of its own, and looks whether swarm-get installs a newer SwarmOS and Swarm Browser that carry the
# signature, and nothing else. For a machine to throw away: it runs as root, and leaves a made-up Swarm Browser behind.
#
#   sudo bash os/test/swarm-get.sh <the SwarmOS.deb or SwarmOS.rpm that is installed>
set -euo pipefail
installed=$(realpath "$1")
[ "$(id -u)" = 0 ] || { echo "Run it as root."; exit 1; }
[ -x /usr/bin/swarm-get ] || { echo "SwarmOS is not installed."; exit 1; }
# The kind of package this computer takes, as swarm-get tells it, and the names our files have for it.
case $(uname -m) in aarch64) arch=-arm64 ;; *) arch= ;; esac
if command -v apt-get > /dev/null && command -v dpkg-query > /dev/null; then
  kind=deb
  system=SwarmOS.deb
else
  kind=rpm
  system=SwarmOS$arch.rpm
  # What the test itself needs, on a Fedora that was just made.
  command -v python3 > /dev/null && command -v rpmbuild > /dev/null && command -v cpio > /dev/null || dnf install -y python3 rpm-build cpio > /dev/null
fi
browser=Swarm-Browser$arch.$kind
share=/usr/share/swarmos
rm -rf /var/lib/swarmos/swarm-get # what an earlier update found
work=$(mktemp -d)
chmod 755 "$work"
cp "$share/signing-key.pem" "$work/our-key.pem"
had_place=
[ ! -e "$share/system-from" ] || { had_place=1; cp "$share/system-from" "$work/our-place"; }
tidy() {
  kill "${server:-}" 2> /dev/null || true
  cp "$work/our-key.pem" "$share/signing-key.pem"
  if [ -n "$had_place" ]; then cp "$work/our-place" "$share/system-from"; else rm -f "$share/system-from"; fi
  rm -rf "$work" /var/lib/swarmos/swarm-get
}
trap tidy EXIT
fail() { echo "FAIL $*"; [ ! -e "$work/said" ] || sed 's/^/  | /' "$work/said"; exit 1; }
ok() { echo "ok   $*"; }

# The releases, as folders: swarmos and swarm-browser side by side.
site=$work/site
mkdir -p "$site/swarmos" "$site/swarm-browser"
port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$site" > /dev/null 2>&1 &
server=$!
for _ in $(seq 50); do curl -fs -o /dev/null "http://127.0.0.1:$port/" && break; sleep 0.2; done
echo "http://127.0.0.1:$port/swarmos" > "$share/system-from"

# Two keys: the one this computer believes during the test, and a stranger's.
for name in ours strangers; do
  openssl genrsa -out "$work/$name.pem" 2048 2> /dev/null
done
openssl rsa -in "$work/ours.pem" -pubout -out "$share/signing-key.pem" 2> /dev/null

# publish <key> <folder> <list's name> <app> <version> <file>...: a signed list of files, as scripts/app-sign.sh makes it.
publish() {
  local key=$1 folder=$2 list=$3 app=$4 version=$5 files='{}' file
  shift 5
  for file in "$@"; do
    files=$(jq -c --arg name "$(basename "$file")" --arg hash "$(sha256sum "$file" | cut -d' ' -f1)" '.[$name] = $hash' <<< "$files")
  done
  jq -cnj --arg app "$app" --arg version "$version" --argjson files "$files" '{app: $app, version: $version, files: $files}' > "$work/list"
  openssl dgst -sha256 -sign "$work/$key.pem" -out "$work/signature" "$work/list"
  jq -cn --rawfile list "$work/list" --arg signature "$(base64 -w 0 "$work/signature")" '{list: $list, signature: $signature}' > "$site/$folder/$list"
}

# package <name> <version> <file> [folder of its files]: a package with nothing in it but its name and version, or with
# the files of that folder.
package() {
  local root=$work/package
  rm -rf "$root" "$work/rpm" && mkdir -p "$root"
  [ -z "${4:-}" ] || cp -a "$4/." "$root/"
  if [ $kind = deb ]; then
    mkdir -p "$root/DEBIAN"
    printf 'Package: %s\nVersion: %s\nArchitecture: all\nMaintainer: A test <test@example.com>\nDescription: Made up by os/test/swarm-get.sh\n' "$1" "$2" > "$root/DEBIAN/control"
    dpkg-deb --root-owner-group --build "$root" "$3" > /dev/null
  else
    cat > "$work/package.spec" <<SPEC
Name: $1
Version: $2
Release: 1
Summary: Made up by os/test/swarm-get.sh
License: LicenseRef-Test
AutoReqProv: no
%description
Made up by os/test/swarm-get.sh
%install
cp -a "$root/." "%{buildroot}"
%files
$(cd "$root" && find . -type f -printf '"/%P"\n')
SPEC
    rpmbuild -bb --quiet --define "_topdir $work/rpm" --define "_rpmdir $work" --define "_build_name_fmt made.rpm" \
      --define '__os_install_post %{nil}' --define 'debug_package %{nil}' "$work/package.spec"
    mv "$work/made.rpm" "$3"
  fi
}
# The newer SwarmOS is this one with a later version, so the computer still has a whole SwarmOS afterwards. It brings
# its key along, which here is the test's.
mkdir "$work/newer" "$work/older" "$work/root"
if [ $kind = deb ]; then
  dpkg-deb -x "$installed" "$work/root"
else
  (cd "$work/root" && rpm2cpio "$installed" | cpio -idm --quiet)
fi
cp "$share/signing-key.pem" "$work/root/usr/share/swarmos/signing-key.pem"
package swarmos 9999.01.01.0000 "$work/newer/$system" "$work/root"
package swarmos 2001.01.01.0000 "$work/older/$system"
package swarm-browser 9999.0.0 "$work/newer/$browser"
package swarm-browser 0.0.1 "$work/older/$browser"

has() {
  if [ $kind = deb ]; then dpkg-query -W -f '${Version}' "$1" 2> /dev/null || true
  elif rpm -q "$1" > /dev/null 2>&1; then rpm -q --queryformat '%{VERSION}' "$1"; fi
}
system_before=$(has swarmos) browser_before=$(has swarm-browser)
unchanged() { [ "$(has swarmos)" = "$system_before" ] && [ "$(has swarm-browser)" = "$browser_before" ]; }
# get <word>: what swarm-get says, in $work/said. Fails as swarm-get does.
get() { swarm-get "$@" > "$work/said" 2>&1; }

# It takes two words, and nothing that names a program, a file or a place.
for words in "install vim" "upgrade $work/newer/SwarmOS.deb" "update http://127.0.0.1:$port" "" "remove"; do
  # shellcheck disable=SC2086
  if get $words; then fail "swarm-get $words was not refused"; fi
done
unchanged || fail "a refused word changed something"
ok "only update and upgrade are taken"

get upgrade && fail "upgrade did something before any update"
grep -q 'sudo swarm-get update' "$work/said" || fail "upgrade does not say to update first"
ok "upgrade asks for an update first"

# Lists a stranger signed, naming files that are really there.
cp "$work/newer/$system" "$site/swarmos/"
cp "$work/newer/$browser" "$site/swarm-browser/"
publish strangers swarmos swarmos-app.json swarmos-app 9999.01.01.0000 "$work/newer/$system"
publish strangers swarm-browser swarm-browser-desktop.json desktop 9999.0.0 "$work/newer/$browser"
get update && fail "update was content with lists a stranger signed"
[ "$(grep -c 'does not carry our signature' "$work/said")" = 2 ] || fail "update believed a list a stranger signed"
get upgrade || true
unchanged || fail "something a stranger signed was installed"
ok "lists that we did not sign are left alone"

# A list of ours, for another app, under this one's name.
publish ours swarmos swarmos-app.json desktop 9999.01.01.0000 "$work/newer/$system"
publish ours swarm-browser swarm-browser-desktop.json swarmos-app 9999.0.0 "$work/newer/$browser"
get update && fail "update was content with the list of another app"
get upgrade || true
unchanged || fail "the list of another app installed something"
ok "nor is a list of ours for something else"

# Our lists, and behind them other files than they name.
publish ours swarmos swarmos-app.json swarmos-app 9999.01.01.0000 "$work/newer/$system"
publish ours swarm-browser swarm-browser-desktop.json desktop 9999.0.0 "$work/newer/$browser"
echo changed >> "$site/swarmos/$system"
echo changed >> "$site/swarm-browser/$browser"
get update || fail "update could not read the lists we signed"
grep -q '^SwarmOS .* 9999.01.01.0000 is ready' "$work/said" || fail "update did not find the newer SwarmOS"
grep -q '^Swarm Browser .* 9999.0.0 is ready' "$work/said" || fail "update did not find the newer Swarm Browser"
unchanged || fail "update installed something"
ok "update finds what is newer, and installs nothing"
get upgrade && fail "upgrade was content with files the lists do not name"
unchanged || fail "a file the list does not name was installed"
ok "a file that is not the one our list names is not installed"

# The files the lists name.
cp "$work/newer/$system" "$site/swarmos/"
cp "$work/newer/$browser" "$site/swarm-browser/"
get upgrade || fail "upgrade did not install what was ready"
[ "$(has swarmos)" = 9999.01.01.0000 ] || fail "the newer SwarmOS is not installed"
[ "$(has swarm-browser)" = 9999.0.0 ] || fail "the newer Swarm Browser is not installed"
[ -x /usr/bin/swarm-get ] && [ -x /usr/bin/swarmos ] || fail "SwarmOS is not whole after its upgrade"
ok "upgrade installs the newer SwarmOS and Swarm Browser"

get update || fail "update failed when all is the newest"
[ "$(grep -c 'This is the newest' "$work/said")" = 2 ] || fail "update does not say that this is the newest"
get upgrade || fail "upgrade failed when there was nothing to do"
grep -q 'Everything is the newest' "$work/said" || fail "upgrade does not say that there was nothing to do"
ok "and then says that this is the newest"

# Older versions that we signed once: nothing goes back.
cp "$work/older/$system" "$site/swarmos/"
cp "$work/older/$browser" "$site/swarm-browser/"
publish ours swarmos swarmos-app.json swarmos-app 2001.01.01.0000 "$work/older/$system"
publish ours swarm-browser swarm-browser-desktop.json desktop 0.0.1 "$work/older/$browser"
get update || fail "update failed on older lists"
get upgrade || fail "upgrade failed on older lists"
[ "$(has swarmos)" = 9999.01.01.0000 ] && [ "$(has swarm-browser)" = 9999.0.0 ] || fail "an older version was installed"
ok "an older version that we signed is not put back"

# Nothing published yet, as before the first list of packages.
rm "$site/swarmos/swarmos-app.json"
get update || fail "update failed because nothing is published"
grep -q '^SwarmOS .* Nothing is published for it yet' "$work/said" || fail "update does not say that nothing is published"
ok "it says so when nothing is published yet"
echo "swarm-get took only newer versions that carry our signature."
