#!/usr/bin/env bash
# Signs a list for the installed apps with the key in KEY (the secret
# ANDROID_SIGNING_KEY) and puts both in one file. Uses only what the runner has:
# run it in a job that installs no packages.
#   KEY=... bash scripts/app-sign.sh <list> <out>
set -euo pipefail
if [ -z "${KEY:-}" ]; then
  echo "::error::Add the repository secret ANDROID_SIGNING_KEY, then run this workflow again."
  exit 1
fi
umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# Node decodes it, because a Mac's base64 knows other options.
KEY="$KEY" node -e 'process.stdout.write(Buffer.from(process.env.KEY, "base64"))' | openssl pkcs12 -nodes -nocerts -passin pass:swarm-browser -out "$work/key.pem"
openssl dgst -sha256 -sign "$work/key.pem" -out "$work/signature" "$1"
node "$(dirname "$0")/app-release.mjs" seal "$1" "$work/signature" "$work/sealed"
install -m 644 "$work/sealed" "$2"
