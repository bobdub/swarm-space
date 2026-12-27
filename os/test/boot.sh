#!/usr/bin/env bash
# Starts SwarmOS.iso in a virtual machine as a USB stick, three times, and looks at the desktop from inside:
# with BIOS on a fresh stick, with UEFI and Secure Boot on the same stick, and once more after a newer image
# was written to it. What the first start kept must be there both times.
#
#   bash os/test/boot.sh os/dist/SwarmOS.iso [folder for pictures and logs]
#
# Nothing in the image knows about this test. systemd takes a file from the virtual machine's firmware
# (the credential tmpfiles.extra), and it becomes the user's own openbox autostart.
set -euo pipefail

iso=$1
out=$(mkdir -p "${2:-os/dist/test}" && cd "${2:-os/dist/test}" && pwd)
here=$(cd "$(dirname "$0")" && pwd)
minutes=${BOOT_MINUTES:-15}

# Without KVM the processor is made up in software. Its newest instructions crash Chromium's drawing, so it is an older one.
accel=(-accel "tcg,thread=multi" -cpu Nehalem)
if [ -w /dev/kvm ]; then accel=(-accel kvm -cpu host); fi

stick=$out/stick.img
cp --sparse=always "$iso" "$stick"
truncate -s 8G "$stick"
cp /usr/share/OVMF/OVMF_VARS_4M.ms.fd "$out/vars.fd"

printf '%s\n' \
  'd /home/swarm/.config 0755 swarm swarm' \
  'd /home/swarm/.config/openbox 0755 swarm swarm' \
  "f+~ /home/swarm/.config/openbox/autostart 0644 swarm swarm - $(base64 -w0 "$here/look.sh")" > "$out/tmpfiles.extra"

# start <name> <what qemu needs for this firmware>...
start() {
  local name=$1; shift
  echo "== $name"
  rm -f "$out/$name.log" "$out/monitor"
  qemu-system-x86_64 "${accel[@]}" -m 4096 -smp 4 -display none -vga std "$@" \
    -drive "if=none,id=stick,format=raw,file=$stick" -device qemu-xhci -device usb-storage,drive=stick,removable=on \
    -device usb-tablet -chardev "file,id=report,path=$out/$name.log" \
    -nic "user,model=virtio-net-pci,guestfwd=tcp:10.0.2.100:7-chardev:report" \
    -fw_cfg "name=opt/io.systemd.credentials/tmpfiles.extra,file=$out/tmpfiles.extra" \
    -monitor "unix:$out/monitor,server,nowait" &
  local vm=$! until=$((SECONDS + minutes * 60)) done=
  while kill -0 $vm 2> /dev/null && [ $SECONDS -lt $until ]; do
    if grep -qs '^swarmos-test: end' "$out/$name.log"; then done=1; break; fi
    sleep 2
  done
  # A title proves little: the page has to be on screen. Where nothing is drawn yet, it has a handful of colors.
  local colors=0
  while kill -0 $vm 2> /dev/null; do
    echo "screendump $out/$name.ppm" | socat - "UNIX-CONNECT:$out/monitor" > /dev/null || true
    sleep 3
    colors=$(convert "$out/$name.ppm" -gravity center -crop 80%x60%+0+0 +repage -format %k info: 2> /dev/null || echo 0)
    if [ "$colors" -gt 500 ] || [ $SECONDS -ge $until ]; then break; fi
  done
  echo "the page has $colors colors"
  if [ -n "$done" ]; then
    # As the power button does it, so that the stick is written properly.
    echo system_powerdown | socat - "UNIX-CONNECT:$out/monitor" > /dev/null
    for ((i = 0; i < 120; i++)); do kill -0 $vm 2> /dev/null || break; sleep 1; done
  fi
  if kill -0 $vm 2> /dev/null; then echo "It did not switch off."; kill $vm; done=; fi
  wait $vm || true
  grep -a '^swarmos-test:' "$out/$name.log" || true
  if [ -z "$done" ] || [ "$colors" -le 500 ] || grep -aq '^swarmos-test: FAIL' "$out/$name.log"; then
    echo "$name: failed"
    return 1
  fi
}

# The person's part of the stick, as a file system inside its file. It begins where os/initramfs/data.sh says.
data="$stick?offset=$((3 * 1024 * 1024 * 1024))"

# Writes another image over the stick, the way the usual programs do: the image goes to the start, and what
# was the first and last megabyte is gone. It differs from the first image only in its id.
write_newer_image() {
  local work=$out/newer
  mkdir -p "$work/conf"
  cat /proc/sys/kernel/random/uuid > "$work/conf/uuid.conf"
  xorriso -osirrox on -indev "$iso" -extract /casper/initrd "$work/initrd" 2> /dev/null
  chmod u+w "$work/initrd"
  # A later piece of an initrd wins over an earlier one. Each starts at a multiple of four bytes.
  truncate -s %4 "$work/initrd"
  (cd "$work" && echo conf/uuid.conf | cpio --quiet -o -H newc) >> "$work/initrd"
  xorriso -indev "$iso" -outdev "$work/newer.iso" -boot_image any replay \
    -map "$work/initrd" /casper/initrd -map "$work/conf/uuid.conf" /.disk/casper-uuid-generic 2> /dev/null
  dd if=/dev/zero of="$stick" bs=1M count=1 conv=notrunc status=none
  dd if=/dev/zero of="$stick" bs=1M count=1 seek=$(($(stat -c %s "$stick") / 1048576 - 1)) conv=notrunc status=none
  dd if="$work/newer.iso" of="$stick" bs=1M conv=notrunc status=none
}

kept() {
  grep -aq '^swarmos-test: ok   kept from the last start' "$out/$1.log" || { echo "The stick kept nothing."; exit 1; }
}

start bios
uefi=(-machine "q35,smm=on" -global "driver=cfi.pflash01,property=secure,value=on"
  -drive "if=pflash,format=raw,readonly=on,file=/usr/share/OVMF/OVMF_CODE_4M.ms.fd"
  -drive "if=pflash,format=raw,file=$out/vars.fd")
start uefi "${uefi[@]}"
kept uefi
grep -aq '^swarmos-test: ok   secure boot' "$out/uefi.log" || { echo "Secure Boot was off."; exit 1; }

echo "== writing a newer image"
echo "from the older system" > "$out/stale"
debugfs -w -R "write $out/stale /upper/etc/stale" "$data" 2> /dev/null
debugfs -R "stat /upper/etc/stale" "$data" 2> /dev/null | grep -q '^Inode' || { echo "The test could not write to the stick."; exit 1; }
write_newer_image
start newer "${uefi[@]}"
kept newer
if debugfs -R "stat /upper/etc/stale" "$data" 2> /dev/null | grep -q '^Inode'; then
  echo "Files of the older system are mixed into the newer one."
  exit 1
fi
rm -rf "$stick" "$out/newer" "$out/stale" "$out/vars.fd" "$out/monitor" "$out/tmpfiles.extra"
echo "SwarmOS started with BIOS and UEFI, and kept its data, also through a newer image."
