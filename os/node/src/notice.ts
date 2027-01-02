// Says something in the corner of SwarmOS's screen (dunst), while no window of the browser is open to say it.
import { execFile } from 'node:child_process'
import fs from 'node:fs'

/** SwarmOS's own window. An older SwarmOS has none, and there the browser shows the messages. */
const WINDOW = '/usr/lib/swarmos/swarm-window'

/** Only who wrote, and not what: the screen may be locked, or somebody else may be looking. A click opens the messages. */
export const sayWhoWrote = (name: string, id: string) => {
  const who = name.replace(/[\p{C}<>&]/gu, ' ').trim().slice(0, 40) || 'Somebody'
  const opens = fs.existsSync(WINDOW)
  // No desktop, no notice: the message is kept either way. With something to click it waits until the notice is gone.
  execFile('dunstify', ['-a', 'SWARM', '-i', 'swarm-browser', '-h', 'string:x-dunst-stack-tag:swarm-messages', ...(opens ? ['-A', 'default,Read it'] : []),
    '--', `${who} wrote to you`, opens ? 'Click here to read it.' : 'Open Swarm Browser to read it.'], { timeout: 60_000 }, (_, said) => {
    // As a program of its own, which stays when the engine ends.
    if (opens && said?.trim() === 'default') execFile('systemd-run', ['--user', '--quiet', '--collect', WINDOW, 'messages', id], () => {})
  })
}
