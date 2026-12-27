if [ -z "${DISPLAY:-}" ] && [ "$(tty)" = /dev/tty1 ]; then
  exec startx /usr/lib/swarmos/session -- -nolisten tcp vt1 > "$HOME/.session.log" 2>&1
fi
