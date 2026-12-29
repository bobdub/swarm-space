# Channels

The Brain, a project's universe, a meeting and a Roleplay game are channels. You are in one at a time, and there is one panel for whichever it is.

## Using it

- **Entering another channel** mutes you, turns off your camera and screen share, ends your part in the channel you were in, and opens the new one's page. "Join with mic" on a meeting or game's own join screen still turns the mic on, because you just asked for it.
- **Going back:** the channels you were in before are folded away behind the small number beside the current channel's name, in its panel and on its own page. Picking one switches to it by the same rules, and you always arrive muted.
- **Leaving:** Leave, or Disconnect, ends the channel and takes it off the list. If others are left, a small Channels button stays at the top right.
- **A game that closed:** when a Dragon Master's switch ends their running game, that game leaves the list, since there is nothing to go back to. It is under Saved games.
- **Clear this list** forgets the others. The list holds the last eight.
- **Dragon Master:** switching away from a running game asks first, because the game is saved and closes for everyone. Going to the Brain by another way saves it too.

## How it works

| Part | File |
| --- | --- |
| The list, and what entering does | `src/lib/channels/channelStore.ts` |
| Mute, camera and screen | `src/lib/channels/goQuiet.ts` |
| The dropdown | `src/components/channels/ChannelMenu.tsx` |
| Starting a picked channel | `src/components/channels/ChannelHost.tsx` |

## Limits

- The list is kept in memory: a reload, or Update Now, starts with none but the channel you come back to.
- You leave the former channels' calls. Nobody there hears you, and you don't hear them, until you go back.
- Live rooms are not channels. Taking part in one ends the running channel, which stays in the list.
