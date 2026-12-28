# Windows that the Software Manager and the Update Manager share. They set `title` and `icon` first, and make the folder `work`.

window() { yad --title="$title" --window-icon="$icon" --center --borders=12 "$@"; }

# The lines are broken here: left to itself such a window gets far too tall for its words.
words() { fold -s -w 64 <<< "$1"; }

# tell <picture> <words>
tell() { window --fixed --image="$1" --button="Close:0" --text="$(words "$2")"; }

# ask <words> <button for yes>
ask() { window --fixed --image=dialog-question --button="Cancel:1" --button="$2:0" --text="$(words "$1")"; }

# busy <words> <command>...: runs something that takes a while, keeps what it says in $work/said and shows it, and lets it be
# stopped. Gives back what the command gave back, and leaves in `stopped` whether the person stopped it.
busy() {
  local words=$1 job
  shift
  stopped=
  "$@" > "$work/said" 2>&1 &
  job=$!
  # What is said reaches the window from the side. In one line with it, Stop would wait until the command says its next
  # word, which a quiet download does not do before it is finished. What the command started itself is stopped with it.
  window --progress --pulsate --auto-close --width=560 --text="$words" --enable-log="What it says" --log-height=160 --button="Stop:1" \
    < <(tail -f --pid=$job -n +1 "$work/said" | sed -u 's/^/#/')
  # The button and Escape. A window that could not open stops nothing.
  case $? in 1 | 252) stopped=1; pkill -P $job 2> /dev/null; kill $job 2> /dev/null ;; esac
  wait $job
}

# failed <words>: says what went wrong after busy, unless the person stopped it themselves and knows.
failed() { [ -n "$stopped" ] || tell dialog-error "$1"; }
