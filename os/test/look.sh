# Runs inside SwarmOS as its user, once the desktop is there. Reports to boot.sh, which listens at 10.0.2.100.
exec bash <<'LOOK'
  nm-online -q -t 120
  exec 3> /dev/tcp/10.0.2.100/7
  say() { echo "swarmos-test: $*" >&3; }
  check() { local name=$1; shift; if "$@" > /dev/null 2>&1; then say "ok   $name"; else say "FAIL $name"; fi; }
  titles() {
    for id in $(xprop -root _NET_CLIENT_LIST | grep -o '0x[0-9a-f]*'); do
      xprop -id "$id" _NET_WM_NAME WM_CLASS | cut -d= -f2- | tr '\n' ' '
    done
  }
  say "$(. /etc/os-release; echo "$PRETTY_NAME")"
  if grep -qw swarmos-install /proc/cmdline; then
    disk=$(lsblk -dnro NAME,SIZE | sed -n 's/ 9G$//p')
    sleep 15
    check 'the installer lists the disk' sh -c 'xprop -root _NET_CLIENT_LIST | grep -o "0x[0-9a-f]*" | xargs -n1 xprop WM_NAME -id | grep "Install SwarmOS"'
    check 'a wrong password erases nothing' sh -c 'echo wrong | pkexec /usr/lib/swarmos/install-disk account $0; [ $? = 2 ] && ! lsblk -nro TYPE /dev/$0 | grep part' "$disk"
    check 'it can be installed on a disk' sh -c 'echo zyx87654 | pkexec /usr/lib/swarmos/install-disk account $0' "$disk"
    : > "$HOME/installed-from-here"
    say end
    exit
  fi
  # The title in index.html, which is there only once the site has loaded.
  page() { titles | grep -q 'Imagination.* - Swarm Browser'; }
  for _ in $(seq 240); do page && break; sleep 2; done
  sleep 5
  say "windows: $(titles)"
  check 'the browser opened SWARM' page
  check 'the browser runs in its sandbox' sh -c 'pgrep -f "^/opt/Swarm Browser/swarm-browser.*--type=renderer" && ! pgrep -f -- "[-]-no-sandbox"'
  check 'AppArmor knows the browser' sh -c 'grep -q "^swarm-browser" /proc/$(pgrep -o -f "^/opt/Swarm Browser/swarm-browser")/attr/current'
  check 'the bar is there' pgrep -x tint2
  check 'notices can be shown' sh -c 'gdbus call --session -d org.freedesktop.Notifications -o /org/freedesktop/Notifications -m org.freedesktop.Notifications.GetServerInformation'
  check 'sound is running' sh -c 'pgrep -x pipewire && pgrep -x wireplumber'
  check 'the user has no way to be root' sh -c '! sudo -n true && ! pkexec --disable-internal-agent true'
  # The browser's Update button: a file we did not sign is refused, whatever it is.
  check 'a file nobody signed is not installed' sh -c 'mkdir -p /tmp/t && echo x > /tmp/t/Swarm-Browser.deb && echo "{\"list\":\"{}\",\"signature\":\"AAAA\"}" > /tmp/t/swarm-browser-desktop.json && ! PATH=/usr/lib/swarmos/bin:$PATH pkexec apt-get install -y /tmp/t/Swarm-Browser.deb && dpkg-query -W swarm-browser'
  [ -e "$HOME/kept" ] && timedatectl show | grep -q '^Timezone=Pacific/Auckland$' && say 'ok   kept from the last start'
  date > "$HOME/kept"
  check 'the time zone can be chosen' timedatectl set-timezone Pacific/Auckland
  check 'the stick keeps data' test -s /run/swarmos-part
  if [ -d /sys/firmware/efi ]; then
    check 'secure boot' sh -c 'od -An -tu1 /sys/firmware/efi/efivars/SecureBoot-8be4df61-93ca-11d2-aa0d-00e098032b8c | grep -q " 1$"'
  fi
  say "started in: $(systemd-analyze time | head -1)"
  say "failed parts: $(systemctl --failed --no-legend --plain | cut -d' ' -f1 | tr '\n' ' ')"
  # A German keyboard has z and y the other way round, so boot.sh types it wrong if the keyboard is not taken along.
  if [ -e /run/swarmos-password ]; then
    say 'ok   the password opened the stick'
    check 'a wrong password changes nothing' sh -c 'printf "wrong\n12345678\n" | pkexec /usr/lib/swarmos/start-password change de; [ $? = 2 ]'
  else
    check 'a password can be chosen' sh -c 'printf "\nzyx87654\n" | pkexec /usr/lib/swarmos/start-password change de'
  fi
  [ -e "$HOME/installed-from-here" ] && say 'this is the stick it was installed from'
  [ -e /etc/swarmos-first-start ] && say 'files of the first image are there'
  sync
  say end
LOOK
