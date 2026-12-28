#!/usr/bin/env bash
# Installs the rpm on Fedora or a RHEL, updates it, starts it as an ordinary person and removes it again.
# Runs as root in a container to throw away (.github/workflows/desktop.yml).
#
#   bash try-rpm.sh <Swarm-Browser.rpm>
set -euo pipefail
dnf install -y "$1"
dnf install -y /usr/bin/xvfb-run
starts() { runuser -u someone -- xvfb-run -a swarm-browser --smoke-test; }
useradd -m someone
starts
# As an update does: the scripts of the old package run after those of the new one.
dnf reinstall -y "$1"
starts
dnf remove -y swarm-browser
[ ! -e /usr/bin/swarm-browser ] && [ ! -L /usr/bin/swarm-browser ] && [ ! -e '/opt/Swarm Browser' ] || { echo 'Something was left behind'; exit 1; }
