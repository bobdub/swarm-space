#!/usr/bin/env bash
# Makes the list of our apps for the release "swarm-apps", where "sudo swarm-get upgrade" finds them: every *.app entry
# in a folder, and the SHA-256 of the packages beside them. The list is signed after this (scripts/app-sign.sh). Its
# readers are swarm-get and install-apps in os/files.
#
#   bash os/apps/release.sh <folder with the packages and their .app entries> <folder for the result>
#
# A package that is the same for every processor is published under both names, as the readers ask for it. Uses only what a runner has:
# it runs beside the signing key.
set -euo pipefail
built=$1
out=$(mkdir -p "$2" && cd "$2" && pwd)
files='{}'
for entry in "$built"/*.app; do
  file=$(jq -er .file "$entry")
  cp "$built/$file.deb" "$out/$file.deb"
  # One with parts for a processor comes as two.
  if [ -e "$built/$file-arm64.deb" ]; then cp "$built/$file-arm64.deb" "$out/"; else cp "$built/$file.deb" "$out/$file-arm64.deb"; fi
  for name in "$file.deb" "$file-arm64.deb"; do
    files=$(jq -c --arg name "$name" --arg hash "$(sha256sum "$out/$name" | cut -d' ' -f1)" '.[$name] = $hash' <<< "$files")
  done
done
jq -cs --argjson files "$files" '{app: "swarm-apps", apps: ., files: $files}' "$built"/*.app > "$out/swarm-apps.list"
