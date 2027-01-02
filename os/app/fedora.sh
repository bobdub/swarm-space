#!/usr/bin/env bash
# What needs Fedora, for swarmos.yml. Runs as root in a container of Fedora that is thrown away afterwards.
#
#   bash os/app/fedora.sh build <folder for the result>
#     Builds SwarmOS.rpm there, or SwarmOS-arm64.rpm on ARM (build.sh), and the bar in it (bar.sh).
#   bash os/app/fedora.sh test <SwarmOS.rpm> <folder for the pictures>
#     Tries it the way test.sh does on the computer itself, as an ordinary person, because Chromium's sandbox takes no root.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# Fedora hands out mirrors, and dnf stays with one for as long as it sends a thousand bytes a second. On 2 January 2027 a few of
# those took longer than the whole job has. So one that is slow for 15 seconds is left for the next.
slow_mirrors() {
  mkdir -p /etc/dnf/libdnf5.conf.d
  printf '[main]\nminrate=300k\ntimeout=15\n' > /etc/dnf/libdnf5.conf.d/90-slow-mirrors.conf
}
case ${1:-} in
  build)
    slow_mirrors
    dnf install -y --setopt=install_weak_deps=False rpm-build gcc gcc-c++ cmake make patch tar bzip2 findutils curl \
      imlib2-devel cairo-devel pango-devel glib2-devel librsvg2-devel startup-notification-devel \
      libX11-devel libXcomposite-devel libXdamage-devel libXinerama-devel libXrender-devel libXrandr-devel libXext-devel
    bash "$here/build.sh" "$2" rpm
    chmod -R a+rwX "$2"
    ;;
  test)
    slow_mirrors
    dnf install -y /usr/bin/{sudo,Xvfb,weston,xdotool,import,convert,identify,openbox,wmctrl,xauth,xset,pgrep,runuser} dejavu-sans-fonts
    useradd -m someone
    echo 'someone ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/someone
    run=/run/user/$(id -u someone)
    install -d -o someone -m 700 "$run"
    install -d -o someone "$3"
    status=0
    runuser -u someone -- env HOME=/home/someone XDG_RUNTIME_DIR="$run" SWARMOS_VERSION="${SWARMOS_VERSION:-}" \
      bash "$here/test.sh" "$2" "$3" || status=$?
    chmod -R a+rwX "$3"
    exit $status
    ;;
  *)
    echo "Usage: fedora.sh build <folder> | test <SwarmOS.rpm> <folder>"
    exit 1
    ;;
esac
