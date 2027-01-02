# Runs inside SwarmOS as its user, for update.sh, twice: the account moves from Swarm Browser into SwarmOS, and is there at the next start.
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
  page() { titles | grep -q 'Imagination.* - Swarm Browser'; }
  node=/usr/lib/swarm-node/swarm-node
  account=$(/usr/lib/swarmos/node name)
  me() { "$node" ask status | jq -e --arg name "$account" '.account.name == $name'; }
  attended() { "$node" ask status | jq -e .attended; }
  # The brackets keep the shell that asks, which has the same words in its command, out of the count.
  one() { [ "$(pgrep -fc -- 'swarm-node/app/[m]ain.mjs')" = 1 ] && ! pgrep -f -- 'swarm-browser [-]-node'; }
  offer() { titles | grep -q '= "SWARM account"'; }

  if [ ! -e "$HOME/moved" ]; then
    check 'the browser opened SWARM' within 480 page
    check 'the engine and a browser that can be its window are here' /usr/lib/swarmos/node movable
    say "the account is $account"
    check 'until the person says so the account lives in the browser' sh -c '! /usr/lib/swarmos/node lives && ! /usr/lib/swarmos/node runs'
    rm -f "$HOME/.config/swarmos-move-asked"
    /usr/lib/swarmos/move-account --once &
    check 'SwarmOS offers to move it' within 30 offer
    picture offer
    pkill -f '^yad --title=SWARM account'
    sleep 2
    check 'once' sh -c '/usr/lib/swarmos/move-account --once && ! pgrep -f "^yad --title=SWARM account"'
    # Nobody can press the buttons here, so every question is answered with yes.
    mkdir -p /tmp/yes
    printf '#!/bin/bash\ncase " $* " in *" --progress "*) cat > /dev/null ;; esac\n' > /tmp/yes/yad
    chmod +x /tmp/yes/yad
    PATH=/tmp/yes:$PATH /usr/lib/swarmos/move-account > /dev/null 2>&1 &
    check 'the account moves' within 300 /usr/lib/swarmos/node lives
    /usr/lib/swarmos/node lives || for each in swarm-node swarmos-node; do
      say "$each: $(journalctl --user -b -u "$each" -n 12 --no-pager -o short-monotonic 2>&1 | cut -c1-200 | tr '\n' '|')"
    done
    check 'and is the same one' within 120 me
    say "SWARM has: $("$node" ask status | jq -c .account)"
    check 'the browser shows it' within 240 page
    check 'as the window of the engine' within 120 attended
    check 'of which there is one' one
    check 'a copy was made before' test -s "$HOME/.local/share/swarmos-before-move.tar.zst"
    check 'and what the browser had is still there' sh -c 'ls -d "$HOME/.config/Swarm Browser/IndexedDB/"*.leveldb'
    picture moved
    check 'the browser closes' /usr/lib/swarmos/node close
    check 'and SwarmOS stays on SWARM' sh -c 'systemctl --user is-active swarm-node'
    say "SWARM takes $(($("$node" ask status | jq .memory) / 1000000)) MB without the browser"
    check 'the copy before an update has the account' root /usr/lib/swarmos/snapshot take
    check 'of SwarmOS' sh -c 'echo zyx87654 | sudo -S -k zstd -dqc /var/lib/swarmos/snapshot/newest/account.tar.zst | tar -t | grep -q swarmos-node/copy.db'
    check 'it is not put back while SWARM runs' sh -c 'pkexec /usr/lib/swarmos/snapshot back account; [ $? = 5 ]'
    /usr/lib/swarmos/node stop
    check 'and is once it does not' pkexec /usr/lib/swarmos/snapshot back account
    /usr/lib/swarmos/node start
    check 'with the same account' within 120 me
    : > "$HOME/moved"
    swarm-browser > /dev/null 2>&1 &
  else
    check 'SWARM starts with SwarmOS' within 120 me
    /usr/lib/swarmos/swarm-window messages &
    check "SWARM has a window of SwarmOS's own" within 60 sh -c 'xprop -root _NET_CLIENT_LIST | grep -o "0x[0-9a-f]*" | while read -r id; do xprop -id "$id" _NET_WM_NAME; done | grep -q "= \"SWARM\"$"'
    picture swarm
    pkill -f '[s]warm-window'
    sleep 5
    check 'nothing is offered any more' sh -c '! /usr/lib/swarmos/node movable'
  fi
  check 'the browser opens it' within 480 page
  check 'as its window' within 120 attended
  check 'and there is one engine' one
  if /usr/lib/swarmos/node lives; then
    # Beside the browser, which stays open. What lies in .cache is in no backup.
    stick=$HOME/.cache/stick
    mkdir -p "$stick"
    printf backup-pass-1 > /tmp/right
    engine() { systemctl --user show -p MainPID --value swarm-node; }
    was="$(engine) $(pgrep -ox swarm-browser)"
    if /usr/lib/swarmos/backup --make "$stick" /tmp/right > /tmp/made 2>&1; then say "ok   a full backup is made with the browser open"; else say "FAIL a full backup is made with the browser open: $(tr '\n' '|' < /tmp/made)"; fi
    check 'and both are still the ones from before' [ "$was" = "$(engine) $(pgrep -ox swarm-browser)" ]
    check 'on SWARM' attended
    rm -rf "$stick"
  fi
  sync
  say end
LOOK
