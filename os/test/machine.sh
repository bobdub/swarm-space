# shellcheck shell=bash
# The virtual machine that boot.sh and update.sh start SwarmOS in. They set `out`, the folder for pictures and logs, and
# `stick`, and put what the start is told into $out/tmpfiles.extra.

# The image is for the kind of processor it was built on, and is started on the same kind.
arch=$(dpkg --print-architecture)
minutes=${BOOT_MINUTES:-25}
whole=1
case $arch in
  amd64)
    suffix= first=bios
    # Without KVM the processor is made up in software. Its newest instructions crash Chromium's drawing, so it is an older one.
    # The display card of SwarmOS.exe (os/window/Machine.cs). Its picture lies in ordinary memory. With the usual one (std) each dot
    # goes through to the card, which some of the computers of GitHub do so slowly that the whole desktop waits for it.
    computer=(qemu-system-x86_64 -accel "tcg,thread=multi" -cpu Nehalem -vga virtio)
    if [ -w /dev/kvm ]; then computer=(qemu-system-x86_64 -accel kvm -cpu host -vga virtio); fi
    # The keyboard is part of the computer.
    keyboard=()
    firmware=/usr/share/OVMF/OVMF_CODE_4M.ms.fd variables=/usr/share/OVMF/OVMF_VARS_4M.ms.fd
    secure=(-machine "q35,smm=on" -global "driver=cfi.pflash01,property=secure,value=on")
    inner=ide-hd
    ;;
  arm64)
    suffix=-arm64 first=first
    computer=(qemu-system-aarch64 -machine virt -accel "tcg,thread=multi" -cpu neoverse-n1 -device virtio-gpu-pci)
    if [ -w /dev/kvm ]; then computer=(qemu-system-aarch64 -machine virt -accel kvm -cpu host -device virtio-gpu-pci); fi
    # This kind of virtual machine has no keyboard unless it is given one, and the password has to be typed.
    keyboard=(-device usb-kbd)
    firmware=/usr/share/AAVMF/AAVMF_CODE.ms.fd variables=/usr/share/AAVMF/AAVMF_VARS.ms.fd
    secure=()
    inner=virtio-blk-pci
    [ -w /dev/kvm ] || [ -n "${SWARMOS_TEST_WHOLE:-}" ] || whole=
    ;;
  *) echo "There is no SwarmOS for $arch." >&2; exit 1 ;;
esac
# Made up in software, everything takes many times as long. look.sh is told, and waits longer before it gives up.
slow=
if [ ! -w /dev/kvm ]; then
  slow=1
  minutes=${BOOT_MINUTES:-90}
fi

monitor() { socat - "UNIX-CONNECT:$out/monitor" > /dev/null || true; }

# Types the password that look.sh chose, on a German keyboard, when the screen asks for it: only then are there
# just a few colors and this blue among them.
type_password() {
  echo "screendump $out/$1.ppm" | monitor
  sleep 1
  [ "$(convert "$out/$1.ppm" -format %k info: 2> /dev/null || echo 999)" -le 16 ] || return 0
  [ "$(convert "$out/$1.ppm" -fuzz 5% -fill black +opaque '#55ffff' -format '%[fx:mean > 0]' info:)" = 1 ] || return 0
  cp "$out/$1.ppm" "$out/$1-password.ppm"
  echo "the screen asks for the password, and it is typed"
  local key
  for key in y z x 8 7 6 5 4 ret; do echo "sendkey $key" | monitor; sleep 0.3; done
  sleep 10
}

# look.sh asks for a picture of the screen with a line of its own. Each is taken once.
take_pictures() {
  local wanted
  for wanted in $(sed -n 's/^swarmos-test: picture \([a-z-]*\).*/\1/p' "$out/$1.log" 2> /dev/null); do
    [ -e "$out/$1-$wanted.ppm" ] || echo "screendump $out/$1-$wanted.ppm" | monitor
  done
}

# start <name> <what qemu needs for this firmware>...
start() {
  local name=$1; shift
  echo "== $name"
  rm -f "$out/$name.log" "$out/monitor"
  "${computer[@]}" -m 4096 -smp 4 -display none \
    -drive "if=none,id=stick,format=raw,file=$stick" -device qemu-xhci -device usb-storage,drive=stick,removable=on "$@" \
    -device usb-tablet "${keyboard[@]}" -chardev "file,id=report,path=$out/$name.log" \
    -nic "user,model=virtio-net-pci,guestfwd=tcp:10.0.2.100:7-chardev:report" \
    -fw_cfg "name=opt/io.systemd.credentials/tmpfiles.extra,file=$out/tmpfiles.extra" \
    -monitor "unix:$out/monitor,server,nowait" &
  local vm=$! began=$SECONDS until=$((SECONDS + minutes * 60)) done= drawn=1
  while kill -0 $vm 2> /dev/null && [ $SECONDS -lt $until ]; do
    if grep -aqs '^swarmos-test: end' "$out/$name.log"; then done=1; echo "it reported its end after $(((SECONDS - began) / 60)) minutes"; break; fi
    take_pictures "$name"
    sleep 2
    type_password "$name"
  done
  # A title proves little: the page has to be on screen. Where nothing is drawn yet, it has a handful of colors.
  # The installer has no page.
  local colors=0
  while [ "$name" != install ] && kill -0 $vm 2> /dev/null; do
    # A screen nobody touched for ten minutes goes dark, and a slow start takes longer than that. A key wakes it.
    echo 'sendkey shift' | monitor
    sleep 2
    echo "screendump $out/$name.ppm" | monitor
    sleep 3
    colors=$(convert "$out/$name.ppm" -gravity center -crop 80%x60%+0+0 +repage -format %k info: 2> /dev/null || echo 0)
    if [ "$colors" -gt 500 ] || [ $SECONDS -ge $until ]; then break; fi
  done
  if [ "$name" != install ]; then
    echo "the page has $colors colors"
    [ "$colors" -gt 500 ] || drawn=
  fi
  if [ -n "$done" ]; then
    # As the power button does it, so that the stick is written properly.
    echo system_powerdown | monitor
    for ((i = 0; i < 120; i++)); do kill -0 $vm 2> /dev/null || break; sleep 1; done
  fi
  if [ -z "$done" ] && kill -0 $vm 2> /dev/null; then
    # Where the machine is, for whoever reads this log: in the firmware, in grub or in Linux, and whether it runs.
    echo "It never reported its end. The virtual machine says:"
    # The count above is of the middle of the screen. Words at its edge are a question or a shell that waits.
    echo "screendump $out/$name-stuck.ppm" | monitor
    sleep 2
    echo "the whole screen has $(convert "$out/$name-stuck.ppm" -format %k info: 2> /dev/null || echo an unknown number of) colors"
    for ask in 'info status' 'info registers' 'x /6i $pc' 'info usb' 'info block'; do
      echo "$ask" | timeout 10 socat - "UNIX-CONNECT:$out/monitor" 2> /dev/null | tr -d '\r' | grep -av '^QEMU\|^(qemu) *$' | head -n 14 || true
    done
  fi
  if kill -0 $vm 2> /dev/null; then echo "It did not switch off."; kill $vm; done=; fi
  wait $vm || true
  grep -a '^swarmos-test:' "$out/$name.log" || true
  if [ -z "$done" ] || [ -z "$drawn" ] || grep -aq '^swarmos-test: FAIL' "$out/$name.log"; then
    echo "$name: failed"
    return 1
  fi
}

uefi=("${secure[@]}"
  -drive "if=pflash,format=raw,readonly=on,file=$firmware"
  -drive "if=pflash,format=raw,file=$out/vars.fd")
