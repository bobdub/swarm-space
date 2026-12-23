# The Raven (community test)

The Raven is a ship about 40 m long, standing on her legs beside the village jetty in the public Brain.
She is part of the world: you see her from the beach, walk up her ramp with the same controls you walk
the village with, and look out of her windows at the village, the sea and the sky as they are at that
moment. There is no Board button, no second camera and no separate scene.

From the ramp, one doorway after another: engine room, bunks (six), galley, bridge. The crew stand about
in them. Walk up to someone and hold E (or press and hold the prompt) until the ring
fills to talk, the same way you raise a building. On the bridge, the **ship log** stand opens the
voyage: everyday goals that earn stars and move the story on. Walking away closes it.

- **Where:** the public village (`/brain`) only, not project hubs or live-chat rooms.
- **Shared:** the ship and where everyone stands aboard are the same for all players. Your goals, the
  stars on the bunk room's chart, the console lamps and Botty's chest are your own and only you see them.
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
- `src/lib/raven/ship/berth.ts`: where she stands, worked out from shared terrain (nothing is sent), and
  the conversion between her frame and the Earth's. Everything takes a `ShipPose`, ready for her to fly.
- `src/lib/raven/ship/shipDeck.ts`: registers her with `sea/deckSupport.ts`, the same surfaces as the jetty,
  the boats and the pub's upstairs, so the floor, other people's feet and the camera agree.
- `src/components/brain/raven/ship/`: the drawing, baked into a few meshes. Windows are real gaps in the
  hull. Lamplight is part of her material; do not add point lights, which every surface in the world pays for.
- Wild trees and boulders keep clear of her berth (`isUnderRaven` in `nature/wildLand.ts`).

Not yet: flying her, stations for six, space, and the ship's day. The tavern has no room aboard yet, so
its story is told in the ship log.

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
