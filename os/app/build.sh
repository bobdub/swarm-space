#!/usr/bin/env bash
# Builds the SwarmOS desktop for a computer that keeps its own system. SwarmOS.deb is for Ubuntu, Debian and what is made
# from them: it holds scripts and nothing for one processor only, so it is for every one that Swarm Browser is built for.
# SwarmOS.rpm is for Fedora, which has no tint2: it brings the bar of the image along (bar.sh), so there is one for Intel
# and AMD and one for ARM, named SwarmOS-arm64.rpm. Both have the same desktop as the image (../files). Swarm Browser is
# not in them, and is installed at the first start.
#
#   bash os/app/build.sh [folder for the result, default os/dist] [deb or rpm, default deb]
#
# SWARMOS_VERSION is the version of the package. Every package of one run of swarmos.yml gets the same one, because
# swarm-get compares the version on the computer with the one of the list the packages are published with.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
shared=$here/../files
out=$(mkdir -p "${1:-$here/../dist}" && cd "${1:-$here/../dist}" && pwd)
kind=${2:-deb}
version=${SWARMOS_VERSION:-$(date -u +%Y.%m.%d.%H%M)}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
root=$work/root

cp -r "$here/files" "$root"
mkdir -p "$root/usr/share/swarmos"
install "$shared"/usr/lib/swarmos/{menu,start-menu,start-menu-list,verify-browser} "$root/usr/lib/swarmos/"
# The same terminal words as in the image: sudo swarm-get update, upgrade, dist-upgrade and the rest.
install -D "$shared/usr/bin/swarm-get" "$root/usr/bin/swarm-get"
install "$shared/usr/bin/swarm" "$root/usr/bin/swarm"
install -m 644 "$shared/usr/share/swarmos/openbox.sed" "$shared/usr/share/swarmos/jgmenurc" "$shared/etc/xdg/openbox/menu.xml" \
  "$shared/usr/share/applications/swarmos-menu.desktop" "$root/usr/share/swarmos/"
install -D -m 644 "$shared/usr/share/icons/hicolor/scalable/apps/swarmos-menu.svg" "$root/usr/share/icons/hicolor/scalable/apps/swarmos-menu.svg"
# The bar of the image. The settings are not among the programs of the system underneath, so they lie elsewhere here.
sed -e 's#/usr/share/applications/swarmos-menu#/usr/share/swarmos/swarmos-menu#' \
  -e 's/^launcher_icon_theme = .*/launcher_icon_theme = Adwaita/' "$shared/etc/xdg/tint2/tint2rc" > "$root/usr/share/swarmos/tint2rc"
bash "$here/../signing-key.sh" > "$root/usr/share/swarmos/signing-key.pem"
install -D -m 644 "$here/../../desktop/build/icon.png" "$root/usr/share/icons/hicolor/512x512/apps/swarmos.png"

if [ "$kind" = rpm ]; then
  bash "$here/bar.sh" "$work/bar"
  install -m 755 "$work/bar/tint2" "$root/usr/lib/swarmos/tint2"
  # The bar comes under a license that wants to be told, and wants its source to be found.
  install -D -m 644 "$work/bar/COPYING" "$root/usr/share/licenses/swarmos/tint2.COPYING"
  cat > "$root/usr/share/licenses/swarmos/tint2.txt" <<TEXT
The bar of SwarmOS, /usr/lib/swarmos/tint2, is the program tint2, version 17.0.1, under the GNU General Public License,
version 2 (tint2.COPYING). Its source is tint2_17.0.1.orig.tar.bz2 of Ubuntu, with one fix. The fix and the way the bar
is built are os/app/bar.patch and os/app/bar.sh in https://github.com/bobdub/swarm-space.
TEXT
  case $(uname -m) in
    x86_64) name=SwarmOS.rpm ;;
    aarch64) name=SwarmOS-arm64.rpm ;;
    *) echo "There is no SwarmOS.rpm for $(uname -m)."; exit 1 ;;
  esac
  find "$root" -type d -exec chmod 755 {} +
  chmod -R u=rwX,go=rX "$root"
  # Fedora divides things among packages differently, so what has to be there is named by its program. What the bar
  # needs, rpmbuild finds in the bar itself.
  cat > "$work/swarmos.spec" <<SPEC
Name: swarmos
Version: $version
Release: 1
Summary: The SwarmOS desktop on top of the system you have
License: LicenseRef-Proprietary AND GPL-2.0-only
URL: https://swarm-space.lovable.app
Vendor: Swarm Space
AutoProv: no
$(printf 'Requires: %s\n' /usr/bin/{bash,openbox,jgmenu_run,yad,wmctrl,xdotool,xauth,xset,xsetroot,xrandr,setxkbmap,Xwayland,Xephyr,xdg-open,pgrep,flock,mcookie,setpriv,curl,jq,openssl,pkexec})
$(printf 'Recommends: %s\n' pcmanfm galculator lxterminal mousepad adwaita-icon-theme breeze-icon-theme lxpolkit)
$(printf 'Suggests: %s\n' network-manager-applet pavucontrol pasystray arandr dunst)
%description
Opens SwarmOS over the desktop that is running, or instead of it when it is
chosen at the login. It changes nothing about the system it runs on.
%install
cp -a "$root/." "%{buildroot}"
%files
%dir /usr/lib/swarmos
%dir /usr/share/swarmos
%dir /usr/share/licenses/swarmos
$(cd "$root" && find . -type f -printf '"/%P"\n')
SPEC
  # The files go in as they are: nothing is stripped or compiled on the way.
  rpmbuild -bb --quiet --define "_topdir $work/rpm" --define "_rpmdir $work" --define "_build_name_fmt $name" \
    --define '__os_install_post %{nil}' --define 'debug_package %{nil}' "$work/swarmos.spec"
  cp "$work/$name" "$out/$name"
  exit
fi

mkdir "$root/DEBIAN"
# The tools of the menu are recommended, and so come along unless somebody says no: they are small. What would bring half of
# another desktop along is only suggested. The menu shows what is there.
cat > "$root/DEBIAN/control" <<EOF
Package: swarmos
Version: $version
Architecture: all
Maintainer: Swarm Space <swarm-space@users.noreply.github.com>
Homepage: https://swarm-space.lovable.app
Section: net
Priority: optional
Installed-Size: $(du -sk "$root/usr" | cut -f1)
Depends: openbox, tint2, jgmenu, yad, wmctrl, xdotool, xauth, x11-xserver-utils, xwayland, xserver-xephyr, xdg-utils, procps, util-linux, curl, jq, openssl, pkexec | policykit-1
Recommends: pcmanfm, galculator, lxterminal, mousepad, breeze-icon-theme, lxpolkit | polkit-1-auth-agent
Suggests: network-manager-gnome, pavucontrol, pasystray, arandr, dunst
Description: The SwarmOS desktop on top of the system you have
 Opens SwarmOS over the desktop that is running, or instead of it when it is
 chosen at the login. It changes nothing about the system it runs on.
EOF
find "$root" -type d -exec chmod 755 {} +
chmod -R u=rwX,go=rX "$root"
dpkg-deb --root-owner-group -Zxz --build "$root" "$out/SwarmOS.deb"
