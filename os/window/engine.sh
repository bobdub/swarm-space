#!/usr/bin/env bash
# Makes engine.zip: QEMU for Windows with just what SwarmOS-Linux.exe starts, from MSYS2's packages. The app carries it inside
# (SwarmOS-Linux.csproj) and unpacks it at its first start (Engine.cs).
#
#   bash os/window/engine.sh [folder for engine.zip, default os/window]
#
# Runs in MSYS2's UCRT64 shell on Windows, with the packages installed that the workflow names
# (.github/workflows/swarmos-window.yml). What goes in is listed in the zip, with each package's version and licence.
set -euo pipefail

out=$(mkdir -p "${1:-$(dirname "$0")}" && cd "${1:-$(dirname "$0")}" && pwd)
bin=/ucrt64/bin
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/engine/share" "$work/engine/licenses"

# The programs, and SDL3: MSYS2's SDL2 is a thin layer over it and loads it by name when it starts, so nothing lists it.
programs=(qemu-system-x86_64.exe qemu-img.exe)
loaded=(SDL3.dll)
# Every library they need, and what those need. What Windows brings itself is not ours to carry.
for file in "${programs[@]}" "${loaded[@]}"; do ntldd -R "$bin/$file"; done | tr '\\' '/' > "$work/needed"
sed -n 's/^[[:space:]]*\([^ ]*\) => \(.*\) (0x[0-9a-fA-F]*)$/\2/p' "$work/needed" | grep -i '/ucrt64/bin/' |
  while read -r library; do cygpath -u "$library"; done | sort -u > "$work/libraries"
# A library found anywhere else than in MSYS2 or in Windows is one of this computer only, and would be missing on another.
# What is found nowhere is mostly Windows' own business (sets of functions, parts that only some editions have). If it is
# ours, the programs do not start below.
if grep -v -i -E '/ucrt64/bin/|/windows/|=> not found' "$work/needed" | sort -u | grep .; then
  echo "These are needed and come from neither MSYS2 nor Windows." >&2
  exit 1
fi
grep -E '^[[:space:]]?[^[:space:]]+ => not found' "$work/needed" | sort -u || true
[ "$(wc -l < "$work/libraries")" -gt 20 ]
for file in "${programs[@]}" "${loaded[@]}"; do echo "$bin/$file"; done >> "$work/libraries"
sort -u -o "$work/libraries" "$work/libraries"
xargs -a "$work/libraries" cp -t "$work/engine/"

# What the machine is started with: its BIOS, the picture card's BIOS, and the small pieces q35 asks for.
for file in bios-256k.bin vgabios-virtio.bin vgabios-stdvga.bin kvmvapic.bin linuxboot_dma.bin efi-virtio.rom; do
  cp "/ucrt64/share/qemu/$file" "$work/engine/share/"
done
# The screen's door will not open without a table of keys, though the app sends the keys by where they sit, not by name.
mkdir -p "$work/engine/share/keymaps"
cp /ucrt64/share/qemu/keymaps/en-us "$work/engine/share/keymaps/"

# Whose work this is. QEMU is under the GPL, version 2, and so are several of the libraries: their source is MSYS2's,
# at the versions named here.
{
  echo "The virtual machine in SwarmOS-Linux.exe is QEMU (https://www.qemu.org), unchanged, as MSYS2 builds it for Windows,"
  echo "with the libraries it needs. Each package is listed below with its version, and the licences are in the folders beside"
  echo "this file. The source of every package, and how MSYS2 built it, is at https://packages.msys2.org/ under its name."
  echo
  xargs -a "$work/libraries" pacman -Qqo | sort -u | while read -r package; do
    pacman -Q "$package"
    for licences in "/ucrt64/share/licenses/${package#mingw-w64-ucrt-x86_64-}" "/ucrt64/share/licenses/$package"; do
      [ ! -d "$licences" ] || cp -r "$licences" "$work/engine/licenses/"
    done
  done
} > "$work/engine/licenses/PACKAGES.txt"
cat "$work/engine/licenses/PACKAGES.txt"

# It has to start by itself, away from MSYS2 and with nothing but Windows to find its libraries in, as it will on a person's
# computer. PowerShell starts it, because that is how Windows starts a program: MSYS2's shell looks for libraries its own way.
windows=$(cygpath -u "$SYSTEMROOT")
powershell=$windows/System32/WindowsPowerShell/v1.0/powershell.exe
"$powershell" -NoProfile -File "$(cygpath -w "$(dirname "$0")/engine-check.ps1")" "$(cygpath -w "$work/engine")"

[ ! -e "$out/engine.zip" ] || unlink "$out/engine.zip"
"$powershell" -NoProfile -Command \
  "Compress-Archive -Path '$(cygpath -w "$work/engine")\\*' -DestinationPath '$(cygpath -w "$out/engine.zip")' -CompressionLevel Optimal"
du -sh "$work/engine" "$out/engine.zip"
