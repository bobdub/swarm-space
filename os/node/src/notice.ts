// Says something in the corner of SwarmOS's screen (dunst), while no window of the browser is open to say it.
import { execFile } from 'node:child_process'

/** Only who wrote, and not what: the screen may be locked, or somebody else may be looking. */
export const sayWhoWrote = (name: string) => {
  const who = name.replace(/[\p{C}<>&]/gu, ' ').trim().slice(0, 40) || 'Somebody'
  // No desktop, no notice: the message is kept either way.
  execFile('dunstify', ['-a', 'SWARM', '-i', 'swarm-browser', '-h', 'string:x-dunst-stack-tag:swarm-messages', '--', `${who} wrote to you`, 'Open Swarm Browser to read it.'], { timeout: 5_000 }, () => {})
}
