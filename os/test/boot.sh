#!/usr/bin/env bash
# Starts SwarmOS.iso in a virtual machine as a USB stick, a few times, and looks at the desktop from inside:
# with BIOS on a fresh stick, with UEFI and Secure Boot on the same stick, and once more after a newer image
# was written to it. What the first start kept must be there both times. The first one also chooses a password, which
# the other two have to type. Then the stick installs SwarmOS on an empty disk, account and all, and the disk starts.
# Last, the stick fetches a newer SwarmOS by itself, from a server here, puts it in place at its next start, and
# still has the account. At the end the image's files are copied onto a stick, as some programs write one, and SwarmOS
# has to start from that too and say what such a stick can't do.
#
#   bash os/test/boot.sh os/dist/SwarmOS.iso [folder for pictures and logs]
#
# The image for ARM computers (SwarmOS-arm64.iso) is started on an ARM computer, and only with UEFI, which is all it
# starts with. Where that computer has no KVM every start takes many times as long, so there the test is the short
# one: a first start, a second with the password and Secure Boot, and fetching a newer SwarmOS and starting it.
# SWARMOS_TEST_WHOLE=1 asks for the rest too, which is the same code on both kinds of processor.
#
# Nothing in the image knows about this test. systemd takes a file from the virtual machine's firmware
# (the credential tmpfiles.extra), and it becomes the user's own openbox autostart.
set -euo pipefail

iso=$1
out=$(mkdir -p "${2:-os/dist/test}" && cd "${2:-os/dist/test}" && pwd)
here=$(cd "$(dirname "$0")" && pwd)

. "$here/machine.sh"

stick=$out/stick.img
cp --sparse=always "$iso" "$stick"
truncate -s 8G "$stick"
cp "$variables" "$out/vars.fd"

printf '%s\n' \
  'd /home/swarm/.config 0755 swarm swarm' \
  'd /home/swarm/.config/openbox 0755 swarm swarm' \
  "f+~ /home/swarm/.config/openbox/autostart 0644 swarm swarm - $(base64 -w0 "$here/look.sh")" > "$out/tmpfiles.extra"
[ -z "$slow" ] || echo 'f /etc/swarmos-test-slow' >> "$out/tmpfiles.extra"

# Makes another image in a folder. It differs from the first image only in its id.
newer_image() {
  local work=$1
  mkdir -p "$work/conf"
  cat /proc/sys/kernel/random/uuid > "$work/conf/uuid.conf"
  xorriso -osirrox on -indev "$iso" -extract /casper/initrd "$work/initrd" 2> /dev/null
  chmod u+w "$work/initrd"
  # A later piece of an initrd wins over an earlier one. Each starts at a multiple of four bytes.
  truncate -s %4 "$work/initrd"
  (cd "$work" && echo conf/uuid.conf | cpio --quiet -o -H newc) >> "$work/initrd"
  xorriso -indev "$iso" -outdev "$work/newer.iso" -boot_image any replay \
    -map "$work/initrd" /casper/initrd -map "$work/conf/uuid.conf" /.disk/casper-uuid-generic 2> /dev/null
}

# Writes another image over the stick, the way the usual programs do: the image goes to the start, and what
# was the first and last megabyte is gone.
write_newer_image() {
  local work=$out/newer
  newer_image "$work"
  dd if=/dev/zero of="$stick" bs=1M count=1 conv=notrunc status=none
  dd if=/dev/zero of="$stick" bs=1M count=1 seek=$(($(stat -c %s "$stick") / 1048576 - 1)) conv=notrunc status=none
  dd if="$work/newer.iso" of="$stick" bs=1M conv=notrunc status=none
}

kept() {
  grep -aq '^swarmos-test: ok   kept from the last start' "$out/$1.log" || { echo "The stick kept nothing."; exit 1; }
  grep -aq '^swarmos-test: ok   the password opened the stick' "$out/$1.log" || { echo "Nothing asked for the password."; exit 1; }
}

cp "$out/tmpfiles.extra" "$out/later"
echo 'f /etc/swarmos-first-start' >> "$out/tmpfiles.extra"
# SWARMOS_TEST_FLATHUB=1 also adds a program from Flathub and takes it away again (look.sh).
[ -z "${SWARMOS_TEST_FLATHUB:-}" ] || echo 'f /etc/swarmos-test-flathub' >> "$out/tmpfiles.extra"
# The first start is with BIOS where the image has one.
if [ "$first" = bios ]; then start bios; else start "$first" "${uefi[@]}"; fi
cp "$out/later" "$out/tmpfiles.extra"
# This start has a second stick beside SwarmOS's own, as a person plugs one in for their files (look.sh).
truncate -s 64M "$out/other.img"
mkfs.vfat -n SWARMTEST "$out/other.img" > /dev/null
echo hello > "$out/hello.txt"
mcopy -i "$out/other.img" "$out/hello.txt" ::
# It has USB sockets of its own. In the four of the first set it would take the place of the ARM computer's keyboard, which
# then sits behind a made-up hub and types nothing: the password could not be entered, and the start never went on.
start uefi "${uefi[@]}" -drive "if=none,id=other,format=raw,file=$out/other.img" \
  -device qemu-xhci,id=sockets -device usb-storage,bus=sockets.0,drive=other,removable=on
kept uefi
grep -aq '^swarmos-test: ok   and written' "$out/uefi.log" || { echo "The second stick was not opened."; exit 1; }
rm -f "$out/other.img" "$out/hello.txt"
grep -aq '^swarmos-test: ok   secure boot' "$out/uefi.log" || { echo "Secure Boot was off."; exit 1; }

if [ -n "$whole" ]; then
echo "== writing a newer image"
grep -aq '^swarmos-test: files of the first image are there' "$out/uefi.log" || { echo "The system kept nothing."; exit 1; }
write_newer_image
start newer "${uefi[@]}"
kept newer
if grep -aq '^swarmos-test: files of the first image are there' "$out/newer.log"; then
  echo "Files of the older system are mixed into the newer one."
  exit 1
fi

truncate -s 9G "$out/disk.img"
disk=(-drive "if=none,id=disk,format=raw,file=$out/disk.img")
# As grub starts it after "Install", so that the test needs no keys in its menu.
xorriso -osirrox on -indev "$out/newer/newer.iso" -extract /casper/vmlinuz "$out/newer/vmlinuz" 2> /dev/null
start install "${disk[@]}" -device "$inner,drive=disk" -kernel "$out/newer/vmlinuz" -initrd "$out/newer/initrd" \
  -append "persistent swarmos-install quiet loglevel=3 console=tty0"
# The stick stays in, with the same image and an account of its own. The one on the disk must be opened.
start installed "${uefi[@]}" "${disk[@]}" -device nvme,serial=swarmos,drive=disk,bootindex=1
kept installed
if grep -aq '^swarmos-test: this is the stick it was installed from' "$out/installed.log"; then
  echo "The disk was started, but the stick was opened."
  exit 1
fi
rm -rf "$out/disk.img" "$out/newer"
fi

echo "== fetching a newer SwarmOS"
# Published as .github/workflows/swarmos.yml does it, with a key made here. The stick is told to trust that key and to
# ask this computer, which is all the test changes: 10.0.2.2 is this computer as the virtual machine sees it.
newer_image "$out/fetched"
PART_MB=700 bash "$here/../release.sh" "$out/fetched/newer.iso" 9999.01.01.0000 "$out/release" "${suffix#-}"
own=$(sfdisk -d "$out/fetched/newer.iso" 2> /dev/null | sed -n 's/^[^ ]*2 :.*uuid=\([0-9A-Fa-f-]*\).*/\1/p')
rm "$out/fetched/newer.iso"
openssl genrsa -out "$out/fetched/key.pem" 2048 2> /dev/null
openssl rsa -in "$out/fetched/key.pem" -pubout -out "$out/fetched/key.pub" 2> /dev/null
openssl dgst -sha256 -sign "$out/fetched/key.pem" -out "$out/fetched/signature" "$out/release/swarmos$suffix.list"
node "$here/../../scripts/app-release.mjs" seal "$out/release/swarmos$suffix.list" "$out/fetched/signature" "$out/release/swarmos$suffix.json"
port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
# Our releases lie side by side: "swarmos", and "swarm-apps" with a newer Personal Server than the image has, which
# has to arrive through "sudo swarm-get upgrade" (look.sh).
mkdir -p "$out/site/apps"
ln -s ../release "$out/site/swarmos"
SWARM_APP_VERSION=9999.0.0 bash "$here/../apps/personal-server/build.sh" "$out/site/apps" > /dev/null
bash "$here/../apps/release.sh" "$out/site/apps" "$out/site/swarm-apps"
openssl dgst -sha256 -sign "$out/fetched/key.pem" -out "$out/fetched/signature" "$out/site/swarm-apps/swarm-apps.list"
node "$here/../../scripts/app-release.mjs" seal "$out/site/swarm-apps/swarm-apps.list" "$out/fetched/signature" "$out/site/swarm-apps/swarm-apps.json"
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$out/site" > /dev/null 2>&1 &
server=$!
trap 'kill $server 2> /dev/null || true' EXIT
printf '%s\n' \
  "f+~ /usr/share/swarmos/signing-key.pem 0644 root root - $(base64 -w0 "$out/fetched/key.pub")" \
  "f+~ /usr/share/swarmos/system-from 0644 root root - $(echo "http://10.0.2.2:$port/swarmos" | base64 -w0)" \
  'f /etc/swarmos-test-update' 'd /snap/swarmos-test-snap 0755 root root -' >> "$out/tmpfiles.extra"
start update "${uefi[@]}"
kept update
grep -aq '^swarmos-test: ok   it lies ready for the next start' "$out/update.log" || { echo "Nothing was fetched."; exit 1; }
cp "$out/later" "$out/tmpfiles.extra"
# This start writes the newer SwarmOS over the old one before anything else, and starts once more by itself.
start updated "${uefi[@]}"
kept updated
kill $server 2> /dev/null || true
grep -aq "^swarmos-test: image $(cat "$out/fetched/conf/uuid.conf")\$" "$out/updated.log" || { echo "It is not the newer SwarmOS that started."; exit 1; }
grep -aq '^swarmos-test: the newer SwarmOS still lies there' "$out/updated.log" && { echo "What was fetched was not cleared away."; exit 1; }
# As if a person had added a snap before: it goes with the old system, and its name stays.
grep -aq '^swarmos-test: ok   the snap that was added is remembered' "$out/updated.log" || { echo "The snap that was added is forgotten."; exit 1; }
grep -aq '^swarmos-test: a snap of the older system still lies there' "$out/updated.log" && { echo "A snap of the older system is mixed into the newer one."; exit 1; }
# The computer's own list of what to start names this part of the drive by its id, so it has to stay.
id=$(sed -n 's/^swarmos-test: the part the computer starts has the id //p' "$out/update.log")
echo "The newer image by itself would give it the id $own, and it had $id."
[ -n "$id" ] && grep -aq "^swarmos-test: the part the computer starts has the id $id\$" "$out/updated.log" || { echo "The part the computer starts got another id."; exit 1; }
rm -rf "$stick" "$out/fetched" "$out/release" "$out/site"
if [ -z "$whole" ]; then
  rm -rf "$out/later" "$out/vars.fd" "$out/monitor" "$out/tmpfiles.extra"
  echo "SwarmOS started with UEFI and Secure Boot, kept its data behind a password, and updated itself. The rest of this test was left out: it is run on Intel, where a start takes minutes."
  exit 0
fi

echo "== a stick made by copying the image's files onto it"
# As Rufus does unless it is told otherwise: one part for files under an old-style table, and the image's files in it.
# A computer starts from it too, but it has no room for the account and no image to put a newer one over, and SwarmOS
# has to say that this is why nothing is kept.
stick=$out/copied.img
mkdir "$out/files"
xorriso -osirrox on -indev "$iso" -extract / "$out/files" 2> /dev/null
chmod -R u+rwX "$out/files"
truncate -s 8G "$stick"
echo 'start=2048, type=c, bootable' | sfdisk -q "$stick"
mkfs.vfat -F 32 -n SWARMOS --offset 2048 "$stick" $((8 * 1024 * 1024 - 1024)) > /dev/null
for file in "$out/files"/* "$out/files"/.disk; do MTOOLS_SKIP_CHECK=1 mcopy -s -Q -i "$stick@@1048576" "$file" ::; done
rm -rf "$out/files"
cp "$variables" "$out/vars.fd"
cp "$out/later" "$out/tmpfiles.extra"
echo 'f /etc/swarmos-test-copied' >> "$out/tmpfiles.extra"
# This start has no password to wait for and nothing to fetch, so it is given less time before it counts as stuck.
minutes=10
# Three times: what once went wrong here did so at one start in three, when the image was looked for at the very
# moment the computer read the stick's partitions again (swarmos_enter in data.sh).
for again in 1 2 3; do
  start copied "${uefi[@]}"
  grep -aq '^swarmos-test: ok   a stick of copied files says so' "$out/copied.log" || { echo "Nothing said why the stick keeps no data."; exit 1; }
done
rm -rf "$stick" "$out/later" "$out/vars.fd" "$out/monitor" "$out/tmpfiles.extra"
echo "SwarmOS started with BIOS and UEFI, and kept its data behind a password, also through a newer image, on a disk, and through updating itself. It also started from a stick of copied files, and said what that stick can't do."
