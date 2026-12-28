#!/usr/bin/env bash
# Builds SwarmOS.deb: the SwarmOS desktop for a computer that keeps its own system: Ubuntu, Debian and what is made from them.
# It holds scripts and nothing for one processor only, so it is for every one that Swarm Browser is built for.
# It has the same desktop as the image (../files). Swarm Browser is not in it, and is installed at the first start.
#
#   bash os/app/build.sh [folder for the result, default os/dist]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
shared=$here/../files
out=$(mkdir -p "${1:-$here/../dist}" && cd "${1:-$here/../dist}" && pwd)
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

mkdir "$root/DEBIAN"
# The tools of the menu are recommended, and so come along unless somebody says no: they are small. What would bring half of
# another desktop along is only suggested. The menu shows what is there.
cat > "$root/DEBIAN/control" <<EOF
Package: swarmos
Version: $(date -u +%Y.%m.%d.%H%M)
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
