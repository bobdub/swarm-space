#!/usr/bin/env bash
# Says "image=yes" when a run of swarmos.yml has to build the whole image, and "image=no" when a small update carries
# everything (os/apps/system). See os/image for who decides that.
#
#   bash os/needs-image.sh <pull_request, push or workflow_dispatch> [the commit a pull request goes into]
#
# A pull request builds one only to try it. bobdub alone says when one is made for people, so a push that is not sure builds none.
set -euo pipefail
cd "$(dirname "$0")/.."
say() { echo "$2" >&2; echo "image=$1"; exit 0; }
# What only an image can carry.
only_image=(os/build.sh os/packages.txt os/release.sh os/signing-key.sh os/files/etc/casper.conf os/files/etc/initramfs-tools
  os/files/usr/lib/swarmos/data.sh os/files/usr/share/swarmos/system-from os/test/boot.sh os/test/machine.sh)
case $1 in
  pull_request)
    changed=$(git diff --name-only "$2...HEAD" -- os/image "${only_image[@]}")
    [ -z "$changed" ] || say yes "The image is built to try these, and not published: $(xargs <<< "$changed")"
    say no "A small update carries everything in this pull request."
    ;;
  push)
    # Since the image that people have, and not since the last push: a run that waited may have been left out.
    last=$(gh api "repos/$GH_REPO/releases/tags/swarmos" --jq .body | sed -n 's/.*built from commit \([0-9a-f]\{40\}\)\..*/\1/p' | tail -n 1)
    git cat-file -e "$last^{commit}" 2> /dev/null ||
      say no "It is not known which image is published, so none is built. If bobdub asked for one, start this workflow by hand."
    # Before os/image was there, every change built one. The number it began with asks for nothing.
    number() { git show "$1:os/image" 2> /dev/null | grep -v '^#' | tr -dc 0-9 | grep . || echo 1; }
    [ "$(number HEAD)" -gt "$(number "$last")" ] && say yes "os/image asks for a new image."
    waiting=$(git diff --name-only "$last" HEAD -- "${only_image[@]}")
    [ -z "$waiting" ] || echo "::notice::These wait for the next image: $(xargs <<< "$waiting")" >&2
    say no "Nobody asked for a new image (os/image)."
    ;;
  workflow_dispatch) say yes "It was asked for by hand." ;;
  *) echo "What is $1?" >&2; exit 2 ;;
esac
