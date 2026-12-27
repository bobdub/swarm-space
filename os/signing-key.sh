#!/usr/bin/env bash
# Prints the public key our releases are signed for. There is one place for it: the app, which uses it too.
sed -n '/BEGIN PUBLIC KEY/,/END PUBLIC KEY/p' "$(dirname "$0")/../desktop/src/updates.cjs" |
  sed -e 's/.*\(-----BEGIN\)/\1/' -e 's/\(KEY-----\)`.*/\1/'
