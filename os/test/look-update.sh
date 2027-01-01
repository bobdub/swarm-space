# Runs inside SwarmOS as its user, for update.sh. What it is to look at is in /run/swarmos-test-update.
exec bash <<'LOOK'
  nm-online -q -t 120
  exec 3> /dev/tcp/10.0.2.100/7
  say() { echo "swarmos-test: $*" >&3; }
  check() { local name=$1; shift; if "$@" > /dev/null 2>&1; then say "ok   $name"; else say "FAIL $name"; fi; }
  slow=1
  [ ! -e /etc/swarmos-test-slow ] || slow=6
  within() { local seconds=$(($1 * slow)); shift; for _ in $(seq "$seconds"); do "$@" > /dev/null 2>&1 && return; sleep 1; done; return 1; }
  picture() { say "picture $1"; sleep 8; }
  titles() { for id in $(xprop -root _NET_CLIENT_LIST | grep -o '0x[0-9a-f]*'); do xprop -id "$id" _NET_WM_NAME; done; }
  root() { echo zyx87654 | sudo -S -k "$@" 2> /dev/null; }
  has() { [ "$(dpkg-query -W -f '${Version}' swarm-system)" = "$1" ]; }
  what=$(cat /run/swarmos-test-update)
  say "$(. /etc/os-release; echo "$PRETTY_NAME"), $what"
  profile="$HOME/.config/Swarm Browser"
  database="$profile/IndexedDB/https_swarm.localhost_0.indexeddb.leveldb"
  page() { titles | grep -q 'Imagination.* - Swarm Browser'; }

  if [ "$what" = good ]; then
    # Offered when look-node.sh asks for it, and not over what the other tests look at.
    : > "$HOME/.config/swarmos-move-asked"
    # The set-up of the first start comes first, and is left for the next start to look at.
    within 120 pgrep -f '^yad --title=Welcome to SWARM'
    pkill -f '^yad --title=Welcome to SWARM'
    check 'a password can be chosen' sh -c 'printf "\nzyx87654\n" | pkexec /usr/lib/swarmos/start-password change de'
    check 'the browser opened SWARM' within 480 page
    check 'and keeps it where the copy looks for it' within 60 test -d "$database"
  fi
  # As the person has them, for afterwards: the next start asks the real place again.
  root cp -n /usr/share/swarmos/signing-key.pem /usr/share/swarmos/system-from /var/lib/swarmos/
  root cp /run/swarmos-test-key /usr/share/swarmos/signing-key.pem
  root cp /run/swarmos-test-from /usr/share/swarmos/system-from

  case $what in
    good)
      echo top > "$HOME/.config/swarmos-bar"
      say "update: $(root swarm-get update | tr '\n' '|')"
      said=$(root swarm-get upgrade -y | tr '\n' '|')
      say "upgrade: $said"
      check 'the swarm-get that was there takes the update' has 2098.01.01.0000
      kept=/var/lib/swarmos/snapshot/newest
      check 'a copy was kept before it, with the account, while the browser is open' sh -c '[ "$(sed -n 4p $0/when)" = account ]' "$kept"
      say "the copy: $(root du -sh "$kept" | cut -f1), of the image $(sed -n 2p "$kept/when")"
      check 'which nobody else reads' sh -c '! cat $0/account.tar.zst' "$kept"
      check 'the database in it is whole' sh -c 'echo zyx87654 | sudo -S -k zstd -dqc $0/account.tar.zst | tar -t | grep -q "leveldb/CURRENT"' "$kept"
      check 'the keys of the desktop are the new ones' grep -q /usr/lib/swarmos/screenshot /etc/xdg/openbox/rc.xml
      check 'Settings has the backup' grep -q usr/lib/swarmos/backup /usr/lib/swarmos/menu
      check 'the update is watched until it started' within 5 sh -c 'grep -q " 0$" /var/lib/swarmos/parts/trying'
      check 'the Update Manager may install without a password' pkexec /usr/lib/swarmos/install-updates
      /usr/lib/swarmos/updates &
      manager() { pgrep -f '^yad --title=Update Manager --window-icon=system-software-update --center --borders=12 --list'; }
      check 'the Update Manager opens' within 120 manager
      sleep 3
      picture update-manager
      pkill -f '^yad --title=Update Manager'
      echo bottom > "$HOME/.config/swarmos-bar"
      echo 5 > "$HOME/.config/swarmos-screen-off"
      check 'the settings of before can be put back' sh -c 'pkexec /usr/lib/swarmos/snapshot back settings && grep -qx top "$HOME/.config/swarmos-bar"'
      check 'and what nobody had chosen then is open again' sh -c '[ ! -e "$HOME/.config/swarmos-screen-off" ]'
      check 'the account is not, while the browser is open' sh -c 'pkexec /usr/lib/swarmos/snapshot back account; [ $? = 5 ]'
      other=$(lsblk -nrpo NAME,LABEL | sed -n 's/ SWARMTEST$//p' | head -n 1)
      gio mount -d "$other"
      stick="/media/$(id -un)/SWARMTEST"
      /usr/lib/swarmos/backup &
      window() { titles | grep -q '= "Backup"'; }
      check 'the backup opens' within 30 window
      sleep 3
      picture backup
      pkill -f '^yad --title=Backup'
      echo mine > "$HOME/Documents/mine.txt"
      printf backup-pass-1 > /tmp/right
      printf backup-pass-2 > /tmp/wrong
      pkill -x swarm-browser
      closed() { ! pgrep -x swarm-browser; }
      check 'the browser closes' within 30 closed
      if /usr/lib/swarmos/backup --make "$stick" /tmp/right > /tmp/made 2>&1; then say "ok   a full backup is made on a stick"; else say "FAIL a full backup is made on a stick: $(tr '\n' '|' < /tmp/made)"; fi
      say "it is $(du -sh "$stick/SwarmOS backup "* | cut -f1), of a home folder of $(du -sh "$HOME" | cut -f1)"
      check 'and opens only with its password' sh -c '/usr/lib/swarmos/backup --check "$0/SwarmOS backup "* /tmp/wrong; [ $? = 2 ]' "$stick"
      echo changed > "$HOME/Documents/mine.txt"
      echo later > "$profile/later"
      check 'it can be put back' sh -c '/usr/lib/swarmos/backup --put-back "$0/SwarmOS backup "* /tmp/right' "$stick"
      check 'with the files, and only the browser of then' sh -c 'grep -qx mine "$HOME/Documents/mine.txt" && [ ! -e "$0/later" ] && [ -d "$1" ]' "$profile" "$database"
      check 'and the account of before the update too' pkexec /usr/lib/swarmos/snapshot back account
      gio mount -u "$stick"
      rm -f "$HOME/Documents/mine.txt" "$HOME/.config/swarmos-bar" "$HOME/.config/swarmos-welcomed"
      swarm-browser > /dev/null 2>&1 &
      check 'the browser opens SWARM with the account that was put back' within 240 page
      ;;
    broken)
      check 'the last update was good' within 60 sh -c '[ ! -e /var/lib/swarmos/parts/trying ]'
      check 'the Update Manager installs the next one' pkexec /usr/lib/swarmos/install-updates
      check 'which is there' has 2099.01.01.0000
      # Longer than this start's own look at the desktop takes: it must not call good what it never started.
      sleep $((15 * slow))
      check 'and is on trial still' sh -c 'grep -q " 0$" /var/lib/swarmos/parts/trying'
      check 'and does not start' sh -c '! /usr/lib/swarmos/session'
      within 240 page
      ;;
    mended)
      check 'the desktop from before the broken update is back' sh -c 'grep -q openbox-session /usr/lib/swarmos/session && [ -s /var/lib/swarmos/parts/put-back ]'
      say "put back: $(cat /var/lib/swarmos/parts/put-back)"
      notice() { pgrep -af '^yad --title=Update Manager' | grep -q 'did not start'; }
      check 'SwarmOS says so' within 60 notice
      picture notice
      pkill -f '^yad --title=Update Manager'
      check 'the account is still there' test -d "$database"
      check 'and that update is not offered again' sh -c 'echo zyx87654 | sudo -S -k swarm-get update | grep "^SwarmOS desktop .*This is the newest"'
      within 240 page
      ;;
  esac
  root mv /var/lib/swarmos/signing-key.pem /var/lib/swarmos/system-from /usr/share/swarmos/
  sync
  say end
LOOK
