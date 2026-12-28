#!/usr/bin/env bash
# Builds SwarmOS.dmg: the SwarmOS desktop for a Mac that keeps macOS, with Apple's chips and with Intel's in one app.
# It has the picture and the look of the image (../files). Swarm Browser is not in it: it opens the installed one.
# Runs on a Mac with Xcode's command line tools.
#
#   bash os/mac/build.sh [folder for the result, default os/dist/mac]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=$(mkdir -p "${1:-$here/../dist/mac}" && cd "${1:-$here/../dist/mac}" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
app=$out/SwarmOS.app
version=0.$(sed -n 's/.*"release": *\([0-9]*\).*/\1/p' "$here/../../release.json")

rm -rf "$app" "$out/SwarmOS.dmg"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
# macOS 11 is the first for Apple's chips. One file holds both programs, so nobody has to know which chip they have.
for chip in arm64 x86_64; do
  xcrun swiftc -O -swift-version 5 -target "$chip-apple-macos11.0" -o "$work/SwarmOS-$chip" "$here"/Sources/*.swift
done
lipo -create -output "$app/Contents/MacOS/SwarmOS" "$work/SwarmOS-arm64" "$work/SwarmOS-x86_64"
sed "s/VERSION/$version/" "$here/Info.plist" > "$app/Contents/Info.plist"
cp "$here/../files/usr/share/swarmos/background.jpg" "$app/Contents/Resources/background.jpg"

# The picture of the app, in the sizes macOS asks for.
icons=$work/SwarmOS.iconset
mkdir "$icons"
for size in 16 32 128 256; do
  sips -z "$size" "$size" "$here/SwarmOS.png" --out "$icons/icon_${size}x${size}.png" > /dev/null
  sips -z "$((size * 2))" "$((size * 2))" "$here/SwarmOS.png" --out "$icons/icon_${size}x${size}@2x.png" > /dev/null
done
iconutil -c icns -o "$app/Contents/Resources/SwarmOS.icns" "$icons"

# Signed without a certificate (ad hoc), like Swarm Browser: macOS warns before the first start, and calls an app
# without even this damaged on Apple's chips.
codesign --force --sign - "$app"
codesign --verify --strict "$app"

mkdir "$work/disk"
cp -R "$app" "$work/disk/"
ln -s /Applications "$work/disk/Applications"
hdiutil create -volname SwarmOS -srcfolder "$work/disk" -ov -format UDZO "$out/SwarmOS.dmg" > /dev/null
echo "$out/SwarmOS.dmg: SwarmOS $version for $(lipo -archs "$app/Contents/MacOS/SwarmOS")"
