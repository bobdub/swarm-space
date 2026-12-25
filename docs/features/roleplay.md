# Roleplay

A tabletop game page at `/roleplay`: make a character, then play on a shared 3D hologram with voice, video and dice.

## Using it

- **Character:** a name, one of six styles, and exactly 10 points across Charisma, Strength, Stealth, Perception, Agility and Magic. A guest's character name becomes their guest name. A member's account name never changes.
- **Entering** joins the one shared room and its call. The microphone comes on unless the switch on the setup screen is off.
- **Dragon-Master (DM):** anyone may take the seat while it is empty. The DM starts and ends the game, posts the story, drags pieces (or taps a piece, then a spot), and can hand the seat to another player from that player's card.
- **Dice and items:** d4 to d20. Every roll goes to the room log. Earned items stay in this browser tab.
- **Invite link:** `/roleplay#peer-…` opens the game and calls whoever shared it.

## How it works

| Part | File |
| --- | --- |
| Room id, link | `src/lib/roleplay/roleplayPath.ts` |
| Shared game state and its rules | `src/lib/roleplay/roleplayTable.ts` |
| Character, dice, items, places | `character.ts`, `dice.ts`, `items.ts`, `globe.ts` beside it |
| Table joined to the room | `src/hooks/useRoleplayTable.ts` |
| Screens | `src/components/roleplay/` |

The call is the meeting call (`useMeetingCall`) in the room `roleplay-shared`. Game messages travel as `room-game` on the signaling bridge, which carries them and does not read them.

There is no server. Each player's character and log lines are believed only from that player. The DM, the phase and the moved pieces are one record; the higher term wins, and only the DM named in it, or the one being replaced, can change it. Everyone repeats their record every 10 seconds and hands it to newcomers.

The hologram draws only when something changes, plus a slow drift of its rings (off for people who ask for less motion). It has no textures, shadows or terrain.

## Limits

- There is one room for everybody, open to anyone who visits the page. There are no private tables, and no way to remove a player.
- The rules keep honest players in step. They do not stop someone who runs a modified app, who could fake a roll or take the DM's seat.
- When everyone has left, the game is gone.
- Every person sends video to every other, so large tables depend on upload speed.
