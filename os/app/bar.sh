#!/usr/bin/env bash
# Builds the bar of SwarmOS (tint2) for a system that has no tint2 of its own, which is Fedora. It is the bar that the image
# has: the source of Ubuntu's tint2 17.0.1 and the one fix Ubuntu adds to it (bar.patch). The program to set it up by hand,
# tint2conf, is left out, because nothing in SwarmOS opens it. Needs a C compiler, cmake and what fedora.sh names.
#
#   bash os/app/bar.sh <folder for the result>
#
# The folder then holds tint2, and COPYING, the license it comes under.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=$(mkdir -p "$1" && cd "$1" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
name=tint2_17.0.1.orig.tar.bz2
sha256=9d4d11708de71d7677330ad5e3938c38fc227c3fbe20a4d3dc57ec8f4e3ae98c
# Ubuntu has it in the first place for as long as one of its versions does, and in the second for good.
for from in https://archive.ubuntu.com/ubuntu/pool/universe/t/tint2 https://launchpad.net/ubuntu/+archive/primary/+sourcefiles/tint2/17.0.1-1.1build2; do
  ! curl -fsSL --retry 3 -o "$work/$name" "$from/$name" || break
done
echo "$sha256  $work/$name" | sha256sum --check --quiet
mkdir "$work/source"
tar -xjf "$work/$name" -C "$work/source" --strip-components=1
patch -d "$work/source" -p1 < "$here/bar.patch"
# The source asks for a cmake so old that a new one wants to be told it may.
cmake -S "$work/source" -B "$work/build" -DCMAKE_BUILD_TYPE=Release -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
  -DENABLE_TINT2CONF=OFF -DENABLE_EXTRA_THEMES=OFF > "$work/log" 2>&1 || { cat "$work/log"; exit 1; }
make -C "$work/build" -j"$(nproc)" >> "$work/log" 2>&1 || { cat "$work/log"; exit 1; }
install -m 755 "$work/build/tint2" "$out/tint2"
install -m 644 "$work/source/COPYING" "$out/COPYING"
