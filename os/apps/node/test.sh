#!/usr/bin/env bash
# Tries the package as it lies on a SwarmOS: an account is made, copied and put back, and nothing of this computer's own Node is
# used. It installs the package, so run it where that does no harm.
#
#   sudo bash os/apps/node/test.sh <Swarm-Node.deb>
set -euo pipefail
dpkg -i "$1" > /dev/null
trap 'kill %1 2> /dev/null || :; rm -rf "${home:?}"' EXIT
home=$(mktemp -d)
mkdir -m 700 "$home/run"
export HOME=$home XDG_RUNTIME_DIR=$home/run XDG_CONFIG_HOME=$home/.config XDG_DATA_HOME='' PATH=/usr/bin:/bin
unset NODE_OPTIONS
node=/usr/lib/swarm-node/swarm-node
say() { echo "ok   $*"; }
(umask 077; printf 'ada_1\nzyx87654\n' > "$home/run/swarmos-node-account")
$node &
until $node ask status 2> /dev/null | grep -q '"name":"ada_1"'; do kill -0 %1; sleep 0.2; done
say "it runs, and made the account"
grep -qx /usr/lib/swarm-node "$home/.config/swarmos-engine" && say "the account lives in SwarmOS"
[ "$($node ask page)" = '{"dir":"/usr/lib/swarm-node/web"}' ] && say "its page is beside it"
me=$($node ask status | jq -r .account.id)
$node copy > /dev/null
mv "$home/.local/share/swarmos-node/copy.db" "$home/copy.db" && say "it is copied while it runs"
if $node back "$home/copy.db" 2> /dev/null; then echo "FAIL it was put back while it runs"; exit 1; fi
kill %1
wait %1 && say "it stops when it is told to"
$node back "$home/copy.db" && say "it is put back"
$node &
until $node ask status 2> /dev/null | grep -q "$me"; do kill -0 %1; sleep 0.2; done
say "and is the same person"
kill %1 && wait %1
touch "$home/run/swarm-node-move"
if $node 2> /dev/null; then echo "FAIL it took an account over where it has one"; exit 1; fi
say "no other account takes its place"
