# The Raven (community test)

The Raven is a ship about 40 m long, at home on her legs beside the village jetty in the public Brain.
She is part of the world: you see her from the beach, walk up her ramp with the same controls you walk
the village with, and look out of her windows at the village, the sea and the sky as they are at that
moment. There is no Board button, no second camera and no separate scene.

From the ramp, one doorway after another: engine room, bunks (six), galley, bridge. The port half of the
engine room is the shower, and the galley's port side is a small gym. The crew stand about
in them. Walk up to someone and hold E (or press and hold the prompt) until the ring
fills to talk, the same way you raise a building. On the bridge, the **ship log** stand opens the
voyage: everyday goals that earn stars and move the story on. Walking away closes it.

## The tavern door

On the bridge's starboard wall, ahead of you as you walk in, is a wooden door signed **TAVERN**. Hold E (or the
prompt) and you step into The Green Cat & Red Dragon, the real pub in the village. The same door stands on
the pub's east wall, signed **THE RAVEN**, and brings you back to the bridge wherever she is, in the air too. If you
leave her flying with nobody aboard, she goes home by herself as usual.

Once your voyage follows Bob's paw prints, they run from the bunk under the star chart to the door, and on from
the door to the pub's counter, and the lamp over it turns green. Only you see your own prints.

## The DWMW screen

On the forward wall of the starboard bunk room, across from the star chart, a screen plays Dude, Where's My Wallet?
over the whole window: every episode, oldest first. **Back to the ship** or Esc closes it and stops the episode.
It is also in the ship log, under **Watch DWMW**. Watching is just for you: it is not shared like the pub's screen
upstairs, nothing about it is saved, and it earns nothing.

## Flying her

Walk up to the front console and hold E (or press and hold the prompt) to take the controls. The keys and
joystick that walk you about now steer her:

- W and S for speed, A and D to turn, Space or the up button to lift off and climb, C or the down button
  to come down. The joystick and both buttons are on desktop and phone alike, at the lower right as at a
  boat's wheel; the keys are there if you prefer them.
- Over open, fairly flat, dry ground she lands, puts down her legs and ramp, and you can walk off. If she
  can't land there, she says why.
- She rises over hills, trees and houses by herself, and stops climbing at the edge of the air.
- Hold E or "Let go" to leave the controls. She hovers where she is.
- The screen shows her speed and height, and why she can't land. The keys are listed under Controls in the
  builder's Options tab.
- Everyone aboard goes with her and can walk about. One person flies at a time; if they leave or drop out,
  anyone aboard can take over.
- With nobody aboard she flies herself home: after 2 minutes in the air, or 20 minutes on the ground.
- Reload the page aboard, and within 15 minutes you are back where you stood.

## A day aboard

Taking the controls begins the voyage, and a day's tasks for everyone aboard: take a shower, eat, look after
the engines, talk to one of the crew, exercise. Each is a longer hold at its place on the ship. The card at
the top left ticks them off. They begin again each game day (about 3 hours 26 minutes), counted from
setting off.

The ship feeds you one meal a day for the first two days. From the third day the galley serves the cooked
food in your own bag, so bring some for a longer trip. Hunger works as it does ashore.

The tasks are practice: nothing is paid, and missing one costs nothing yet.

## Good to know

- **Where:** the public village (`/brain`) only, not project hubs or live-chat rooms.
- **Shared:** the ship and where everyone stands aboard are the same for all players. Your goals, the
  day aboard, the stars on the bunk room's chart, the console lamps and Botty's chest are your own and only you see them.
- **Private:** goals and progress are encrypted in this browser's own storage, one save per account.
  They are not posted, synced to peers or learned by Infinity, and they do not follow an account to
  another device. The device key is not tied to the account password, so someone with access to the
  same browser profile could reach them.
- **The crew learn from your game.** What you gather, cook, build, sail and find in the world feeds a
  learning network of their own (`src/lib/raven/ship/crewMind.ts`): the same engine as Infinity's, as a
  separate instance. They bring up what you did, learn what you usually do next, and each learns which
  subjects you ask for more about or walk away from. The network picks the subject; the words are written
  (`crewMindLines.ts`). It is saved in this browser per account, unencrypted, and is never sent to peers.
  Each subject also leaves a small trace in this device's UQRC field, as every learning event does.
  Ship log goals are never fed in, a Shy Node teaches the crew nothing, and resetting the voyage makes
  them forget. Two players' crews therefore know different things.
- **Rewards are simulated.** Nothing aboard touches Credits, SWARM or the ledger.
- **The call carries on.** Going aboard is only walking; the voice room never changes.
- **YouTube** loads only when someone presses play on the DWMW screen.

## How the ship is built

- `src/lib/raven/ship/shipLayout.ts`: the deck, ramp, walls and fittings in the ship's own frame. Both the
  drawing and the physics read it, so move a wall there and nowhere else.
- `src/lib/raven/ship/berth.ts`: where she stands at home, worked out from shared terrain, how she would stand
  anywhere else, and the conversion between her frame and the Earth's.
- `src/lib/raven/ship/flight.ts`: the flight. One Raven for everyone. The pilot's device moves her and sends her
  state in presence (`rv`, beside the boats'), with where each person stands aboard (`rd`); the others work out
  where she is on the shared clock. The latest `e` (epoch) wins. Everyone who knows where she is passes it on,
  so she outlives her pilot. It runs after each physics tick and moves everyone aboard as one rigid piece.
- She is drawn part way between two physics ticks, exactly as bodies are (`renderBlend` in `uqrcPhysics.ts`).
  Draw anything aboard inside her group or it will shake at speed.
- `src/lib/raven/ship/shipDay.ts`: the tasks and the food, one save per account on this device.
- `src/lib/raven/ship/tavernDoor.ts`: the door between the bridge and the pub. Going through moves only your own
  body; `TavernDoorAshore.tsx` draws the pub's side and `PubGameLayer` prompts for it like the rest of the pub.
- `src/lib/raven/ship/shipDeck.ts`: registers her with `sea/deckSupport.ts`, the same surfaces as the jetty,
  the boats and the pub's upstairs, so the floor, other people's feet and the camera agree.
- `src/components/brain/raven/ship/`: the drawing, baked into a few meshes. Windows are real gaps in the
  hull. Lamplight is part of her material; do not add point lights, which every surface in the world pays for.
- Wild trees and boulders keep clear of her berth (`isUnderRaven` in `nature/wildLand.ts`).

Not yet: stations for six, space, and rewards for the ship's day. The tavern
chapter's story (the floorboard and its clues) is still told in the ship log, not in the pub itself.

## Switching it off

- One browser: open `/brain?raven=off` (`?raven=on` brings it back).
- Everyone: build with `VITE_RAVEN=off`. Saves are kept either way.

## Where the code comes from

The voyage game (goals, story, ship log) is developed in [`bobdub/the-raven`](https://github.com/bobdub/the-raven)
and copied here from commit `2b5f10d`. To update, copy `src/lib/raven/`, `public/raven/` and, from
`src/components/brain/raven/`, only `RavenPanel`, `RavenSky`, `CrewLine` and `CrewPortrait`. These belong
to Swarm Space, so keep them: the ship (`src/lib/raven/ship/`, `src/components/brain/raven/ship/`),
`RavenLayer.tsx`, `flag.ts`, `flag.test.ts` and the small `SaveError` change in `save.ts` for this repo's
older TypeScript target. Leave out `offline.ts` and the cabin, bridge, galley, tavern and dock views: the
ship replaces them.

Passing a light to a crewmate is not offered here yet: the standalone game uses fictional crewmates.

The Raven's art, text and code are [CC BY 4.0](../../public/raven/LICENSE.txt):
The Raven · Dude, Where's My Wallet? (DWMW), by bobdub and the DWMW crew.
