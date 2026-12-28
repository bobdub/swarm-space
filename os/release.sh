#!/usr/bin/env bash
# Makes what a SwarmOS that is in use needs to update itself: the image in parts, because a release on GitHub takes no
# file over 2 GB, and the list that names them. The list is signed after this (scripts/app-sign.sh). Its readers are
# verify-system and install-system in os/files/usr/lib/swarmos.
#
#   bash os/release.sh <SwarmOS.iso> <version> <folder for the result> [arm64]
#
# One part is named SwarmOS-<version>.iso, and is the image as it is. More are named SwarmOS-<version>.iso.00 and so on.
# With arm64 it is the image for ARM computers: SwarmOS-<version>-arm64.iso, in a list of its own, swarmos-arm64.list,
# which says "swarmos-arm64" where the other says "swarmos". A SwarmOS in use takes only the list for its own kind of
# processor (verify-system), so neither image can ever be written over the other kind.
# PART_MB sets how large a part may be. Uses only what a runner has: it runs beside the signing key.
set -euo pipefail
iso=$1 version=$2
out=$(mkdir -p "$3" && cd "$3" && pwd)
suffix=${4:+-$4}
name=SwarmOS-$version$suffix.iso
size=$(stat -c %s "$iso")
split --bytes="${PART_MB:-2000}M" --numeric-suffixes --suffix-length=2 "$iso" "$out/$name."
parts=("$out/$name".[0-9][0-9])
if [ ${#parts[@]} = 1 ]; then
  mv "${parts[0]}" "$out/$name"
  parts=("$out/$name")
fi
for part in "${parts[@]}"; do
  jq -n --arg name "$(basename "$part")" --argjson size "$(stat -c %s "$part")" --arg sha256 "$(sha256sum "$part" | cut -d' ' -f1)" \
    '{name: $name, size: $size, sha256: $sha256}'
done | jq -cs --arg app "swarmos$suffix" --arg version "$version" --argjson size "$size" --arg sha256 "$(sha256sum "$iso" | cut -d' ' -f1)" \
  '{app: $app, version: $version, size: $size, sha256: $sha256, parts: .}' > "$out/swarmos$suffix.list"
