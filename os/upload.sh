#!/usr/bin/env bash
# Puts files on one of our releases in place of those with the same names, and tries again when GitHub fails.
# "gh release upload --clobber" takes the old file away first. On 31 December 2026 GitHub failed just then, and the signed
# list for ARM was missing for half an hour. SWARMOS_UPLOAD_PAUSE=<seconds> is for trying this out.
#
#   bash os/upload.sh <release> <file>...
set -uo pipefail
release=$1
shift
pause=${SWARMOS_UPLOAD_PAUSE:-15}
for file in "$@"; do
  for try in 1 2 3 4 5; do
    if gh release upload "$release" --clobber "$file"; then continue 2; fi
    echo "::warning::$file did not reach the release $release (try $try of 5)."
    [ "$try" = 5 ] || sleep $((pause * try))
  done
  echo "::error::$file is not on the release $release. Run this job again: an older file with that name may be gone."
  exit 1
done
