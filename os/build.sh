#!/usr/bin/env bash
# Builds SwarmOS.iso: a small Ubuntu 24.04 system that starts straight into the published Swarm Browser.
# Starts from a USB stick, a disc or in a virtual machine, on 64-bit Intel and AMD, with BIOS or UEFI.
# On a 64-bit ARM computer it builds SwarmOS-arm64.iso instead, for ARM computers that start with UEFI: the image is
# always for the kind of processor it is built on.
#
#   sudo bash os/build.sh [folder for the result, default os/dist]
#
# SWARM_DEB=<folder> uses Swarm-Browser.deb (Swarm-Browser-arm64.deb on ARM) and swarm-browser-desktop.json from there
# instead of downloading them.
# Needs Ubuntu 24.04, 15 GB of room and the packages in the "Install what the build needs" step of
# .github/workflows/swarmos.yml.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
out=$(mkdir -p "${1:-$here/dist}" && cd "${1:-$here/dist}" && pwd)
release=noble
downloads=https://github.com/bobdub/swarm-space/releases/download/swarm-browser
# What differs between the two kinds of processor: the names of our files, where Ubuntu keeps its packages, and the
# names Ubuntu and UEFI give the files that start the computer.
arch=$(dpkg --print-architecture)
case $arch in
  amd64) suffix= ubuntu=http://archive.ubuntu.com/ubuntu security=http://security.ubuntu.com/ubuntu efi=x64 grub=x86_64 ;;
  arm64) suffix=-arm64 ubuntu=http://ports.ubuntu.com/ubuntu-ports security=$ubuntu efi=aa64 grub=arm64 ;;
  *) echo "SwarmOS is built for 64-bit Intel and AMD, and for 64-bit ARM. This computer is $arch." >&2; exit 1 ;;
esac

[ "$(id -u)" = 0 ] || { echo "Run this with sudo: it makes a whole system with its own users." >&2; exit 1; }
work=$(mktemp -d "$out/build.XXXXXX")
trap 'rm -rf --one-file-system "$work"' EXIT
root=$work/root
iso=$work/iso
mkdir -p "$iso"/{casper,.disk,boot/grub,EFI/boot} "$work/browser"

echo "== Swarm Browser, as published"
fetch_browser() {
  local file
  for file in "Swarm-Browser$suffix.deb" swarm-browser-desktop.json; do
    if [ -n "${SWARM_DEB:-}" ]; then cp "$SWARM_DEB/$file" "$work/browser/"
    else curl -fsSL --retry 3 -o "$work/browser/$file" "$downloads/$file"; fi || return
  done
  browser=$("$here/files/usr/lib/swarmos/verify-browser" \
    "$work/browser/swarm-browser-desktop.json" "$work/browser/Swarm-Browser$suffix.deb" "$work/signing-key.pem")
}
bash "$here/signing-key.sh" > "$work/signing-key.pem"
# A new browser is published file by file, its signed list last. In between a file is missing or is not the one in the list, so
# this waits until they belong together. Without that there is no image.
tries=20
until fetch_browser; do
  tries=$((tries - 1))
  [ -z "${SWARM_DEB:-}" ] && [ $tries -gt 0 ] || { echo "There is no browser that is signed by us." >&2; exit 1; }
  echo "A newer browser is being published. Looking again in a minute."
  sleep 60
done
echo "Swarm Browser $browser is signed by us"

echo "== The system"
components="main restricted universe multiverse"
keyring=/usr/share/keyrings/ubuntu-archive-keyring.gpg
# Firmware that only servers, switches and phones use is left out: it is a quarter of the image.
# Qualcomm's is for phones on Intel and AMD, but on ARM it is what laptops need, so there it stays.
phones=(--dpkgopt='path-exclude=*/lib/firmware/qcom/*')
[ "$arch" != arm64 ] || phones=()
mmdebstrap --mode=root --variant=minbase --format=directory --architectures="$arch" \
  --include="$(sed 's/#.*//' "$here/packages.txt" | xargs | tr ' ' ',')" \
  --aptopt='APT::Install-Recommends "false"' \
  --dpkgopt='force-unsafe-io' \
  --dpkgopt='path-exclude=/usr/share/man/*' \
  --dpkgopt='path-exclude=/usr/share/doc/*' \
  --dpkgopt='path-include=/usr/share/doc/*/copyright' \
  --dpkgopt='path-exclude=*/lib/firmware/netronome/*' \
  --dpkgopt='path-exclude=*/lib/firmware/mellanox/*' \
  --dpkgopt='path-exclude=*/lib/firmware/mrvl/prestera/*' \
  --dpkgopt='path-exclude=*/lib/firmware/liquidio/*' \
  "${phones[@]}" \
  --dpkgopt='path-exclude=*/lib/firmware/qed/*' \
  --customize-hook="copy-in $work/browser/Swarm-Browser$suffix.deb /var/tmp" \
  --customize-hook='chroot "$1" apt-get install -y /var/tmp/Swarm-Browser'"$suffix.deb" \
  --customize-hook='rm "$1/var/tmp/Swarm-Browser'"$suffix"'.deb"' \
  "$release" "$root" \
  "deb [signed-by=$keyring] $ubuntu $release $components" \
  "deb [signed-by=$keyring] $ubuntu $release-updates $components" \
  "deb [signed-by=$keyring] $security $release-security $components"

echo "== SwarmOS on top"
# Quick and careless writing was for the build only: a stick may be pulled out at any time.
sed -i /force-unsafe-io/d "$root/etc/dpkg/dpkg.cfg.d/99mmdebstrap"
cp -r --no-preserve=ownership "$here/files/." "$root/"
chmod 600 "$root/etc/netplan/01-network-manager.yaml"
# The set-up shows them before it makes a SWARM account. The site's own sign-up shows the same file.
sed -E 's/^#+ //; s/\*\*//g; s/^---$//; s/  $//; s/\[([^]]*)\]\(([^)]*)\)/\1/g' "$here/../TOS.md" | cat -s > "$root/usr/share/swarmos/terms.txt"
install -D -m 644 "$work/signing-key.pem" "$root/usr/share/swarmos/signing-key.pem"
# The package leaves this out when it is installed where AppArmor isn't running, as here. Without it
# Ubuntu's kernel refuses Chromium's sandbox, and the browser then shows no members' sites.
install -m 644 "$root/opt/Swarm Browser/resources/apparmor-profile" "$root/etc/apparmor.d/swarm-browser"
# With the profile nothing needs this helper to run as root.
chmod 755 "$root/opt/Swarm Browser/chrome-sandbox"
mkdir -p "$root/var/crash" # casper looks for it

# Ubuntu's App Center is not in the image. With the snaps it runs on it is 1.2 GB, which no image under 2 GB has room
# for, and it shows nothing without the Snap Store. It is fetched from there when it is first opened (app-center).
# With the time, so that of two from one day SwarmOS knows the newer (install-system, swarmos_newer in data.sh).
version="$(date -u +%Y.%m.%d.%H%M)"
rm -f "$root/etc/os-release" "$root/etc/issue" "$root/etc/legal"
cat > "$root/etc/os-release" <<EOF
NAME="SwarmOS"
PRETTY_NAME="SwarmOS $version"
ID=swarmos
ID_LIKE="ubuntu debian"
VERSION_ID="$version"
UBUNTU_CODENAME=$release
HOME_URL="https://swarm-space.lovable.app"
EOF
echo "SwarmOS $version" > "$root/etc/issue"
echo swarmos > "$root/etc/hostname"
# "LOCAL" keeps the system from writing to the computer's own clock, which may belong to Windows.
printf '0.0 0 0\n0\nLOCAL\n' > "$root/etc/adjtime"
sed -i -f "$here/files/usr/share/swarmos/openbox.sed" "$root/etc/xdg/openbox/rc.xml"
grep -q 'class="swarm\*"' "$root/etc/xdg/openbox/rc.xml"
# The Windows key with L locks the screen (lock). Only here: openbox.sed is also for the desktop on another system
# (os/app), which has that system's own lock.
sed -i 's#</keyboard>#  <keybind key="W-l"><action name="Execute"><command>/usr/lib/swarmos/lock --say</command></action></keybind>\n</keyboard>#' "$root/etc/xdg/openbox/rc.xml"
grep -q 'key="W-l"' "$root/etc/xdg/openbox/rc.xml"
# Ubuntu's openbox gives the Print Screen key to scrot, which is not in the image. Here it takes a picture that can be pasted
# at once (screenshot), and with Alt only the window in front.
sed -i -e 's#<command>scrot -s</command>#<command>/usr/lib/swarmos/screenshot --window</command>#' \
  -e 's#<command>scrot</command>#<command>/usr/lib/swarmos/screenshot</command>#' "$root/etc/xdg/openbox/rc.xml"
[ "$(grep -A1 -E 'key="(A-)?Print"' "$root/etc/xdg/openbox/rc.xml" | grep -c /usr/lib/swarmos/screenshot)" = 2 ]

# The user has no password until the person chooses one in the set-up (start-password), and is locked until then: sudo
# gives nothing, so nothing the browser runs as can change the system. With the password the person is the administrator,
# which is what the group sudo means on Ubuntu. netdev may join networks.
chroot "$root" useradd --create-home --shell /bin/bash --comment SwarmOS --groups audio,video,netdev,sudo swarm
chroot "$root" passwd --lock root > /dev/null
# Casper's own steps would give the user every right, and use swap space on the computer's disks. Only these stay.
find "$root/usr/share/initramfs-tools/scripts/casper-bottom" -type f \
  ! -name 05mountpoints ! -name 12fstab ! -name 18hostname ! -name 25disable_cdrom.mount ! -name 99casperboot -delete
# casper.service asks to take the disc out and press Enter before it switches off. The two for the console would only take time.
chroot "$root" systemctl mask casper.service casper-md5check.service NetworkManager-wait-online.service systemd-networkd-wait-online.service \
  console-setup.service keyboard-setup.service
# The place of the account is ours to look after, not casper's.
echo '. /usr/lib/swarmos/data.sh' >> "$root/usr/share/initramfs-tools/scripts/casper-helpers"
# Typed without its capitals, swarm-UQRC is the same. The link is made here because two files whose names differ only in
# their case can't lie side by side where this is checked out on Windows or a Mac.
ln -s swarm-UQRC "$root/usr/bin/swarm-uqrc"
chroot "$root" systemctl enable swarmos-browser swarmos-apps swarmos-snaps swarmos-name swarmos-admin swarmos-uqrc swarmos-window NetworkManager systemd-resolved systemd-timesyncd apparmor
# For the person, from the first start on. What they choose is kept in their folder (signaling).
chroot "$root" systemctl --global enable swarmos-signaling
chroot "$root" env CASPER_GENERATE_UUID=1 update-initramfs -u -k all
rm -f "$root/etc/machine-id" "$root/var/lib/dbus/machine-id"
: > "$root/etc/machine-id"
ln -sf ../run/systemd/resolve/stub-resolv.conf "$root/etc/resolv.conf"
# The Personal Server is in the image and is also a package of its own, so that a newer one reaches a SwarmOS in use
# through "sudo swarm-get upgrade" (os/apps/personal-server). Installed here, the system knows which version it has.
bash "$here/apps/personal-server/build.sh" "$root/tmp" > /dev/null
chroot "$root" dpkg --install /tmp/Swarm-Personal-Server.deb > /dev/null
rm -rf "$root"/var/lib/apt/lists/* "$root"/var/cache/apt/*.bin "$root"/var/log/*.log "$root"/tmp/*
chroot "$root" dpkg-query -W -f '${Package} ${Version}\n' > "$out/SwarmOS$suffix.packages.txt"

echo "== The image"
mv "$root"/boot/vmlinuz-* "$iso/casper/vmlinuz"
mv "$root"/boot/initrd.img-* "$iso/casper/initrd"
chmod 644 "$iso"/casper/*
unmkinitramfs "$iso/casper/initrd" "$work/initrd"
cp "$(find "$work/initrd" -path '*/conf/uuid.conf' | head -1)" "$iso/.disk/casper-uuid-generic"
echo "SwarmOS $version $arch, Swarm Browser $browser" > "$iso/.disk/info"
mksquashfs "$root" "$iso/casper/filesystem.squashfs" -comp zstd -Xcompression-level "${SQUASH_LEVEL:-19}" -b 1M -noappend -no-progress -quiet

cat > "$iso/boot/grub/grub.cfg" <<'EOF'
set timeout=3
set default=0
# With SwarmOS on a stick and on the computer's disk there are two of the same. This tells the system which one
# the person chose (data.sh).
insmod part_gpt
insmod regexp
insmod probe
regexp --set=1:disk '^([^,]*)' "$root"
if [ -d "($disk,gpt1)/casper" ]; then
  probe --set=id --part-uuid "($disk,gpt1)"
  set from="swarmos-from=$id"
  export from
fi
# With UEFI the menu keeps the screen as the firmware made it. Another size here would leave Linux drawing in the
# old one, and the question for the start password could not be read.
if [ "$grub_platform" = pc ]; then
  if loadfont unicode; then
    set gfxmode=auto
    terminal_output gfxterm
  fi
fi
menuentry "SwarmOS" {
  set gfxpayload=keep
  linux /casper/vmlinuz persistent $from quiet loglevel=3 console=tty0 ---
  initrd /casper/initrd
}
menuentry "SwarmOS (safe graphics)" {
  set gfxpayload=keep
  linux /casper/vmlinuz persistent $from nomodeset console=tty0 ---
  initrd /casper/initrd
}
menuentry "SwarmOS (save nothing this time)" {
  set gfxpayload=keep
  linux /casper/vmlinuz nopersistent $from quiet loglevel=3 console=tty0 ---
  initrd /casper/initrd
}
submenu "Install on a disk of this computer..." {
  menuentry "No, go back" {
    configfile /boot/grub/grub.cfg
  }
  menuentry "Yes, show me the disks" {
    set gfxpayload=keep
    linux /casper/vmlinuz persistent swarmos-install $from quiet loglevel=3 console=tty0 ---
    initrd /casper/initrd
  }
}
submenu "Erase the saved account..." {
  menuentry "No, go back" {
    configfile /boot/grub/grub.cfg
  }
  menuentry "Yes, erase the account and everything else saved here" {
    set gfxpayload=keep
    linux /casper/vmlinuz persistent swarmos-erase $from quiet loglevel=3 console=tty0 ---
    initrd /casper/initrd
  }
}
EOF
grub-script-check "$iso/boot/grub/grub.cfg"
cp -r "/usr/lib/grub/$grub-efi" "$iso/boot/grub/"
mkdir "$iso/boot/grub/fonts"
cp /usr/share/grub/unicode.pf2 "$iso/boot/grub/fonts/"
# UEFI: Ubuntu's signed files, so that Secure Boot can stay on.
cp "/usr/lib/shim/shim$efi.efi.signed.latest" "$iso/EFI/boot/boot$efi.efi"
cp "/usr/lib/shim/mm$efi.efi" "$iso/EFI/boot/mm$efi.efi"
cp "/usr/lib/grub/$grub-efi-signed/gcd$efi.efi.signed" "$iso/EFI/boot/grub$efi.efi"
truncate -s 8M "$work/efi.img"
mkfs.vfat -n SWARMOS-EFI "$work/efi.img" > /dev/null
mcopy -s -i "$work/efi.img" "$iso/EFI" ::
# Grub looks here first. Without this file it would take the first drive that looks like a live system.
cat > "$work/grub.cfg" <<'EOF'
regexp --set=1:disk '^([^,]*)' "$root"
set root="$disk"
set prefix="($root)/boot/grub"
source "$prefix/grub.cfg"
EOF
grub-script-check "$work/grub.cfg"
mmd -i "$work/efi.img" ::/boot ::/boot/grub
mcopy -i "$work/efi.img" "$work/grub.cfg" ::/boot/grub/grub.cfg
# The same parts in the same places for both kinds of processor: the image first, then the part UEFI starts from.
# The account, the installer and the update count on that (data.sh, install-disk).
parts=(-partition_offset 16 -append_partition 2 28732ac11ff8d211ba4b00a0c93ec93b "$work/efi.img" -appended_part_as_gpt
  -iso_mbr_part_type a2a0d0ebe5b9334487c068b6b72699c7 -c boot.catalog)
uefi=(-e '--interval:appended_partition_2:::' -no-emul-boot)
bios=()
if [ "$arch" = amd64 ]; then
  cp -r /usr/lib/grub/i386-pc "$iso/boot/grub/"
  grub-mkimage -O i386-pc-eltorito -p /boot/grub -o "$iso/boot/grub/i386-pc/eltorito.img" biosdisk iso9660
  bios=(--grub2-mbr /usr/lib/grub/i386-pc/boot_hybrid.img --protective-msdos-label -partition_cyl_align off --mbr-force-bootable
    -b boot/grub/i386-pc/eltorito.img -no-emul-boot -boot-load-size 4 -boot-info-table --grub2-boot-info -eltorito-alt-boot)
fi
xorriso -as mkisofs -quiet -r -J -joliet-long -iso-level 3 -V SwarmOS -o "$work/SwarmOS.iso" \
  "${parts[@]}" "${bios[@]}" "${uefi[@]}" "$iso"
# The image is one file to download, and a release on GitHub takes no file of 2 GB or more. bobdub asked for this:
# joining parts is not something most people will do. That also keeps it clear of the account, which begins at 3 GB
# (data.sh): an image that reached it would erase it.
size=$(stat -c %s "$work/SwarmOS.iso")
echo "The image is $((size / 1024 / 1024)) MB."
[ "$size" -lt $((2000 * 1024 * 1024)) ] || { echo "The image is too large to be one file on GitHub." >&2; exit 1; }
mv "$work/SwarmOS.iso" "$out/SwarmOS$suffix.iso"
(cd "$out" && sha256sum "SwarmOS$suffix.iso" > "SwarmOS$suffix.iso.sha256")
echo "$version" > "$out/SwarmOS$suffix.version"
ls -l "$out"
