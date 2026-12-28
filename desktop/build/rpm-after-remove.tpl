#!/bin/bash
# An rpm runs this after an update too, once the new version is in place, and says so with a number that is
# not 0. electron-builder's own script would then take the command away from the new version.
[ "$1" = 0 ] || exit 0
if type update-alternatives > /dev/null 2>&1; then
  update-alternatives --remove '${executable}' '/opt/${sanitizedProductName}/${executable}'
fi
rm -f '/usr/bin/${executable}'
# The package names its files only, so rpm leaves their folders behind.
[ ! -d '/opt/${sanitizedProductName}' ] || find '/opt/${sanitizedProductName}' -depth -type d -empty -delete
