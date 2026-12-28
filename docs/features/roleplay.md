# Roleplay

A tabletop game page at `/roleplay`: make a character, then play on a shared 3D hologram with voice, video and dice.

## Using it

- **Character:** a name, one of six styles, and exactly 10 points across Charisma, Strength, Stealth, Perception, Agility and Magic. The seventh style, **Dragon Master**, needs only a name: entering with it takes the DM's seat. While somebody in the room holds the seat, its card is off and says who. A guest's character name becomes their guest name. A member's account name never changes.
- **Entering** joins the one shared room and its call. The microphone comes on unless the switch on the setup screen is off. Leaving puts your microphone back as it was in the Brain: open if it was open, muted if you had muted it.
- **Other pages:** the game and its call go on wherever you go in the app, and in every tab of Swarm Browser. A small bar at the top right has the way back, your mic, camera and screen share, and Leave, and tells a DM how many players wait for them. Leave, the Brain, a meeting, a live room or a reload ends it.
- **Dragon-Master (DM):** anyone may take the seat while it is empty. The DM starts and ends the game, posts the story, drags pieces (or taps a piece, then a spot), and can hand the seat to another player from that player's card.
- **Streaming:** while a game is on, a DM with an account can press **Go live** in the top bar. The game becomes a public live post: viewers turn and watch the board, read the story and rolls, and see and hear the players, without a seat at the table (`live-streams.md`). Everyone playing sees **Live**. The streamer's Live button shows the viewer count, the chat with viewers and Stop. The stream also ends when the game ends or the streamer leaves; handing on the seat does not end it.
- **Die:** one d20. A player taps an arrow (up, down, left, right) and the die rolls; every roll goes to the room log. While a game is on and someone is DM: **11–20** steps one square that way, **10** waits for the DM to choose **Move** or **Stay**, **1–9** stays. Left and right go round the globe; the up arrow rests on the top row, and the down arrow on the bottom one.
- **Squares:** while a game is on, a piece that arrives on another square, by its own roll or by the DM's hand, rolls for what is there. The first roll picks one of six, each as likely: Danger, Gold, DragonShards, Blueberry Tobacco, Skeleton Key or an empty square. The second gives the amount: danger 1–100, Gold 1–50, DragonShards 1–25, Blueberry Tobacco 1–10, Skeleton Key 1–5. A drag rolls only where it ends.
- **Vault:** a DM with an account can add rewards from their wallet, on the character screen or in the game's Vault tab: SWARM, Credits, MintMe, deposited ETH, imported tokens and creator tokens, up to six kinds. Everyone sees what is left and how often it turns up. A win is paid at once. Ending the game, or handing the seat on, brings the rest back, and the log sums up who won what.
- **Danger:** the square turns red with its level until the piece moves on, and the DM is asked to tell the scene (or skip it). A waiting 10 comes first: until it is answered, the danger prompt stays back and no scene can be posted.
- **Items:** finds go into the player's items by themselves. Players may add their own and count any of them up or down. Each game has its own list, kept in this browser and on the member's other devices; a new game starts with an empty one.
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
| The vault | `vaultPool.ts`, `adventureVault.ts`, `src/hooks/useAdventureVault.ts` |
| Who sits as DM, seen from the character screen | `src/hooks/useDmSeat.ts` |
| Table joined to the room | `src/hooks/useRoleplayTable.ts` |
| The running game, on every page | `src/lib/meeting/meetingCall.ts`, `src/components/meeting/MeetingCallHost.tsx` |
| Streaming it | `src/lib/streaming/gameStream.ts`, `src/hooks/useGameStream.ts`, `GameStreamControl.tsx`; for viewers `useWatchedTable.ts`, `src/components/streaming/GameStage.tsx` |
| Screens | `src/components/roleplay/` |

The call is the meeting call (`useMeetingCall`) in the room `roleplay-shared`. Game messages travel as `room-game` on the signaling bridge, which carries them and does not read them.

There is no server. Each player's character and log lines are believed only from that player. The DM, the phase, the moved pieces, the dangers and what each player has found are one record; the higher term wins, and only the DM named in it, or the one being replaced, can change it. Everyone repeats their record every 10 seconds and hands it to newcomers.

A player's die is rolled on their own device; the DM's device carries out the step when the roll arrives, so a roll made while the DM is out of reach moves nothing. A square is rolled on the DM's device. Each player's browser compares its share in the record with what it has already put in the bag, so a find counts once, and one missed while away arrives later.

The story is a list of its own, so dice rolls cannot push it out of the log. Players say how many of its lines and which saved games they hold, and the missing ones are sent, in parts under the mesh's 48 KB relay limit. The newest save of a game wins; an ended game leaves a note in its place so older copies do not return.

The hologram draws only when something changes, plus a slow drift of its rings (off for people who ask for less motion). It has no textures, shadows or terrain.

On a screen 700 px tall or less (the `short:` variant in `tailwind.config.ts`) the die and its arrows sit in one row, so the log and the items keep room to scroll.

## The vault

| | Tokens | Credits |
| --- | --- | --- |
| Stored | Locked in a hold (`docs/features/token-holds.md`), whose key only the DM can open | Noted down on the DM's devices; they stay in the wallet |
| Won | A signed transfer from the hold to the winner | An ordinary Credits transfer from the DM |
| Ended | A signed transfer of the rest back to the DM | The note is dropped |

Files: `vaultPool.ts` (odds and amounts), `adventureVault.ts` (storing, paying, taking back), `vaultNotes.ts` (what the DM's devices share: Credits set aside, wins owed and paid), `VaultPanel.tsx`.

- **Odds:** each ordinary find has weight 100. A reward has the percentage of it that is left, at least 25 until the last of it is won. An empty one is out of the roll.
- **Amount:** a second roll of 1 to 100 pays 1% of what was stored (up to 60), 3% (to 85), 10% (to 97) or 25%, never more than is left.
- **Paying:** a win is written down on the DM's device before it is sent. A locked wallet or a reload delays it; it is tried again every 15 seconds while the Roleplay page or a game is open, and never sent twice. Credits also keep to the usual five transfers a minute.
- **Several devices:** the DM's devices keep the same notes. Any of them can pay a win, always under the same id, so it is paid once; one that wasn't there for the win waits a minute first. Taking everything back on one leaves what is owed. A device that hasn't heard of a win yet can't know to leave it, so let the two connect before you take the rest back on the other one.
- **Who can win:** players with an account, connected directly to the DM, whose account that link has proved. Guests, the DM and anyone else get ordinary finds. After a win a player's next squares are ordinary for 10 seconds.
- **Who can pay:** only the DM's own devices, by their own ledger. The `vault` in the game record is for show.
- A DM who leaves without ending the game keeps the vault. It waits on the character screen, under Dragon Master or any other style.

## Limits

- MintMe, ETH and imported tokens move on the app's own ledger, like tips. The coins themselves stay in the depositor's address on their own network.
- A changed app could fake its die and so reach more squares, and with them more of the vault. The 10 seconds slow that down.
- An app from before the Dragon Master style does not see a player who uses it.

- There is one room for everybody, open to anyone who visits the page. There are no private tables, and no way to remove a player.
- The rules keep honest players in step. They do not stop someone who runs a modified app, who could fake a roll or take the DM's seat.
- When everyone has left, a game that was not saved is gone.
- Saved finds belong to a browser's peer id: someone who returns on another device starts without them. Items a player spent or typed in are not part of the save; they stay with that player, on their own devices.
- The room is public, so saves reach everyone at the table, strangers too.
- A stream's viewers are linked to every player, not to the streamer alone, so many viewers cost each player upload too. Viewers with an app from before game streams see the post, but no board.
- Every person sends video to every other, so large tables depend on upload speed.
