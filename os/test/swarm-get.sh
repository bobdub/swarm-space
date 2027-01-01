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
found=/var/lib/swarmos/swarm-get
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
  # The made-up application of this test.
  if [ $kind = deb ]; then dpkg --purge swarm-notes > /dev/null 2>&1 || true; else rpm -e swarm-notes > /dev/null 2>&1 || true; fi
}
trap tidy EXIT
fail() { echo "FAIL $*"; [ ! -e "$work/said" ] || sed 's/^/  | /' "$work/said"; exit 1; }
ok() { echo "ok   $*"; }

# The releases, as folders: swarmos and swarm-browser side by side.
site=$work/site
mkdir -p "$site/swarmos" "$site/swarm-browser" "$site/swarm-apps"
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

# publish_apps <key> <the apps, as JSON> <file>...: the signed list of our other applications.
publish_apps() {
  local key=$1 apps=$2 files='{}' file
  shift 2
  for file in "$@"; do
    files=$(jq -c --arg name "$(basename "$file")" --arg hash "$(sha256sum "$file" | cut -d' ' -f1)" '.[$name] = $hash' <<< "$files")
  done
  jq -cnj --argjson apps "$apps" --argjson files "$files" '{app: "swarm-apps", apps: $apps, files: $files}' > "$work/list"
  openssl dgst -sha256 -sign "$work/$key.pem" -out "$work/signature" "$work/list"
  jq -cn --rawfile list "$work/list" --arg signature "$(base64 -w 0 "$work/signature")" '{list: $list, signature: $signature}' > "$site/swarm-apps/swarm-apps.json"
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
# get <words>: what swarm-get says, in $work/said. Fails as swarm-get does. Nobody is there to answer its questions.
get() { swarm-get "$@" > "$work/said" 2>&1 < /dev/null; }
says() { grep -q -- "$1" "$work/said"; }

# It takes its own words, and nothing that names a program, a file or a place.
for words in "install vim" "upgrade $work/newer/$system" "update http://127.0.0.1:$port" "" "remove" "update upgrade"; do
  # shellcheck disable=SC2086
  if get $words; then fail "swarm-get $words was not refused"; fi
done
unchanged || fail "a refused word changed something"
ok "only its own words are taken"

get upgrade && fail "upgrade did something before any update"
says 'sudo swarm-get update' || fail "upgrade does not say to update first"
get dist-upgrade && fail "dist-upgrade did something before any update"
ok "upgrade and dist-upgrade ask for an update first"

# Lists a stranger signed, naming files that are really there.
cp "$work/newer/$system" "$site/swarmos/"
cp "$work/newer/$browser" "$site/swarm-browser/"
publish strangers swarmos swarmos-app.json swarmos-app 9999.01.01.0000 "$work/newer/$system"
publish strangers swarm-browser swarm-browser-desktop.json desktop 9999.0.0 "$work/newer/$browser"
get update && fail "update was content with lists a stranger signed"
[ "$(grep -c 'does not carry our signature' "$work/said")" = 2 ] || fail "update believed a list a stranger signed"
get upgrade -y || true
get dist-upgrade -y || true
unchanged || fail "something a stranger signed was installed"
ok "lists that we did not sign are left alone"

# A list of ours, for another app, under this one's name.
publish ours swarmos swarmos-app.json desktop 9999.01.01.0000 "$work/newer/$system"
publish ours swarm-browser swarm-browser-desktop.json swarmos-app 9999.0.0 "$work/newer/$browser"
get update && fail "update was content with the list of another app"
get upgrade -y || true
get dist-upgrade -y || true
unchanged || fail "the list of another app installed something"
ok "nor is a list of ours for something else"

# Our lists, and behind them other files than they name.
publish ours swarmos swarmos-app.json swarmos-app 9999.01.01.0000 "$work/newer/$system"
publish ours swarm-browser swarm-browser-desktop.json desktop 9999.0.0 "$work/newer/$browser"
echo changed >> "$site/swarmos/$system"
echo changed >> "$site/swarm-browser/$browser"
get update || fail "update could not read the lists we signed"
says '^SwarmOS .* 9999.01.01.0000 is ready: sudo swarm-get dist-upgrade' || fail "update did not find the newer SwarmOS"
says '^Swarm Browser .* 9999.0.0 is ready: sudo swarm-get upgrade' || fail "update did not find the newer Swarm Browser"
unchanged || fail "update installed something"
ok "update finds what is newer, and installs nothing"
get upgrade -y && fail "upgrade was content with a file the list does not name"
get dist-upgrade -y && fail "dist-upgrade was content with a file the list does not name"
unchanged || fail "a file the list does not name was installed"
ok "a file that is not the one our list names is not installed"

# The files the lists name. Without a yes, nothing.
cp "$work/newer/$system" "$site/swarmos/"
cp "$work/newer/$browser" "$site/swarm-browser/"
get upgrade || fail "upgrade failed when nobody answered"
says 'Swarm Browser .* -> 9999.0.0' && says 'Nobody is here to answer' || fail "upgrade does not show what it would install and ask"
get dist-upgrade || fail "dist-upgrade failed when nobody answered"
says 'SwarmOS .* -> 9999.01.01.0000' && says 'To fetch: ' && says 'Nobody is here to answer' || fail "dist-upgrade does not show what it would install and ask"
unchanged || fail "something was installed without a yes"
ok "upgrade and dist-upgrade show what is newer and ask first"

get upgrade -y || fail "upgrade did not install what was ready"
[ "$(has swarm-browser)" = 9999.0.0 ] || fail "the newer Swarm Browser is not installed"
[ "$(has swarmos)" = "$system_before" ] || fail "upgrade changed SwarmOS, which is dist-upgrade's"
ok "upgrade installs the newer application, and leaves SwarmOS alone"
get dist-upgrade -y || fail "dist-upgrade did not install what was ready"
[ "$(has swarmos)" = 9999.01.01.0000 ] || fail "the newer SwarmOS is not installed"
[ -x /usr/bin/swarm-get ] && [ -x /usr/bin/swarm ] && [ -x /usr/bin/swarmos ] || fail "SwarmOS is not whole after its upgrade"
ok "dist-upgrade installs the newer SwarmOS"

get update || fail "update failed when all is the newest"
[ "$(grep -c 'This is the newest' "$work/said")" = 2 ] || fail "update does not say that this is the newest"
get upgrade -y && says 'Every application is the newest' || fail "upgrade does not say that there was nothing to do"
get dist-upgrade -y && says 'This SwarmOS is the newest' || fail "dist-upgrade does not say that there was nothing to do"
ok "and then they say that this is the newest"

# status and the dragon need no administrator.
anyone() { setpriv --reuid=nobody --regid="$(id -g nobody)" --clear-groups "$@" > "$work/said" 2>&1 < /dev/null; }
anyone swarm-get status || fail "status failed for somebody who is no administrator"
says '^SwarmOS  *9999.01.01.0000 ' && says '^Swarm Browser  *9999.0.0 ' && says '^Updates .* everything is the newest' &&
  says '^Memory ' && says '^Storage ' && says '^Running' || fail "status does not say how things are"
anyone swarm-get moo && says 'SWARM Dragon' || fail "the dragon did not come"
anyone swarm-get update && fail "update ran for somebody who is no administrator"
ok "status and moo need no administrator, and the rest does"

# repair: a file of SwarmOS is gone, and comes back from the version that was installed.
rm /usr/lib/swarmos/menu
get repair || fail "repair failed when nobody answered"
says 'Nobody is here to answer' || fail "repair does not ask"
[ ! -e /usr/lib/swarmos/menu ] || fail "repair mended something without a yes"
get repair -y || fail "repair failed"
says '^SwarmOS .* 1 files are missing or changed' && says 'SwarmOS 9999.01.01.0000 is installed anew' || fail "repair did not find the missing file"
[ -x /usr/lib/swarmos/menu ] || fail "repair did not bring the missing file back"
get repair -y && says '^SwarmOS .* Every file is as it was installed' || fail "repair still finds something broken"
ok "repair brings back a missing file of SwarmOS, after a yes"

# Older versions that we signed once: nothing goes back, and there is no word for it.
cp "$work/older/$system" "$site/swarmos/"
cp "$work/older/$browser" "$site/swarm-browser/"
publish ours swarmos swarmos-app.json swarmos-app 2001.01.01.0000 "$work/older/$system"
publish ours swarm-browser swarm-browser-desktop.json desktop 0.0.1 "$work/older/$browser"
get rollback && fail "there is a word that goes back"
get update || fail "update failed on older lists"
get upgrade -y || fail "upgrade failed on older lists"
get dist-upgrade -y || fail "dist-upgrade failed on older lists"
[ "$(has swarmos)" = 9999.01.01.0000 ] && [ "$(has swarm-browser)" = 9999.0.0 ] || fail "an older version was installed"
ok "an older version that we signed is not put back by an upgrade"

# Another application of ours, which this computer never had: it comes through upgrade, with no new image.
notes=Swarm-Notes$arch.$kind
mkdir "$work/notes" "$work/notes-1.1" "$work/not-notes"
package swarm-notes 1.0.0 "$work/notes/$notes"
package swarm-notes 1.1.0 "$work/notes-1.1/$notes"
package swarm-other 1.0.0 "$work/not-notes/$notes"
app() { jq -cn --arg version "$1" --arg package "${2:-swarm-notes}" '[{package: $package, name: "Swarm Notes", version: $version, file: "Swarm-Notes"}]'; }
[ -z "$(has swarm-notes)" ] || fail "the made-up application is here already"
cp "$work/notes/$notes" "$site/swarm-apps/"
publish_apps strangers "$(app 1.0.0)" "$work/notes/$notes"
get update && fail "update was content with a list of applications that a stranger signed"
get upgrade -y || true
publish_apps ours "$(app 1.0.0 vim)" "$work/notes/$notes"
get update && fail "update was content with a list that names a program which is not ours"
get upgrade -y || true
publish_apps ours "$(app 1.0.0)" "$work/not-notes/$notes"
cp "$work/not-notes/$notes" "$site/swarm-apps/"
get update || fail "update could not read our list of applications"
says '^Swarm Notes  *not installed  *1.0.0 is ready: sudo swarm-get upgrade' || fail "update did not find the new application"
get upgrade -y && fail "upgrade was content with a package that is not the one the list names"
says 'is not Swarm Notes 1.0.0' || fail "upgrade does not say that the package is another one"
[ -z "$(has swarm-notes)$(has swarm-other)" ] || fail "an application was installed that our list does not name"
ok "an application comes only from a list we signed, and only as the package the list names"
cp "$work/notes/$notes" "$site/swarm-apps/"
publish_apps ours "$(app 1.0.0)" "$work/notes/$notes"
get update || fail "update failed on our list of applications"
get upgrade || fail "upgrade failed when nobody answered"
says 'Swarm Notes  new -> 1.0.0' && says 'Nobody is here to answer' || fail "upgrade does not show the new application and ask"
[ -z "$(has swarm-notes)" ] || fail "the new application was installed without a yes"
get upgrade -y && says 'Swarm Notes 1.0.0 is installed' || fail "upgrade did not install the new application"
[ "$(has swarm-notes)" = 1.0.0 ] || fail "the new application is not installed"
anyone swarm-get status && says '^Swarm Notes  *1.0.0 ' || fail "status does not name the new application"
cp "$work/notes-1.1/$notes" "$site/swarm-apps/"
publish_apps ours "$(app 1.1.0)" "$work/notes-1.1/$notes"
get update && says '^Swarm Notes  *1.0.0  *1.1.0 is ready' || fail "update did not find the newer application"
get upgrade -y && [ "$(has swarm-notes)" = 1.1.0 ] || fail "upgrade did not install the newer application"
publish_apps ours "$(app 1.0.0)" "$work/notes/$notes"
get update && get upgrade -y && [ "$(has swarm-notes)" = 1.1.0 ] || fail "an older application was installed"
publish_apps ours "$(app 2.0.0 | jq -c '.[0].for = "image"')" "$work/notes-1.1/$notes"
get update && says '^Swarm Notes .* For the bootable SwarmOS only' || fail "update does not say that an application is for the image only"
get upgrade -y && [ "$(has swarm-notes)" = 1.1.0 ] || fail "an application for the image only was installed on top of another Linux"
ok "upgrade installs an application we add later, and its newer versions, with no new SwarmOS"

# The two that tidy up.
mkdir /run/swarm-get.abcdef
echo '{}' > "$found/swarmos-app.json"
get auto-remove && says 'Nobody is here to answer' && says 'Nothing was removed' || fail "auto-remove does not ask"
[ -e /run/swarm-get.abcdef ] && [ -e "$found/swarmos-app.json" ] || fail "auto-remove removed something without a yes"
get auto-remove -y && says '^Freed: ' || fail "auto-remove failed"
[ ! -e /run/swarm-get.abcdef ] || fail "auto-remove left what an earlier swarm-get left behind"
[ ! -e "$found/swarmos-app.json" ] || fail "auto-remove left a list that we did not sign"
swarm auto-remove -y > "$work/said" 2>&1 < /dev/null && says '^Freed: ' || fail "swarm auto-remove is not the same word"
[ "$(has swarmos)" = 9999.01.01.0000 ] && [ "$(has swarm-browser)" = 9999.0.0 ] || fail "auto-remove removed SwarmOS's own software"
says 'are left alone' || fail "auto-remove does not say that the system underneath is left alone"
! grep -E '(apt-get|dnf) +(-[^ ]+ +)*(autoremove|upgrade|dist-upgrade|full-upgrade|clean)|dpkg --configure' /usr/bin/swarm-get || fail "swarm-get reaches for the packages of the system underneath"
ok "auto-remove tidies up, also as swarm auto-remove, and leaves the system underneath alone"
# Somebody with caches, and SwarmOS chosen at the login on a screen of theirs, as far as swarm-get can tell.
id swarm-tester > /dev/null 2>&1 || useradd --create-home swarm-tester
uid=$(id -u swarm-tester) cache=$(getent passwd swarm-tester | cut -d: -f6)/.cache/thumbnails
clean() { SUDO_UID=$uid DISPLAY=$1 XAUTHORITY=/nowhere swarm-get autoclean ${2:-} > "$work/said" 2>&1 < /dev/null; }
as_tester=(setpriv --reuid="$uid" --regid="$(id -g swarm-tester)" --clear-groups)
# started <process> <the end of what it was started with>: waits until the program runs, however slow the computer is.
started() {
  local runs
  for _ in $(seq 600); do
    # setpriv and env, which start it, end in the same words, and have DISPLAY= among them.
    runs=$(tr '\0' ' ' < "/proc/$1/cmdline" 2> /dev/null) || runs=
    [[ $runs == *"$2 " && $runs != *DISPLAY=* ]] && return
    kill -0 "$1" 2> /dev/null || break
    sleep 0.1
  done
  fail "the test's own $2 did not start"
}
"${as_tester[@]}" mkdir -p "$cache"
clean :98 && says 'Nothing was closed or cleared' && [ -d "$cache" ] || fail "autoclean cleared something without a yes"
clean :98 -y && says 'not inside SwarmOS' && [ ! -d "$cache" ] || fail "autoclean did not clear the caches, or took another desktop for SwarmOS"
cp -p /usr/lib/swarmos/desktop "$work/desktop"
printf '#!/bin/sh\nsleep 600\n' > /usr/lib/swarmos/desktop
"${as_tester[@]}" env DISPLAY=:98 /usr/lib/swarmos/desktop login > /dev/null 2>&1 &
login=$!
started $login '/usr/lib/swarmos/desktop login'
clean :98.0 && says 'Nothing is open that could be closed' || fail "autoclean does not know a SwarmOS that was chosen at the login"
clean :97 && says 'not inside SwarmOS' || fail "autoclean took another screen for the SwarmOS that was chosen at the login"
# Two browsers of that person: one on SwarmOS's screen, one on another. Copies of sleep, under the browser's name.
cp "$(command -v sleep)" "$work/swarm-browser"
"${as_tester[@]}" env DISPLAY=:98 "$work/swarm-browser" 600 & inside=$!
"${as_tester[@]}" env DISPLAY=:97 "$work/swarm-browser" 600 & outside=$!
"${as_tester[@]}" mkdir -p "${cache%/.cache/*}/.config/Swarm Browser/Cache"
started $inside 'swarm-browser 600'
started $outside 'swarm-browser 600'
clean :98 -y && says '^  Swarm Browser' && says 'still open, so its cache stays' || fail "autoclean did not find the browser on SwarmOS's screen"
! kill -0 $inside 2> /dev/null || fail "autoclean left the browser on SwarmOS's screen open"
kill -0 $outside && [ -d "${cache%/.cache/*}/.config/Swarm Browser/Cache" ] || fail "autoclean closed a browser outside SwarmOS, or took its cache"
# One that hangs does not go when it is asked to.
"${as_tester[@]}" env DISPLAY=:98 sh -c 'trap "" TERM; exec "$1" 600' - "$work/swarm-browser" & hangs=$!
started $hangs 'swarm-browser 600'
clean :98 -y && says 'does not answer, so it is ended' || fail "autoclean does not say that it ends a browser that hangs"
! kill -0 $hangs 2> /dev/null || fail "autoclean left a browser that hangs"
kill -0 $outside || fail "autoclean ended a browser outside SwarmOS"
# One that asked "Leave this page?" and was told to stay: its second window is there for a while, and then gone.
"${as_tester[@]}" env DISPLAY=:98 sh -c 'trap "" TERM; exec "$1" 600' - "$work/swarm-browser" & stays=$!
started $stays 'swarm-browser 600'
looks=$("${as_tester[@]}" mktemp)
[ ! -e /usr/bin/wmctrl ] || mv /usr/bin/wmctrl "$work/wmctrl"
cat > /usr/bin/wmctrl <<EOF
#!/bin/sh
[ "\$1" = -lp ] || exit 0
echo >> $looks
echo "0x1 0 $stays here Swarm Browser"
[ "\$(wc -l < $looks)" -gt 5 ] || echo "0x2 0 $stays here Leave this page?"
EOF
chmod 755 /usr/bin/wmctrl
clean :98 -y && [ "$(wc -l < "$looks")" -gt 5 ] || fail "autoclean did not look at the browser's windows"
rm /usr/bin/wmctrl "$looks"
[ ! -e "$work/wmctrl" ] || mv "$work/wmctrl" /usr/bin/wmctrl
kill -0 $stays 2> /dev/null && ! says 'does not answer' || fail "autoclean ended a browser whose person chose to stay"
kill -KILL $stays
kill $outside $login
cp -p "$work/desktop" /usr/lib/swarmos/desktop
ok "autoclean asks first, and closes the browser on SwarmOS's own screen, not one on another"
get autoclean -y && says '^Freed: .* of memory and .* of storage' || fail "autoclean failed"
says 'no program is closed' || fail "autoclean closed programs outside SwarmOS"
ok "autoclean clears caches, and closes nothing outside SwarmOS"

# Nothing published yet, as before the first list of packages.
rm "$site/swarmos/swarmos-app.json"
get update || fail "update failed because nothing is published"
says '^SwarmOS .* Nothing is published for it yet' || fail "update does not say that nothing is published"
ok "it says so when nothing is published yet"
echo "swarm-get took only versions that carry our signature, and asked before it changed anything."
