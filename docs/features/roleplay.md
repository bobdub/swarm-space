# Roleplay

A tabletop game page at `/roleplay`: make a character, then play on a shared 3D hologram with voice, video and dice.

## Using it

- **Character:** a name, one of six styles, and exactly 10 points across Charisma, Strength, Stealth, Perception, Agility and Magic. A guest's character name becomes their guest name. A member's account name never changes.
- **Entering** joins the one shared room and its call. The microphone comes on unless the switch on the setup screen is off.
- **Dragon-Master (DM):** anyone may take the seat while it is empty. The DM starts and ends the game, posts the story, drags pieces (or taps a piece, then a spot), and can hand the seat to another player from that player's card.
- **Die:** one d20. A player taps an arrow (up, down, left, right) and the die rolls; every roll goes to the room log. While a game is on and someone is DM: **11–20** steps one square that way, **10** waits for the DM to choose **Move** or **Stay**, **1–9** stays. Left and right go round the globe; the up arrow rests on the top row, and the down arrow on the bottom one.
- **Squares:** while a game is on, a piece that arrives on another square, by its own roll or by the DM's hand, rolls for what is there. The first roll picks one of six, each as likely: Danger, Gold, DragonShards, Blueberry Tobacco, Skeleton Key or an empty square. The second gives the amount: danger 1–100, Gold 1–50, DragonShards 1–25, Blueberry Tobacco 1–10, Skeleton Key 1–5. A drag rolls only where it ends.
- **Danger:** the square turns red with its level until the piece moves on, and the DM is asked to tell the scene (or skip it). A waiting 10 comes first: until it is answered, the danger prompt stays back and no scene can be posted.
- **Items:** finds go into the player's items by themselves. Players may add their own and count any of them up or down. Each game has its own list, kept in this browser; a new game starts with an empty one.
- **Save game:** the DM saves, and every player's browser gets a copy, latecomers too. Whoever is DM next time can pick it under **Saved games** while no game is on, and carries on with the story, the finds and the places. A browser keeps the ten newest.
- **End game:** after a confirmation, the story, its danger scenes and what everyone earned become a public post on the DM's channel. A guest cannot post, and may copy the story instead. An ended game cannot be continued.
- **Invite link:** `/roleplay#peer-…` opens the game and calls whoever shared it.

## How it works

| Part | File |
| --- | --- |
| Room id, link | `src/lib/roleplay/roleplayPath.ts` |
| Shared game state and its rules | `src/lib/roleplay/roleplayTable.ts` |
| Character, dice, places | `character.ts`, `dice.ts`, `globe.ts` beside it |
| Squares and their finds | `squares.ts` |
| Log lines, the story, saved games and the post's text | `log.ts`, `savedGame.ts`, `gamePost.ts` |
| A player's items per game | `items.ts`, `bag.ts`, `src/hooks/useBag.ts` |
| Table joined to the room | `src/hooks/useRoleplayTable.ts` |
| Screens | `src/components/roleplay/` |

The call is the meeting call (`useMeetingCall`) in the room `roleplay-shared`. Game messages travel as `room-game` on the signaling bridge, which carries them and does not read them.

There is no server. Each player's character and log lines are believed only from that player. The DM, the phase, the moved pieces, the dangers and what each player has found are one record; the higher term wins, and only the DM named in it, or the one being replaced, can change it. Everyone repeats their record every 10 seconds and hands it to newcomers.

A player's die is rolled on their own device; the DM's device carries out the step when the roll arrives, so a roll made while the DM is out of reach moves nothing. A square is rolled on the DM's device. Each player's browser compares its share in the record with what it has already put in the bag, so a find counts once, and one missed while away arrives later.

The story is a list of its own, so dice rolls cannot push it out of the log. Players say how many of its lines and which saved games they hold, and the missing ones are sent, in parts under the mesh's 48 KB relay limit. The newest save of a game wins; an ended game leaves a note in its place so older copies do not return.

The hologram draws only when something changes, plus a slow drift of its rings (off for people who ask for less motion). It has no textures, shadows or terrain.

On a screen 700 px tall or less (the `short:` variant in `tailwind.config.ts`) the die and its arrows sit in one row, so the log and the items keep room to scroll.

## Limits

- There is one room for everybody, open to anyone who visits the page. There are no private tables, and no way to remove a player.
- The rules keep honest players in step. They do not stop someone who runs a modified app, who could fake a roll or take the DM's seat.
- When everyone has left, a game that was not saved is gone.
- Saved finds belong to a browser's peer id: someone who returns on another device starts without them. Items a player spent or typed in are not part of the save; they stay in that player's browser.
- The room is public, so saves reach everyone at the table, strangers too.
- Every person sends video to every other, so large tables depend on upload speed.
