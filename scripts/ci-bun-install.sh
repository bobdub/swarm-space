#!/usr/bin/env bash
# Clean, repeatable install from bun.lock, as Lovable installs.
#
# Lovable's editor can write tarball URLs from its own sandbox cache
# (europe-west4-npm.pkg.dev/lovable-core-prod/sandbox-npm-cache) into bun.lock.
# That cache serves the same tarballs as the public npm registry (bun.lock keeps
# the sha512 of each one, and bun checks it), but it may not be reachable from
# CI or a developer machine. For this install only, such URLs are cleared so
# bun fetches the same tarballs from the default registry; the integrity hashes
# still have to match. The working tree's bun.lock is restored afterwards.
#
# --frozen-lockfile fails the install if bun.lock does not match package.json.
set -euo pipefail

CACHE='https://europe-west4-npm.pkg.dev/lovable-core-prod/sandbox-npm-cache/'
restore() { if [ -f bun.lock.ci-orig ]; then mv bun.lock.ci-orig bun.lock; fi; }
trap restore EXIT

if grep -q "$CACHE" bun.lock; then
  echo "::notice::bun.lock has $(grep -c "$CACHE" bun.lock) Lovable sandbox-cache URL(s); installing them from the default registry (integrity hashes unchanged)."
  cp bun.lock bun.lock.ci-orig
  sed -i "s#\"${CACHE}[^\"]*\"#\"\"#" bun.lock
fi

bun --version
bun install --frozen-lockfile
