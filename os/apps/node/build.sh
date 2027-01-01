#!/usr/bin/env bash
# Builds SwarmOS's own engine for SWARM (os/node) as an application: Swarm-Node.deb for Intel and AMD, and Swarm-Node-arm64.deb
# for ARM, both the package swarm-node. In it are the engine, SWARM's page that fits it, and a Node of its own, because the image
# has none. SwarmOS decides when it runs (os/files/usr/lib/swarmos/node).
#
#   bash os/apps/node/build.sh [folder for the result, default os/dist] [processor: amd64 or arm64, default both]
#
# It needs the packages of the site (npm ci) and of os/node (npm ci there), and fetches Node and its WebRTC for both processors.
# A change to SWARM reaches the engines in use only with a higher number in the file "version" beside this: it is a large
# file, so not every change is worth one. SWARM_APP_VERSION=<version> is for the tests, and SWARM_NODE_PAGE=<folder> has the
# page that was built already (npx vite build --mode swarmos).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
out=$(mkdir -p "${1:-$repo/os/dist}" && cd "${1:-$repo/os/dist}" && pwd)
version=${SWARM_APP_VERSION:-$(cat "$here/version")}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "The version has three numbers, like 1.0.0." >&2; exit 1; }
# The newest Node with long support. Its sums are in https://nodejs.org/dist/v<number>/SHASUMS256.txt
node=22.24.0
declare -A sums=(
  [x64]=d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2
  [arm64]=2c80687029b236cb3db838be270e061391b6cee0bf32ac9aa303a3f15c405152
)
work=$(mktemp -d)
trap 'rm -rf "${work:?}"' EXIT
SOURCE_DATE_EPOCH=$(git -C "$repo" log -1 --format=%ct 2> /dev/null || date +%s)
export SOURCE_DATE_EPOCH

page=${SWARM_NODE_PAGE:-}
if [ -z "$page" ]; then
  page=$work/page
  (cd "$repo" && npx vite build --mode swarmos --outDir "$page" --logLevel warn)
fi
# The words with which src/swarmos.ts starts.
[ -e "$page/offline-files.json" ] && grep -rqF 'SwarmOS is starting SWARM' "$page/assets" || { echo "That is not the page of SwarmOS's engine." >&2; exit 1; }
node "$repo/os/node/build.mjs"

for processor in ${2:-amd64 arm64}; do
  case $processor in amd64) cpu=x64 end= ;; arm64) cpu=arm64 end=-arm64 ;; *) echo "Which processor is $processor?" >&2; exit 1 ;; esac
  root=$work/$processor
  app=$root/usr/lib/swarm-node
  mkdir -p "$app/app" "$root/usr/lib/systemd/user" "$root/DEBIAN"
  cp "$repo"/os/node/dist/* "$app/app/"
  cp -r "$page" "$app/web"
  # The engine is in one piece but for WebRTC, whose part for the processor is a package of its own.
  mkdir "$work/$processor-parts"
  cp "$repo/os/node/package.json" "$repo/os/node/package-lock.json" "$work/$processor-parts/"
  (cd "$work/$processor-parts" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --os=linux --cpu="$cpu" > /dev/null)
  # The storage is in the engine already, and npm brings WebRTC for Alpine's C library as well.
  (cd "$work/$processor-parts/node_modules" && rm -rf fake-indexeddb .package-lock.json .bin @node-datachannel/*-musl node-datachannel/src)
  cp -r "$work/$processor-parts/node_modules" "$app/app/"
  [ "$(find "$app/app/node_modules" -name '*.node' | wc -l)" = 1 ] || { echo "WebRTC is not there once for $processor." >&2; exit 1; }

  name=node-v$node-linux-$cpu
  curl -fsSL --retry 3 -o "$work/$name.tar.xz" "https://nodejs.org/dist/v$node/$name.tar.xz"
  echo "${sums[$cpu]}  $work/$name.tar.xz" | sha256sum --check --strict --quiet
  tar -C "$work" -xf "$work/$name.tar.xz" "$name/bin/node" "$name/LICENSE"
  install "$work/$name/bin/node" "$app/node"
  install -m 644 "$work/$name/LICENSE" "$app/LICENSE.node"
  install "$here/swarm-node" "$app/swarm-node"
  install -m 644 "$here/swarm-node.service" "$root/usr/lib/systemd/user/swarm-node.service"
  cat > "$root/DEBIAN/control" <<CONTROL
Package: swarm-node
Version: $version
Architecture: $processor
Maintainer: Swarm Space <noreply@swarm-space.invalid>
Depends: libc6 (>= 2.28), libstdc++6
Section: net
Priority: optional
Description: SWARM for SwarmOS
 SWARM's own engine as a program of SwarmOS. Swarm Browser is its window.
CONTROL
  install "$here/postinst" "$here/prerm" "$root/DEBIAN/"
  chmod -R go-w "$root"
  dpkg-deb -Zxz --root-owner-group --build "$root" "$out/Swarm-Node$end.deb" > /dev/null
  rm -rf "${work:?}/$processor" "${work:?}/$processor-parts"
  echo "$out/Swarm-Node$end.deb: $(du -m "$out/Swarm-Node$end.deb" | cut -f1) MB"
done
# For the bootable SwarmOS only: on top of another Linux the browser stays its own engine.
jq -cn --arg version "$version" '{package: "swarm-node", name: "SWARM for SwarmOS", version: $version, file: "Swarm-Node", for: "image"}' > "$out/Swarm-Node.app"
