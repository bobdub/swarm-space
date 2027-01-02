# Runs inside SwarmOS as its user, once the desktop is there. Reports to boot.sh, which listens at 10.0.2.100.
exec bash <<'LOOK'
  nm-online -q -t 120
  exec 3> /dev/tcp/10.0.2.100/7
  say() { echo "swarmos-test: $*" >&3; }
  # Each with the seconds since the computer started, so that a slow step can be found.
  check() { local name=$1; shift; if "$@" > /dev/null 2>&1; then set -- ok '  '; else set -- FAIL ''; fi; say "$1$2 $name ($(cut -d. -f1 /proc/uptime) s)"; }
  titles() {
    for id in $(xprop -root _NET_CLIENT_LIST | grep -o '0x[0-9a-f]*'); do
      xprop -id "$id" _NET_WM_NAME WM_CLASS | cut -d= -f2- | tr '\n' ' '
    done
  }
  # Waits up to so many seconds for something to be so.
  # Where boot.sh says that this computer is a slow one, six times as long.
  slow=1
  [ ! -e /etc/swarmos-test-slow ] || slow=6
  within() { local seconds=$(($1 * slow)); shift; for _ in $(seq "$seconds"); do "$@" > /dev/null 2>&1 && return; sleep 1; done; return 1; }
  # boot.sh takes a picture of the screen when it reads this, which can take it a few seconds.
  picture() { say "picture $1"; sleep 8; }
  # Whether a window has these words in its name.
  shown() { for id in $(xprop -root _NET_CLIENT_LIST | grep -o '0x[0-9a-f]*'); do xprop -id "$id" _NET_WM_NAME; done | grep -q "$@"; }
  say "$(. /etc/os-release; echo "$PRETTY_NAME")"
  # Where this takes too long, boot.sh only sees that the end never comes. So something of its own, which outlives this shell,
  # tells after five minutes what keeps the computer busy, and again shortly before boot.sh gives up, then with all there is.
  cat > /tmp/busy <<'BUSY'
exec 3> /dev/tcp/10.0.2.100/7
{ echo "$(cut -d. -f1 /proc/uptime) s after the start, load $(cut -d' ' -f1-3 /proc/loadavg)"; free -m
  echo 'the most seconds of the processor:'; ps -ww -eo cputimes,etimes,rss,args --sort=-cputimes | head -n 14
  [ "$1" = some ] || { ps -ww -eo pid,ppid,stat,wchan:20,etimes,args --forest | grep -v ' \[.*\]$'; journalctl -b --no-pager -n 60 -o short-monotonic; }
} 2>&1 | cut -c1-240 | sed 's/^/swarmos-test: busy: /' >&3
BUSY
  systemd-run --user --quiet --unit=swarmos-test-busy --on-active=$((300 * slow)) bash /tmp/busy some
  systemd-run --user --quiet --unit=swarmos-test-late --on-active=$((slow > 1 ? 4800 : 1260)) bash /tmp/busy all
  # Nobody touches this computer while the test runs, and a screen that went dark and locked could not be looked at.
  dark_after() { xset q | grep -Eq "timeout: +$1 " && xset q | grep -Eq "Standby: $1 +Suspend: $1 +Off: $1$"; }
  check 'the screen does not go dark by itself' within 60 dark_after 0
  if grep -qw swarmos-install /proc/cmdline; then
    disk=$(lsblk -dnro NAME,SIZE | sed -n 's/ 9G$//p')
    installer() { titles | grep -q 'Install SwarmOS'; }
    for _ in $(seq 120); do installer && break; sleep 2; done
    check 'the installer lists the disk' installer
    check 'a wrong password erases nothing' sh -c 'echo wrong | pkexec /usr/lib/swarmos/install-disk account $0; [ $? = 2 ] && ! lsblk -nro TYPE /dev/$0 | grep part' "$disk"
    check 'it can be installed on a disk' sh -c 'echo zyx87654 | pkexec /usr/lib/swarmos/install-disk account $0' "$disk"
    : > "$HOME/installed-from-here"
    say end
    exit
  fi
  # The set-up comes at the first start, before the browser, and only then. Closing its window leaves it.
  welcome() { titles | grep -q 'Welcome to SWARM'; }
  # A stick that a program made by copying the image's files onto it. SwarmOS starts from it, keeps nothing, and says why.
  if [ -e /etc/swarmos-test-copied ]; then
    notice() { pgrep -af '^yad --title=Nothing is saved' | grep -q 'copying'; }
    check 'a stick of copied files says so' within 180 notice
    say "the image's files lie on: $(findmnt -no FSTYPE,SOURCE /cdrom | tr -s ' ')"
    check 'and has no place for the account' sh -c '[ ! -e /run/swarmos-part ] && [ "$(findmnt -no FSTYPE /cdrom)" = vfat ]'
    check 'the set-up comes all the same' within 180 welcome
    picture copied
    pkill -f '^yad --title=Nothing is saved'
    # What the Update Manager's button opens: the same reason, with a way to save the SWARM account.
    /usr/lib/swarmos/warn-unsaved --help-me &
    helps() { pgrep -af '^yad --title=Nothing is saved' | grep 'copying' | grep -q 'Save my SWARM account'; }
    check 'the Update Manager can say why, and what helps' within 30 helps
    picture copied-help
    pkill -f '^yad --title=Nothing is saved'
    pkill -f '^yad --title=Welcome to SWARM'
    page() { titles | grep -q 'Imagination.* - Swarm Browser'; }
    check 'and so does the browser' within 480 page
    say end
    exit
  fi
  if [ ! -e "$HOME/kept" ]; then
    check 'the first start says welcome' within 120 welcome
    check 'and the browser waits for it' sh -c '! pgrep -f "^/opt/Swarm Browser/swarm-browser"'
    picture welcome
    # One set-up, one account: the node makes it, while the set-up is still open and with no window of the browser.
    # The browser is the newest published one, and one from before 1 January 2027 can't do this.
    if /usr/lib/swarmos/node can; then
      check 'the set-up has an account made' sh -c 'echo zyx87654 | /usr/lib/swarmos/node account tester_1'
      check 'and nobody else can read what it said' sh -c '[ "$(stat -c %a "$XDG_RUNTIME_DIR/swarmos-node-account")" = 600 ]'
      made() { [ "$(/usr/lib/swarmos/node name)" = tester_1 ] && [ ! -e "$XDG_RUNTIME_DIR/swarmos-node-account" ]; }
      check 'the node makes it' within 240 made
      check 'as a service of SwarmOS' systemctl --user is-active swarmos-node
      check 'without a window' sh -c '! xprop -root _NET_CLIENT_LIST | grep -o "0x[0-9a-f]*" | xargs -I@ xprop -id @ _NET_WM_NAME | grep "Swarm Browser"'
    else
      say 'this Swarm Browser is from before the node'
    fi
    check 'the terms of SWARM are there to read' grep -q 'Terms of Service' /usr/share/swarmos/terms.txt
    pkill -f '^yad --title=Welcome to SWARM'
    skipped() { ! pgrep -f '^/bin/bash /usr/lib/swarmos/setup' && [ -e "$HOME/.config/swarmos-welcomed" ]; }
    check 'the set-up can be left' within 30 skipped
    # What its pages do, without the pages. The name is used from the next start on.
    check 'the computer can be named' pkexec /usr/lib/swarmos/computer-name Swarm-Test-7
    check 'but not anything' sh -c '! pkexec /usr/lib/swarmos/computer-name "a;b" && ! pkexec /usr/lib/swarmos/computer-name -x && grep -qx Swarm-Test-7 /var/lib/swarmos/name'
    check 'the administrator can be named' pkexec /usr/lib/swarmos/start-password name tester-1
    check 'but not anything' sh -c '! pkexec /usr/lib/swarmos/start-password name "a b" && ! pkexec /usr/lib/swarmos/start-password name "x ALL=(ALL) NOPASSWD: ALL" && ! pkexec /usr/lib/swarmos/start-password name Root && grep -qx tester-1 /var/lib/swarmos/admin-name'
    # The computer's own clock, against the time since the start: the two keep step unless something writes to it.
    own() { echo $(( $(cat /sys/class/rtc/rtc0/since_epoch) - $(cut -d. -f1 /proc/uptime) )); }
    alone() { local now; now=$(own); [ $(( now - $1 )) -ge -5 ] && [ $(( now - $1 )) -le 5 ]; }
    before=$(own) was=$(date +%s) up=$(cut -d. -f1 /proc/uptime)
    check 'the network can be told to leave the clock' timedatectl set-ntp false
    check 'the time can be set' sh -c 'pkexec /usr/lib/swarmos/clock time "$(date -d "+2 hours" "+%Y-%m-%d %H:%M")" && [ $(( $(date +%s) - $0 )) -ge 7000 ]' "$was"
    check 'but not to anything' sh -c '! pkexec /usr/lib/swarmos/clock time "2031-02-30 25:00" && ! pkexec /usr/lib/swarmos/clock time "now; id" && ! pkexec /usr/lib/swarmos/clock zone ../../etc/passwd && ! pkexec /usr/lib/swarmos/clock zone Nowhere/Town'
    pkexec /usr/lib/swarmos/clock time "$(date -d "@$(( was + $(cut -d. -f1 /proc/uptime) - up ))" '+%Y-%m-%d %H:%M')"
    check 'and set by the network again' timedatectl set-ntp true
    check 'timedatectl, which writes to the computer'"'"'s own clock, is refused' sh -c '! timedatectl --no-ask-password set-time "2031-02-03 04:05:06" && ! timedatectl --no-ask-password set-timezone Asia/Tokyo && ! timedatectl --no-ask-password set-local-rtc 0'
    if alone "$before"; then say "ok   the computer's own clock is left alone"; else say "FAIL the computer's own clock is left alone: it moved by $(( $(own) - before )) seconds"; fi
  else
    check 'the computer has the name it was given' test "$(hostname)" = Swarm-Test-7
  fi
  # The title in index.html, which is there only once the site has loaded.
  page() { titles | grep -q 'Imagination.* - Swarm Browser'; }
  for _ in $(seq $((240 * slow))); do page && break; sleep 2; done
  sleep 5
  say "windows: $(titles)"
  check 'the browser opened SWARM' page
  # There is one engine, whoever was first: the browser is a window on the node that runs already, or the node found the browser
  # open, told it that it is the node now (desktop/src/nodeMode.cjs) and ended well.
  if /usr/lib/swarmos/node can; then
    engines() { pgrep -af '^/opt/Swarm Browser/swarm-browser( |$)' | grep -v -- ' --type='; }
    # systemd forgets a service that ended well, so this is in the journal, which needs the password: there is one from the second start on.
    node_said() { echo zyx87654 | sudo -S -k journalctl -b -q -o cat USER_UNIT=swarmos-node.service 2> /dev/null; }
    handed_over() { local said; said=$(node_said); grep -q '^Started ' <<< "$said" && ! grep -Eq '^Failed |Main process exited|Failed with result' <<< "$said" && ! systemctl --user is-active swarmos-node; }
    one_node() { [ "$(engines | wc -l)" = 1 ] && { engines | grep -q -- ' --node' || handed_over; }; }
    check 'the node runs, and once' within 30 one_node
    say_node="$(engines | tr '\n' '|' | cut -c1-300)"; say "node: $say_node $(node_said | tail -n 6 | tr '\n' '|' | cut -c1-500)"
  fi
  check 'the browser runs in its sandbox' sh -c 'pgrep -f "^/opt/Swarm Browser/swarm-browser.*--type=renderer" && ! pgrep -f -- "[-]-no-sandbox"'
  check 'AppArmor knows the browser' sh -c 'grep -q "^swarm-browser" /proc/$(pgrep -o -f "^/opt/Swarm Browser/swarm-browser")/attr/current'
  check 'the bar is there' pgrep -x tint2
  [ ! -e "$HOME/kept" ] || { unwelcome() { ! welcome; }; check 'the welcome comes only once' unwelcome; }
  check 'the background is a picture' sh -c 'xprop -root _XROOTPMAP_ID | grep -q "pixmap id # 0x"'
  listed() { /usr/lib/swarmos/start-menu-list | grep -qi "^$1"; }
  for line in 'Tools,' 'Terminal,lxterminal,' 'Calculator,galculator,' 'Files,pcmanfm,' 'Manifold,/usr/lib/swarmos/uqrc-monitor,' 'Linked computers,/usr/lib/swarmos/uqrc-link,' 'Software Manager,' 'Update Manager,' 'Welcome to SWARM,' \
    'Restart,systemctl reboot,' 'Sleep,systemctl suspend,' 'Turn off,systemctl poweroff,' Blender Kdenlive Krita 'GNU Image' Inkscape Audacity; do
    check "the menu has: ${line%%,*}" listed "$line"
  done
  may() { [ "$(busctl call org.freedesktop.login1 /org/freedesktop/login1 org.freedesktop.login1.Manager "$1")" = 's "yes"' ]; }
  check 'the person may restart the computer' may CanReboot
  check 'the person may switch it off' may CanPowerOff
  say "sleep: $(busctl call org.freedesktop.login1 /org/freedesktop/login1 org.freedesktop.login1.Manager CanSuspend)"
  /usr/lib/swarmos/start-menu &
  check 'the menu opens' within 30 pgrep -x jgmenu
  # It draws its icons the first time it is opened, and keeps them for later.
  check 'the menu has its icons' within 120 sh -c 'ls "$HOME/.cache/jgmenu/icons" | grep -q .'
  picture menu
  pkill -x jgmenu
  # The bar goes where the settings put it, and the menu's button with it.
  # The bar keeps room free for itself at one edge of the screen: the third number is the room at the top, the fourth at the bottom.
  bar_room() { xprop -name tint2 _NET_WM_STRUT_PARTIAL | sed -n 's/.*= *//p' | tr -d ' ' | cut -d, -f"$1"; }
  bar_is() { local top bottom; top=$(bar_room 3) bottom=$(bar_room 4); case $1 in top) [ "${top:-0}" -gt 0 ] ;; bottom) [ "${bottom:-0}" -gt 0 ] ;; esac; }
  check 'the bar is at the bottom' within 30 bar_is bottom
  echo top > "$HOME/.config/swarmos-bar"
  pkill -x tint2
  check 'the bar can go to the top' within 60 bar_is top
  rm "$HOME/.config/swarmos-bar"
  pkill -x tint2
  check 'and back to the bottom' within 60 bar_is bottom
  # What a person adds runs in a box of its own, which needs no administrator but does need the system to allow it.
  # Ubuntu allows it to the program that adds them, by its name in AppArmor, and to nobody else.
  check 'added programs can have a box of their own' aa-exec -p flatpak -- bwrap --unshare-user --unshare-pid --ro-bind / / --proc /proc --dev /dev true
  check 'and nothing else may make such a box' sh -c '! bwrap --unshare-user --unshare-pid --ro-bind / / --proc /proc --dev /dev true'
  check 'the Software Manager has programs to suggest' sh -c 'flatpak --version && grep -q "^org\.[a-z]" /usr/share/swarmos/software'
  # While the test for fetching a newer SwarmOS runs, the key is the test's own, and not the one the browser's list is signed with.
  # The list comes from GitHub, which now and then does not answer at once, so this asks until it does.
  signed_list() { curl -fsSL -o /tmp/list.json https://github.com/bobdub/swarm-space/releases/download/swarm-browser/swarm-browser-desktop.json 2> /tmp/list.said && /usr/lib/swarmos/verify-browser --list /tmp/list.json /usr/share/swarmos/signing-key.pem | grep -q '^[0-9]'; }
  if [ ! -e /etc/swarmos-test-update ]; then
    if within 120 signed_list; then say 'ok   the Update Manager can read the list we signed'
    else say "FAIL the Update Manager can read the list we signed: $(tail -n 1 /tmp/list.said | cut -c1-200)"; fi
  fi
  check 'and trusts no list that we did not sign' sh -c 'printf "%s" "{\"list\":\"{\\\"app\\\":\\\"desktop\\\",\\\"version\\\":\\\"9.9.9\\\",\\\"files\\\":{}}\",\"signature\":\"AAAA\"}" > /tmp/unsigned.json && jq -e .list /tmp/unsigned.json && ! /usr/lib/swarmos/verify-browser --list /tmp/unsigned.json /usr/share/swarmos/signing-key.pem'
  check 'and trusts no SwarmOS that we did not sign' sh -c 'printf "%s" "{\"list\":\"{\\\"app\\\":\\\"swarmos\\\",\\\"version\\\":\\\"9999.01.01.0000\\\"}\",\"signature\":\"AAAA\"}" > /tmp/unsigned-system.json && jq -e .list /tmp/unsigned-system.json && ! /usr/lib/swarmos/verify-system /tmp/unsigned-system.json /usr/share/swarmos/signing-key.pem'
  [ -e /var/lib/swarmos/system ] && say 'the newer SwarmOS still lies there'
  if [ -e /etc/swarmos-test-update ]; then
    # boot.sh stands in for the place SwarmOS asks. The same steps as the Update Manager takes.
    check 'the Update Manager finds the newer SwarmOS' sh -c 'curl -fsS -o /tmp/swarmos.json "$(cat /usr/share/swarmos/system-from)/swarmos$([ "$(dpkg --print-architecture)" = amd64 ] || echo -arm64).json" && /usr/lib/swarmos/verify-system /tmp/swarmos.json /usr/share/swarmos/signing-key.pem | grep -q "^9999"'
    fetch() { pkexec /usr/lib/swarmos/install-system > /tmp/fetched.said 2>&1 || { say "install-system said: $(tail -n 3 /tmp/fetched.said | tr '\n' ' ' | cut -c1-300)"; return 1; }; }
    check 'and fetches it' fetch
    check 'it lies ready for the next start' grep -q '^9999' /var/lib/swarmos/system/ready
  else
    # Asked without need, it keeps nothing: what is published is not newer than this one, or there is none.
    check 'no SwarmOS is fetched that is not newer' sh -c 'pkexec /usr/lib/swarmos/install-system; [ $? != 0 ] && [ ! -e /var/lib/swarmos/system/ready ]'
  fi
  say "image $(cat /cdrom/.disk/casper-uuid-generic)"
  say "the part the computer starts has the id $(lsblk -nro NAME,PARTUUID "$(lsblk -dnpo PKNAME "$(cat /run/swarmos-part)")" | sed -n 's/^.*[^0-9]2 //p')"
  if [ ! -e "$HOME/kept" ]; then
    # Each of the programs to create with has to come up. Once is enough: they are the same files at every start.
    # opens <program> <words in the name of its window>: a window that only says it is loading does not count.
    opens() {
      "$1" > /dev/null 2>&1 &
      local program=$! found=1
      if within 300 shown "$2"; then found=0; else say "instead of '$2' there was: $(titles)"; fi
      [ $found -ne 0 ] || { [ "$1" != blender ] && [ "$1" != kdenlive ]; } || { sleep 30; picture "$1"; }
      kill $program
      return $found
    }
    check 'blender opens' opens blender ' - Blender'
    check 'kdenlive opens' opens kdenlive 'fps .* Kdenlive'
    check 'krita opens' opens krita 'Krita'
    check 'gimp opens' opens gimp 'GNU Image Manipulation'
    check 'inkscape opens' opens inkscape 'Inkscape'
    check 'audacity opens' opens audacity 'Audacity'
    check 'obs opens' opens obs 'OBS .*Profile'
    # bobdub took KolourPaint out: GIMP does what it did.
    check 'KolourPaint is not in the image' sh -c '! command -v kolourpaint'
  fi
  if [ -e /etc/swarmos-test-flathub ]; then
    # Only when the test is asked to: it fetches half a gigabyte from Flathub, which is not ours to rely on.
    # A small program on the smallest of Flathub's bases, and one that SwarmOS does not have already.
    game=org.luanti.luanti
    room() { df --output=avail -BM "$HOME" | tail -1 | tr -d ' '; }
    say "room for programs: $(room)"
    check 'Flathub answers' flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
    # What flatpak says when it cannot, because "it failed" helps nobody who has to find out why.
    add() { flatpak install --user --noninteractive flathub $game > /tmp/flatpak.said 2>&1 || { say "flatpak said: $(tail -n 3 /tmp/flatpak.said | tr '\n' ' ' | cut -c1-400)"; return 1; }; }
    check 'a program from there can be added' add
    say "it and what it needs take: $(du -sh "$HOME/.local/share/flatpak" | cut -f1), room left: $(room)"
    check 'it is in the menu' listed Luanti
    check 'it runs in its box' sh -c "flatpak run --command=sh $game -c 'test -e /.flatpak-info'"
    check 'Flathub says whether there is a newer version' flatpak remote-ls --user --updates --columns=application
    # The way the Software Manager takes it away: the program, then what only it needed.
    check 'it can be taken away' sh -c "flatpak uninstall --user --noninteractive $game && flatpak uninstall --user --noninteractive --unused"
    check 'and nothing it needed stays behind' sh -c '! flatpak list --user --columns=application | grep -q .'
    unlisted() { ! listed Luanti; }
    check 'and is gone from the menu' unlisted
    say "what it left: $(du -sh "$HOME/.local/share/flatpak" | cut -f1)"
  fi
  # Before the desktop there is only the bare screen, which must not stay black: the start writes there what it does.
  check 'the start said what it was doing' sh -c '[ -e /run/swarmos-starting ]'
  check 'notices can be shown' sh -c 'gdbus call --session -d org.freedesktop.Notifications -o /org/freedesktop/Notifications -m org.freedesktop.Notifications.GetServerInformation'
  check 'sound is running' sh -c 'pgrep -x pipewire && pgrep -x wireplumber'
  # Ubuntu's App Center is not in the image. snapd, which fetches it, has to be ready to.
  check 'snapd takes orders' within 300 /usr/lib/swarmos/app-center --ready
  say "set up: $(systemctl is-active snapd.seeded.service) by the service, $(snap debug seeding 2>&1 | head -n 1) by snapd"
  if [ -e "$HOME/kept" ]; then
    # With an account it is fetched once: at a later start with the same image it is there.
    [ ! -e /etc/swarmos-first-start ] || check 'the App Center stayed with the account' sh -c '[ -x /snap/bin/snap-store ] && snap list snap-store'
  else
    # Once, for real: it is fetched from the Snap Store the way its entry in the menu does it, and opens.
    check 'the App Center is not in the image' sh -c '[ ! -e /snap/bin/snap-store ]'
    /usr/lib/swarmos/app-center > /dev/null 2>&1 &
    check 'its entry in the menu asks before it fetches' within 60 shown 'Fetching the App Center'
    pkill -f '^yad --title=Fetching the App Center'
    left() { ! pgrep -f '^/bin/bash /usr/lib/swarmos/app-center'; }
    check 'and fetches nothing when the answer is no' sh -c '[ ! -e /snap/bin/snap-store ]' && check 'and leaves' within 30 left
    fetched() { /usr/lib/swarmos/app-center --fetch > /tmp/center.said 2>&1 && snap list snap-store; }
    # The store is asked until it answers.
    if within 20 fetched; then say 'ok   the App Center is fetched from the Snap Store'
    else say "FAIL the App Center is fetched from the Snap Store: $(tail -n 2 /tmp/center.said | tr '\n' ' ' | cut -c1-240)"; fi
    say "room left beside it: $(df --output=avail -BM /var/lib/snapd | tail -1 | tr -d ' ')"
    center() {
      /usr/lib/swarmos/app-center > /dev/null 2>&1 &
      local program=$! found=1
      if within 300 shown '= "App Center"'; then found=0; else say "instead of the App Center there was: $(titles)"; fi
      kill $program
      pkill -f snap-store
      return $found
    }
    check 'the App Center opens' center
  fi
  say "snaps: $(snap list 2> /dev/null | sed 1d | cut -d' ' -f1 | tr '\n' ' ')"
  check 'the menu has OBS and the App Center, once' sh -c '
    list=$(/usr/lib/swarmos/start-menu-list) && echo "$list" | grep -q "^OBS Studio[ ,]" &&
    [ "$(echo "$list" | grep -c "^App Center,")" = 1 ] && ! echo "$list" | grep -q /snap/bin/snap-store'
  held() { snap refresh --time 2> /dev/null | grep -q '^hold: forever'; }
  check 'snapd fetches nothing unasked' within 300 held || say "snapd says: $(snap refresh --time 2>&1 | tr '\n' ' ')"
  # bobdub chose this: the App Center may add snaps, which asks for an administrator everywhere else.
  check 'the App Center may add snaps without a password' pkcheck --action-id io.snapcraft.snapd.manage --process $$
  # Once, for real: the user adds a small snap from the store as the App Center would, runs it, and takes it away.
  # The store is asked until it answers.
  if [ -e /etc/swarmos-first-start ]; then
    added() { snap install hello-world > /tmp/snap.said 2>&1; }
    if within 180 added && /snap/bin/hello-world | grep -q 'Hello'; then say 'ok   the user adds a snap from the store, and it runs'
    else say "FAIL the user adds a snap from the store, and it runs: $(tail -n 2 /tmp/snap.said | tr '\n' ' ' | cut -c1-240)"; fi
    check 'and takes it away again' sh -c 'snap remove hello-world && ! snap list hello-world'
  fi
  check 'and nothing else of snapd is allowed' sh -c '! pkcheck --action-id io.snapcraft.snapd.manage-interfaces --process $0' $$
  # A newer SwarmOS brings its own system. The names of the snaps a person added stay, to be added again.
  if [ -e "$HOME/snap-added" ]; then
    remembered() { grep -qsx swarmos-test-snap /var/lib/swarmos/snaps /var/lib/swarmos/snaps.gone; }
    # Before it, the App Center and what it runs on are fetched again, which the older system had.
    check 'the snap that was added is remembered' within 1200 remembered
    [ ! -d /snap/swarmos-test-snap ] || say 'a snap of the older system still lies there'
    rm "$HOME/snap-added"
  fi
  [ ! -e /etc/swarmos-test-update ] || [ ! -d /snap/swarmos-test-snap ] || date > "$HOME/snap-added"
  # Signaling runs from the start, for this computer alone. Everybody is let in only after a yes, and off stays off.
  own() { echo "Authorization: Bearer $(sed -n 2p "$XDG_RUNTIME_DIR/swarmos-signaling")"; }
  introduces() { [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$@" http://127.0.0.1:7776/signaling/peerjs/id)" = "$code" ]; }
  if [ ! -e "$HOME/kept" ]; then
    check 'signaling starts with SwarmOS' within 60 test -s "$XDG_RUNTIME_DIR/swarmos-signaling"
    code=200; check 'and lets the browser in' introduces -H "$(own)"
    check 'and the browser finds it' grep -qx 7776 "$XDG_RUNTIME_DIR/swarmos-signaling"
    code=403; check 'but not a web page' introduces -H "$(own)" -H 'Origin: https://example.org'
    check 'nor whoever comes through a tunnel on this computer' introduces
    check 'nor the network' sh -c '! curl -s --max-time 5 "http://$(hostname -I | cut -d" " -f1):7776/signaling/peerjs/id"'
    check 'and there is nothing else in it' sh -c '[ "$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:7776/health)" = 404 ]'
    /usr/lib/swarmos/signaling choose public
    code=200; check 'after a yes everybody is let in' within 30 introduces -H 'Origin: https://example.org'
    /usr/lib/swarmos/signaling choose off
    silent() { ! curl -s --max-time 5 http://127.0.0.1:7776/ && [ ! -e "$XDG_RUNTIME_DIR/swarmos-signaling" ]; }
    check 'it can be turned off' within 30 silent
  else
    check 'signaling that was turned off stays off' sh -c '[ "$(/usr/lib/swarmos/signaling choice)" = off ] && ! curl -s --max-time 5 http://127.0.0.1:7776/'
  fi
  # A Personal Server is set up at the first start, and must be back by itself at every later one, with what it holds.
  server=/usr/lib/swarmos/personal-server
  piece=$(printf swarm | sha256sum | cut -d' ' -f1)
  ask_server() { curl -fsS --max-time 10 -H 'Authorization: Bearer test-pass-1' "$@"; }
  # What Files lists, from where it gets it.
  in_files() { gio mount -l | grep -q '^Mount.*: Test one -> file:///run/media/.*/Test%20one$'; }
  how_to() { pgrep -f '^yad --title=Personal Server.*To use it in SWARM.*To unmount it' && shown 'Personal Server'; }
  holds() { [ "$(ask_server "http://localhost:7777/chunks/$piece")" = swarm ]; }
  check 'the desktop is a package of its own, which an update can renew' sh -c 'dpkg-query -W -f "\${Version}" swarm-system | grep -Eq "^20[0-9.]+$"'
  # One file in it is for root's eyes only, and is looked at below, with the password.
  check 'and its files are as it brought them' sh -c '[ -z "$(dpkg --verify swarm-system | grep -v -e /usr/share/swarmos/signing-key.pem -e /usr/share/swarmos/system-from -e /usr/share/swarmos/etc/netplan/01-network-manager.yaml)" ]'
  check 'what /etc needs is in place' sh -c 'cd /usr/share/swarmos/etc && find . ! -type d ! -path "./netplan/*" ! -path "./polkit-1/*" | while read -r file; do cmp "$file" "/etc/$file" || exit 1; done'
  check 'no update of it is still on trial' within 60 sh -c '[ ! -e /var/lib/swarmos/parts/trying ]'
  check 'the settings can be kept, and put back' sh -c 'echo 7 > "$HOME/.config/swarmos-test" && pkexec /usr/lib/swarmos/snapshot take && echo 8 > "$HOME/.config/swarmos-test" && pkexec /usr/lib/swarmos/snapshot back settings && grep -qx 7 "$HOME/.config/swarmos-test"'
  check 'but nothing that somebody names' sh -c '! pkexec /usr/lib/swarmos/snapshot back /etc/passwd && ! pkexec /usr/lib/swarmos/install-updates /tmp/x.deb'
  check 'the Personal Server is an app of its own, which an upgrade can renew' sh -c 'dpkg-query -W -f "\${Version}" swarm-personal-server | grep -Eq "^[0-9]+\.[0-9]+\.[0-9]+$"'
  check 'the menu has the Personal Server' listed 'Personal Server,/usr/lib/swarmos/personal-server,'
  if [ ! -e "$HOME/kept" ]; then
    # Its real windows, one after the other. Only the form is filled in by this stand-in, since nobody types here.
    mkdir -p /tmp/typed
    printf '#!/bin/bash\ncase "$*" in *--field=Password:H*) printf "Test one\\ntest-pass-1\\n" ;; *) exec -a yad /usr/bin/yad "$@" ;; esac\n' > /tmp/typed/yad
    chmod +x /tmp/typed/yad
    PATH=/tmp/typed:$PATH "$server" &
    check 'a Personal Server can be set up, and shows how to use it' within 60 how_to
    check 'and takes a piece' ask_server -X PUT --data-binary swarm "http://localhost:7777/chunks/$piece"
    check 'but not one with another hash' sh -c '[ "$(curl -s -o /dev/null -w "%{http_code}" -X PUT --data-binary other -H "Authorization: Bearer test-pass-1" "http://localhost:7777/chunks/$0")" = 400 ]' "$piece"
    check 'and nothing without the password' sh -c '[ "$(curl -s -o /dev/null -w "%{http_code}" "http://localhost:7777/chunks/$0")" = 401 ]' "$piece"
    check 'its address can be copied' sh -c '"$0" copy address && [ "$(xclip -o -selection clipboard)" = http://localhost:7777 ]' "$server"
    check 'its drive is in Files' in_files
    check 'and holds the piece' sh -c '[ "$(cat "/run/media/$(id -un)/Test one/chunks/"*/"$0")" = swarm ]' "$piece"
    pkill -f '^yad --title=Personal Server'
    "$server" &
    check 'opened again it shows how to use it' within 30 how_to
    check 'and unmounts nothing' eval 'holds && in_files'
    sleep 3
    picture personal-server
    "$server" view &
    check 'the drive can be viewed' within 30 shown 'Test one'
    sleep 3
    picture personal-server-drive
    pkill -f '^yad --title=Personal Server'
    # What the eject button in Files does.
    check 'it can be unmounted' within 10 gio mount -u "/run/media/$(id -un)/Test one"
    gone() { ! ask_server http://localhost:7777/health && ! in_files && [ ! -e "/run/media/$(id -un)/Test one" ] && [ ! -e "$HOME/.config/swarmos-personal-server/mounted" ]; }
    check 'then nothing answers, and the drive is gone from Files' within 10 gone
    check 'and mounted again' "$server" mount 'Test one'
    # The installer copies the account as root, which may not look into a person's drive.
    check 'the drive is not in the home folder' sh -c '! grep -q "^personal-server $HOME/" /proc/mounts'
  fi
  check 'the Personal Server runs, and holds the piece' within 60 holds
  check 'and has its drive in Files' in_files
  # A stick that is plugged in beside SwarmOS's own (boot.sh gives one start such a stick). Files lists it through udisks,
  # and the person opens it without a password. SwarmOS's own drive and the computer's disks are not there to open.
  check 'Files asks udisks for the drives' sh -c 'gio mount -li > /tmp/drives && pgrep -f gvfs-udisks2-volume-monitor'
  check 'and is not offered the drive of SwarmOS itself' sh -c '! grep -Eq "SwarmOS|SWARMOS-EFI" /tmp/drives'
  other=$(lsblk -nrpo NAME,LABEL | sed -n 's/ SWARMTEST$//p' | head -n 1)
  if [ -n "$other" ]; then
    check 'a stick that is plugged in is listed' grep -q SWARMTEST /tmp/drives
    check 'and opens without a password' gio mount -d "$other"
    check 'what is on it can be read' sh -c 'grep -qx hello "/media/$(id -un)/SWARMTEST/hello.txt"'
    check 'and written' sh -c 'echo kept > "/media/$(id -un)/SWARMTEST/written.txt"'
    check 'it can be taken out' gio mount -u "/media/$(id -un)/SWARMTEST"
  fi
  # A double click in Files opens a file in a program made for it.
  opener() { [ "$(xdg-mime query default "$1")" = "$2" ] && [ -e "/usr/share/applications/$2" ]; }
  check 'a web link opens in Swarm Browser' opener x-scheme-handler/https swarmos-web.desktop
  check 'and so does a link of SWARM' opener x-scheme-handler/swarm swarmos-web.desktop
  check 'a PDF opens in the document viewer' opener application/pdf org.gnome.Evince.desktop
  check 'a zip opens in the archive manager' opener application/zip xarchiver.desktop
  check 'a song opens in the player' opener audio/mpeg mpv.desktop
  check 'a picture opens in the image viewer' opener image/jpeg gpicview.desktop
  # The Print Screen key (screenshot). Its picture is kept, and can be pasted.
  check 'the Print Screen key takes a screenshot' sh -c 'grep -A1 "key=\"Print\"" /etc/xdg/openbox/rc.xml | grep -q "/usr/lib/swarmos/screenshot<"'
  taken() { local file; file=$(/usr/lib/swarmos/screenshot "$@") && [ -s "$file" ] && case $file in "$HOME"/*/Screenshots/*.png) xclip -o -selection clipboard -t image/png | cmp - "$file" ;; *) false ;; esac; }
  check 'which is kept in Pictures and can be pasted' taken
  check 'and one of the window in front' taken --window
  check 'a time for the screen to go dark can be chosen' sh -c '/usr/lib/swarmos/screen-off 30 && xset q | grep -Eq "timeout: +1800 "'
  check 'but not anything' sh -c '! /usr/lib/swarmos/screen-off 5x'
  check 'and never again' sh -c '/usr/lib/swarmos/screen-off 0 && xset q | grep -Eq "timeout: +0 "'
  check 'the screen is watched, to lock it after sleep and when it goes dark' pgrep -x xss-lock
  check 'sudo and pkexec give the user nothing unasked' sh -c '! sudo -n true && ! pkexec --disable-internal-agent true'
  # The browser's Update button: a file we did not sign is refused, whatever it is.
  check 'a file nobody signed is not installed' sh -c 'mkdir -p /tmp/t && echo x > /tmp/t/Swarm-Browser.deb && echo "{\"list\":\"{}\",\"signature\":\"AAAA\"}" > /tmp/t/swarm-browser-desktop.json && ! PATH=/usr/lib/swarmos/bin:$PATH pkexec apt-get install -y /tmp/t/Swarm-Browser.deb && dpkg-query -W swarm-browser'
  [ -e "$HOME/kept" ] && timedatectl show | grep -q '^Timezone=Pacific/Auckland$' && say 'ok   kept from the last start'
  date > "$HOME/kept"
  zoned=$(( $(cat /sys/class/rtc/rtc0/since_epoch) - $(cut -d. -f1 /proc/uptime) ))
  /usr/lib/swarmos/place > /dev/null &
  check 'the place can be typed or picked from a list' within 60 shown '= "Time zone"'
  picture place
  pkill -f '^/usr/bin/python3 -I /usr/lib/swarmos/place'
  check 'the time zone can be chosen' sh -c 'pkexec /usr/lib/swarmos/clock zone Pacific/Auckland && [ "$(date +%z)" != +0000 ] && readlink /etc/localtime | grep -q "zoneinfo/Pacific/Auckland$"'
  zoned=$(( $(cat /sys/class/rtc/rtc0/since_epoch) - $(cut -d. -f1 /proc/uptime) - zoned ))
  if [ "$zoned" -ge -5 ] && [ "$zoned" -le 5 ]; then say "ok   and the computer's own clock stays as it was"; else say "FAIL and the computer's own clock stays as it was: it moved by $zoned seconds"; fi
  check 'the stick keeps data' test -s /run/swarmos-part
  say "the start said: $(tr '\n' ' ' < /run/swarmos-saved-place.log | cut -c1-300)"
  check 'and the start wrote down how it opened the place' grep -q '^Opening the files: done' /run/swarmos-saved-place.log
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
    check 'sudo gives nothing before there is a password' sh -c '! echo zyx87654 | sudo -S -k true && ! echo | sudo -S -k true'
    check 'and without one the screen is not locked' sh -c '/usr/lib/swarmos/lock; ! pgrep -x xsecurelock'
    check 'a password can be chosen' sh -c 'printf "\nzyx87654\n" | pkexec /usr/lib/swarmos/start-password change de'
  fi
  # A linked SWARM account opens the drive as well, and only with the start password can it be linked.
  opens() { echo zyx87654 | sudo -S -k sh -c 'printf %s "$0" | cryptsetup open --test-passphrase --key-file - "$(cat /run/swarmos-part)"' "$1"; }
  check 'a SWARM account is not linked with a wrong password' sh -c 'printf "wrong\nswarm-pass-1\n" | pkexec /usr/lib/swarmos/start-password link tester_1; [ $? = 2 ]'
  check 'a SWARM account can be linked' sh -c 'printf "zyx87654\nswarm-pass-1\n" | pkexec /usr/lib/swarmos/start-password link tester_1'
  check 'its password opens the stick' opens swarm-pass-1
  check 'and the start password still does' opens zyx87654
  check 'a changed SWARM password takes its place' sh -c 'printf "swarm-pass-1\nswarm-pass-2\n" | pkexec /usr/lib/swarmos/start-password relink tester_1'
  check 'and opens the stick' opens swarm-pass-2
  check 'but not without the one before' sh -c 'printf "wrong\nswarm-pass-3\n" | pkexec /usr/lib/swarmos/start-password relink tester_1; [ $? = 2 ]'
  check 'it is not unlinked without a password' sh -c 'echo wrong | pkexec /usr/lib/swarmos/start-password unlink; [ $? = 2 ]'
  check 'it can be unlinked' sh -c 'echo swarm-pass-2 | pkexec /usr/lib/swarmos/start-password unlink'
  closed() { ! opens swarm-pass-1 && ! opens swarm-pass-2; }
  check 'and opens nothing then' closed
  # The one password is the administrator's too. At a later start, and in a newer image, it has to be there again.
  check 'sudo takes the password' sh -c 'echo zyx87654 | sudo -S -k id -u | grep -qx 0'
  check 'and root finds the network settings of the desktop whole too' sh -c 'echo zyx87654 | sudo -S -k dpkg --verify swarm-system > /tmp/verified && ! grep netplan /tmp/verified && echo zyx87654 | sudo -S -k cmp /usr/share/swarmos/etc/netplan/01-network-manager.yaml /etc/netplan/01-network-manager.yaml'
  check 'and no other' sh -c '! echo zyx87655 | sudo -S -k true && ! echo | sudo -S -k true'
  check 'and asks under the user name' sh -c 'echo | sudo -S -k true 2>&1 | grep -q "password for tester-1"'
  # The terminal words. They take the administrator's password, and nothing that names a program or a file.
  check 'swarm-get status needs no password' sh -c 'swarm-get status | grep "^SwarmOS .* the whole system"'
  check 'swarm-get moo summons the dragon' sh -c 'swarm-get moo | grep -q "SWARM Dragon"'
  check 'swarm-get changes nothing without the password' sh -c '! swarm-get update < /dev/null && ! echo zyx87655 | sudo -S -k swarm-get update'
  check 'swarm-get installs nothing that somebody names' sh -c '! echo zyx87654 | sudo -S -k swarm-get install vim && ! echo zyx87654 | sudo -S -k swarm-get upgrade /tmp/unsigned.json'
  check 'swarm-get update asks our releases' sh -c 'echo zyx87654 | sudo -S -k swarm-get update | grep "^Swarm Browser "'
  check 'swarm-get auto-remove says what it freed' sh -c 'echo zyx87654 | sudo -S -k swarm-get auto-remove | grep -q "^Freed: "'
  if [ ! -e /var/lib/swarmos/system ]; then
    check 'and removes a fetched SwarmOS that is older than this one, after a yes' sh -c 'echo zyx87654 | sudo -S -k sh -c "mkdir /var/lib/swarmos/system && echo 2001.01.01.0000 1 > /var/lib/swarmos/system/ready" &&
      echo zyx87654 | sudo -S -k swarm-get auto-remove | grep -q "the fetched SwarmOS 2001.01.01.0000" && [ -e /var/lib/swarmos/system ] && echo zyx87654 | sudo -S -k swarm-get auto-remove -y && [ ! -e /var/lib/swarmos/system ]'
  fi
  check 'swarm auto-remove is the same word' sh -c 'echo zyx87654 | sudo -S -k swarm auto-remove | grep -q "^Freed: "'
  check 'swarm-get repair finds the browser whole' sh -c 'echo zyx87654 | sudo -S -k swarm-get repair | grep "^Swarm Browser .* Every file is as it was installed"'
  if [ -e /etc/swarmos-test-update ]; then
    check 'swarm-get update finds the newer SwarmOS' sh -c 'echo zyx87654 | sudo -S -k swarm-get update | grep "^SwarmOS .* 9999[0-9.]* is ready"'
    check 'swarm-get dist-upgrade does not fetch it unasked' sh -c 'echo zyx87654 | sudo -S -k swarm-get dist-upgrade | grep -q "Nobody is here to answer"'
    check 'and has it ready after a yes' sh -c 'echo zyx87654 | sudo -S -k swarm-get dist-upgrade -y | grep "is fetched and checked"'
    # An app arrives with no new image: the Personal Server that boot.sh published is newer than the one in the image.
    check 'swarm-get update finds the newer Personal Server' sh -c 'echo zyx87654 | sudo -S -k swarm-get update | grep "^Personal Server  *1[0-9.]*  *9999.0.0 is ready: sudo swarm-get upgrade"'
    check 'swarm-get upgrade does not install it unasked' sh -c 'echo zyx87654 | sudo -S -k swarm-get upgrade | grep -q "Nobody is here to answer" && dpkg-query -W -f "\${Version}" swarm-personal-server | grep -q "^1\."'
    check 'and installs it after a yes' sh -c 'echo zyx87654 | sudo -S -k swarm-get upgrade -y | grep "Personal Server 9999.0.0 is installed" && [ "$(dpkg-query -W -f "\${Version}" swarm-personal-server)" = 9999.0.0 ]'
    check 'the Personal Server still holds the piece after its upgrade' holds
    check 'and it is kept for a newer image' sh -c 'ls /var/lib/swarmos/apps/swarm-personal-server/Swarm-Personal-Server*.deb && test -e /var/lib/swarmos/apps/swarm-personal-server/swarm-apps.json'
    check 'swarm-get auto-remove leaves the newer SwarmOS that waits' sh -c 'echo zyx87654 | sudo -S -k swarm-get auto-remove -y > /dev/null; grep -q "^9999" /var/lib/swarmos/system/ready'
  fi
  check 'nobody else reads the kept password' sh -c '[ -e /var/lib/swarmos/admin-key ] && ! cat /var/lib/swarmos/admin-key'
  # The manifold (uqrcd): it runs, knows the computer's pressures and what opened on the desktop, and only advises.
  check 'the manifold runs' systemctl is-active swarmos-uqrc
  check 'and steps' within 30 sh -c 'uqrc state | jq -e ".ticks > 8"'
  say "manifold: $(uqrc state | jq -c '{q, context, field, rule, pressure, synapses: (.synapses | length), links: (.links | length)}')"
  check 'it knows the pressures of the computer' sh -c 'uqrc state | jq -e ".pressure | has(\"cpu\") and has(\"memory\") and has(\"drive\")"'
  check 'the windows of the desktop are its synapses' within 30 sh -c 'uqrc state | jq -e "[.synapses[].id] | any(startswith(\"app.open.\") or startswith(\"focus.\"))"'
  check 'what the system knows is held still' sh -c 'uqrc state | jq -e "[.synapses[] | select(.id == \"system.started\" and .pinned)] | length == 1"'
  check 'the user holds nothing still' sh -c '! uqrc pin drive.open && ! uqrc unpin system.started'
  check 'swarm-UQRC says what the computer is under, without sudo' sh -c 'swarm-UQRC | grep -q "^Stress: " && swarm-UQRC --json | jq -e ".manifold.rule and (.applications | length > 0)" && swarm-uqrc | grep -q "Q_Score"'
  check 'its gate answers' sh -c 'uqrc gate test.work | grep -Eqx "allow|throttle|defer"'
  check 'it has no network and no home folder' sh -c 'pid=$(systemctl show -p MainPID --value swarmos-uqrc) && [ "$pid" -gt 1 ] && [ "$(echo zyx87654 | sudo -S -k readlink /proc/$pid/ns/net)" != "$(readlink /proc/self/ns/net)" ] && [ "$(ps -o user= -p "$pid" | tr -d " ")" != root ]'
  /usr/lib/swarmos/uqrc-monitor &
  check 'its monitor opens' within 30 shown 'SwarmOS Manifold'
  sleep 3
  picture manifold
  pkill -f '^yad --title=SwarmOS Manifold'
  check 'everything goes on without it' sh -c 'echo zyx87654 | sudo -S -k systemctl stop swarmos-uqrc && [ "$(uqrc gate test.work)" = allow ] && uqrc fire test.work && uqrc wait test.work 600 && swarm-UQRC | grep -q "manifold is not running"'
  # Waits for its answer and not for a time: where the processor is only imitated (ARM here), Python takes its seconds.
  if started=$(echo zyx87654 | sudo -S -k systemctl start swarmos-uqrc 2>&1); then
    say 'ok   and it starts again'
  else # says why, because this start is slow where the processor is only imitated and can't be tried anywhere else
    say "FAIL and it starts again: $(echo "$started"; echo zyx87654 | sudo -S -k journalctl -b -u swarmos-uqrc -n 25 --no-pager -o cat 2>&1 | tr '\n' '|')"
  fi
  check 'and answers again' within 120 sh -c 'uqrc state | jq -e ".ticks >= 0"'
  # Torrents: off until the person says yes, slow while the computer is busy, and with no door on the network. The gate here is made up.
  menu_lines() { /usr/lib/swarmos/start-menu-list; }
  check 'the menu has torrents, once' eval '[ "$(menu_lines | grep -c "^Torrents,")" = 1 ] && ! menu_lines | grep -q "^Transmission,"'
  check 'a magnet link opens them' sh -c 'xdg-mime query default x-scheme-handler/magnet | grep -q transmission-gtk && [ "$(command -v transmission-gtk)" = /usr/lib/swarmos/bin/transmission-gtk ]'
  torrents=$(mktemp -d)
  echo allow > "$torrents/gate"
  printf 'def gate(name):\n    return open("%s/gate").read().strip()\ndef call(what):\n    pass\n' "$torrents" > "$torrents/uqrc"
  SWARM_TORRENTS_HOME=$torrents/home SWARM_TORRENTS_RUN=$torrents/run SWARM_TORRENTS_UQRC=$torrents/uqrc transmission-gtk &
  check 'torrents ask first' within 60 pgrep -f '^yad --title=Torrents'
  sleep 3
  picture torrents-ask
  check 'and nothing runs before the yes' sh -c '! pgrep -x transmission-gt'
  pkill -USR1 -f '^yad --title=Torrents'
  check 'after it the window opens' within 120 shown '= "Transmission"'
  turtle() { curl -s --unix-socket "$torrents/run/door" -H "$(curl -s --unix-socket "$torrents/run/door" http://localhost/transmission/rpc | grep -o 'X-Transmission-Session-Id: [A-Za-z0-9]*')" \
    -d '{"method":"session-get"}' http://localhost/transmission/rpc | jq -e ".arguments | $1"; }
  check 'with a queue and limits on what is given' within 60 turtle '.seedRatioLimited and .seedRatioLimit == 1 and ."speed-limit-up-enabled" and ."seed-queue-enabled" and ."download-queue-size" == 3'
  check 'and no door on the network' sh -c '! grep -qi ":2383 .* 0A " /proc/net/tcp /proc/net/tcp6'
  echo defer > "$torrents/gate"
  check 'a busy computer slows them' within 60 turtle '."alt-speed-enabled" and ."alt-speed-down" == 100'
  sleep 2
  picture torrents
  echo allow > "$torrents/gate"
  check 'and a calm one lets them go again' within 90 turtle '."alt-speed-enabled" | not'
  pkill -x transmission-gt
  # The link with other computers: off until one is paired. Then two made-up ones here pair by their code and find each other.
  check 'no link is on unasked' sh -c '! systemctl --user is-enabled swarmos-uqrc-link && ! systemctl --user is-active swarmos-uqrc-link && ! pgrep -f "swarm-link [r]un" && swarm-link | grep -q "No computer is linked"'
  /usr/lib/swarmos/uqrc-link &
  check 'the window for linked computers opens' within 60 shown 'Linked computers'
  sleep 3
  picture linked
  pkill -f '^yad --title=Linked computers'
  links=$(mktemp -d)
  # The first has the Personal Server of this SwarmOS, and the second one that is made up and empty. The second asks no manifold,
  # because a gate that lets it wait on a slow computer is no fault.
  mkdir -p "$links/server/settings" "$links/server/kept/Other/chunks"
  echo Other > "$links/server/settings/mounted"
  # The hands of the second: only a click answers a call or shows a screen, and the program has no other way in. So the test
  # starts its window through a program of its own, which presses the buttons when it gets a signal. Nothing of it is in the image.
  mkdir "$links/hands"
  cat > "$links/hands/press.py" <<'PRESS'
import signal
import sys

signal.signal(signal.SIGUSR1, signal.SIG_IGN)
import importlib.machinery
import importlib.util

sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader("uqrc_call", "/usr/lib/swarmos/uqrc-call")
call = importlib.util.module_from_spec(importlib.util.spec_from_loader("uqrc_call", loader))
loader.exec_module(call)
ring = call.Window.ring


def ring_with_hands(window, door):
    def press():
        wanted = "Share screen" if window.media else "Answer"
        for button in window.buttons.get_children():
            if button.get_label() == wanted and not (window.media and button.get_active()):
                button.clicked()
        return True

    ring(window, door)
    call.GLib.unix_signal_add(call.GLib.PRIORITY_HIGH, signal.SIGUSR1, press)


call.Window.ring = ring_with_hands
call.main(sys.argv[1:])
PRESS
  cat > "$links/hands/systemd-run" <<'HANDS'
#!/bin/sh
case " $* " in
  *' --ring '*) for last; do :; done; setsid python3 "${0%/*}/press.py" --ring "$last" > /dev/null 2>&1 & ;;
  *) exec /usr/bin/systemd-run "$@" ;;
esac
HANDS
  chmod +x "$links/hands/systemd-run"
  link() {
    local home=$links/$1 own=()
    [ "$1" = one ] || own=(SWARM_LINK_SERVER="$links/server" UQRC_DOOR=/nobody PATH="$links/hands:$PATH")
    shift
    env "${own[@]}" SWARM_LINK_HOME="$home/config" SWARM_LINK_RUN="$home/run" SWARM_LINK_ADDRESSES=127.0.0.1 swarm-link "$@"
  }
  link one pair > "$links/said" &
  check 'a code is shown to link a computer' within 120 grep -Eq 'The code is ([2-9A-Z]{4}-?){3}' "$links/said"
  check 'the other computer takes the code' link two join "$(sed -n 's/^The code is //p' "$links/said")"
  link one run & link two run &
  check 'both see each other' within 120 sh -c 'for one in one two; do SWARM_LINK_HOME=$0/$one/config SWARM_LINK_RUN=$0/$one/run swarm-link --json | jq -e ".computers[0].here" || exit 1; done' "$links"
  say "link: $(link two --json | jq -c '.computers[0] | del(.id)')"
  # The Personal Servers: nothing goes until both have it on.
  copied() { [ "$(cat "$links/server/kept/Other/chunks/"*/"$piece")" = swarm ]; }
  link two sync "$(link two --json | jq -r '.computers[0].id')" on
  told_off() { link two | grep -q 'not turned on there yet'; }
  check 'a Personal Server is not copied while one computer has that off' within 90 told_off
  check 'and nothing of it is there' eval '! copied'
  link one sync "$(link one --json | jq -r '.computers[0].id')" on
  check 'once both have it on, its pieces are copied' within 120 copied
  say "sync: $(link two | tr '\n' '|')"
  # A file from one to the other: the desktop asks, and only a yes keeps it. yad takes the signal as its yes or its no.
  echo 'from one to two' > "$links/%h & <b>.txt"
  id=$(link one --json | jq -r '.computers[0].id')
  link one send "$id" "$links/%h & <b>.txt" > "$links/sent" 2>&1 &
  sending=$!
  question() { pgrep -f '^yad --title=Linked computers.*wants to send you a file'; }
  check 'a file from a linked computer is asked about' within 60 question
  sleep 3
  picture offer
  check 'and is not there yet' sh -c '! ls "$(xdg-user-dir DOWNLOAD)" | grep -q "<b>"'
  pkill -USR1 -f '^yad --title=Linked computers.*wants to send you a file'
  check 'after a yes it is sent' wait $sending
  check 'and lies in Downloads, whole and no program' sh -c 'f="$(xdg-user-dir DOWNLOAD)/%h & <b>.txt"; cmp "$0" "$f" && [ ! -x "$f" ]' "$links/%h & <b>.txt"
  say "send: $(tr '\n' '|' < "$links/sent")"
  arrived() { pgrep -f '^yad --title=Linked computers.*It is in your'; }
  check 'and the desktop says so' within 60 arrived
  sleep 3
  picture arrived
  pkill -f '^yad --title=Linked computers'
  rm -f "$(xdg-user-dir DOWNLOAD)/%h & <b>.txt" # this look comes again at the next start, and home is kept
  link one send "$id" "$links/said" > "$links/sent" 2>&1 &
  sending=$!
  check 'the next one is asked about too' within 60 question
  pkill -USR2 -f '^yad --title=Linked computers.*wants to send you a file'
  refused() { ! wait $sending && grep -q 'did not take it' "$links/sent" && [ ! -e "$(xdg-user-dir DOWNLOAD)/said" ]; }
  check 'after a no it is not sent' refused
  # Messages: off until both have it on. The second writes, the desktop says so, and the first reads it in the chat window.
  other=$(link two --json | jq -r '.computers[0].id')
  link two chat "$other" on
  early() { link two say "$other" 'too early' 2>&1 | grep -q 'not turned on'; }
  check 'no message is taken while chat is off there' early
  link one chat "$id" on
  check 'once both have it on, a message arrives' link two say "$other" 'Kia ora & <b>welcome</b> 👋'
  kept_as_written() { link one chat "$id" | grep -qF 'Kia ora & <b>welcome</b> 👋' && ! link one chat "$id" | grep -q 'too early'; }
  check 'and is kept as it was written' kept_as_written
  wrote() { pgrep -f '^yad --title=Linked computers.*wrote to you'; }
  check 'the desktop says who wrote' within 60 wrote
  sleep 3
  picture wrote
  pkill -f '^yad --title=Linked computers'
  link one say "$id" 'Hello from the other side'
  SWARM_LINK_HOME=$links/one/config SWARM_LINK_RUN=$links/one/run /usr/lib/swarmos/uqrc-chat "$id" &
  chat=$!
  check 'the chat window opens' within 60 shown 'Chat with'
  sleep 3
  picture chat
  # The link looks at this lock before it says that somebody wrote (test_nobody_is_told_while_the_chat_is_open).
  check 'and holds the notices back' sh -c '! flock -n -s "$0" true' "$links/one/run/chat-$id"
  kill $chat
  # A call as it comes to a desktop, which the caller gives up again.
  SWARM_LINK_HOME=$links/two/config SWARM_LINK_RUN=$links/two/run /usr/lib/swarmos/uqrc-call "$other" > /dev/null 2>&1 &
  call=$!
  check 'a call opens a window that asks' within 60 pgrep -f '/usr/lib/swarmos/uqrc-call --ring'
  sleep 3
  picture ring
  pkill -USR1 -f '/usr/lib/swarmos/uqrc-call --ring'
  check 'which no signal answers' within 30 sh -c '! pgrep -f "[/]usr/lib/swarmos/uqrc-call --ring"'
  kill $call
  check 'and the caller has given up' within 30 flock -n -s "$links/two/run/call" true
  # The other way round, with hands: nothing goes before the answer, and then the first sees the screen of the second.
  SWARM_LINK_HOME=$links/one/config SWARM_LINK_RUN=$links/one/run /usr/lib/swarmos/uqrc-call "$id" > "$links/call" 2>&1 &
  call=$!
  check 'a call rings on the other computer' within 60 pgrep -f 'press.py --ring'
  sleep 3
  check 'and nothing goes before the answer' sh -c '! grep -q connected "$0"' "$links/call"
  on_line() { grep -q '^uqrc-call: connected' "$links/call" || { pkill -USR1 -f 'press.py --ring'; return 1; }; }
  check 'after the answer the two are connected' within 120 on_line
  check 'and what can wait knows of the call' sh -c '! flock -n -s "$0" true' "$links/one/run/call"
  sees_screen() { grep -q '^uqrc-call: shown: screen' "$links/call" || { pkill -USR1 -f 'press.py --ring'; return 1; }; }
  check 'a screen is seen on the other side' within 120 sees_screen
  check 'as a picture that came' within 60 grep -q '^uqrc-call: a picture came' "$links/call"
  check 'the echo of the loudspeaker is taken out' sh -c '! pactl list short sources | grep -qv -e monitor -e swarm_call || pactl list short modules | grep -q swarm_call_mic'
  sleep 3
  picture call
  say "call: $(grep '^uqrc-call: ' "$links/call" | tr '\n' '|')"
  kill $call
  check 'hung up, the call is over on both' within 60 flock -n -s "$links/two/run/call" true
  check 'and no sound device is left' within 30 sh -c '! pactl list short modules | grep -q swarm_call_mic'
  pkill -f 'press.py --ring'
  pkill -f 'swarm-link run'
  # With the password the screen can be locked. Nobody types here, so the lock is taken away again as only the test can.
  /usr/lib/swarmos/lock &
  check 'the screen can be locked' within 30 pgrep -x xsecurelock
  pkill -x xsecurelock
  unlocked() { ! pgrep -x xsecurelock; }
  check 'and the lock is gone again' within 10 unlocked
  check 'the menu has: Lock' listed 'Lock,/usr/lib/swarmos/lock --say,'
  # Last of all, because it closes everything that is open, the browser too.
  galculator &
  check 'a program is open' within 30 shown -i galculator
  check 'swarm-get autoclean names it, and closes nothing unasked' sh -c 'echo zyx87654 | sudo -S -k swarm-get autoclean > /tmp/clean.said; grep -qi "^  .*galculator" /tmp/clean.said && grep -q "Nothing was closed or cleared" /tmp/clean.said && pgrep -x galculator && pgrep -x swarm-browser'
  check 'and after a yes it closes all of it, the browser too' sh -c 'echo zyx87654 | sudo -S -k swarm-get autoclean -y > /tmp/clean.said; grep -q "^Freed: " /tmp/clean.said && ! pgrep -x galculator && ! pgrep -x swarm-browser'
  say "autoclean said: $(tr '\n' '|' < /tmp/clean.said | cut -c1-400)"
  sleep 15 # longer than RestartSec in swarmos-node.service
  check 'and nothing starts the browser again' sh -c '! pgrep -x swarm-browser && ! systemctl --user is-active swarmos-node'
  check 'but not the bar' pgrep -x tint2
  [ -e "$HOME/installed-from-here" ] && say 'this is the stick it was installed from'
  [ -e /etc/swarmos-first-start ] && say 'files of the first image are there'
  systemctl --user stop swarmos-test-busy.timer swarmos-test-late.timer
  sync
  say end
LOOK
