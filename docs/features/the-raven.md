# The Raven (community test)

The Raven is the morning-voyage game: a ship docked beside the village jetty in the public Brain.
Walk up to the beacon on her dock and press **Board The Raven** (or E). Aboard there is a 3D cabin
and a ship log where everyday goals earn stars and move the story on.

- **Where:** the public village (`/brain`) only, not project hubs or live-chat rooms.
- **Private:** goals and progress are encrypted in this browser's own storage, one save per account.
  They are not posted, synced to peers or learned by Infinity, and they do not follow an account to
  another device. The device key is not tied to the account password, so someone with access to the
  same browser profile could reach them.
- **Rewards are simulated.** Nothing aboard touches Credits, SWARM or the ledger.
- **The call carries on.** Boarding does not leave the voice room; the mic button is in the aboard bar.
- **YouTube** loads only when someone presses play on the DWMW screen.

## Switching it off

- One browser: open `/brain?raven=off` (`?raven=on` brings it back).
- Everyone: build with `VITE_RAVEN=off`. Saves are kept either way.

## Where the code comes from

The game is developed in [`bobdub/the-raven`](https://github.com/bobdub/the-raven) and copied here from
commit `2b5f10d`. To update, copy `src/lib/raven/`, `src/components/brain/raven/` and `public/raven/`
across again, leaving out `offline.ts`, `RavenStandInScene.tsx` and `RavenPanel.test.tsx`. These belong
to Swarm Space, so keep them: `src/lib/raven/flag.ts` (where she docks), `flag.test.ts`,
`src/components/brain/raven/RavenLayer.tsx` (dock placement, boarding, ship log) and the small
`SaveError` change in `save.ts` for this repo's older TypeScript target.

Passing a light to a crewmate is not offered here yet: the standalone game uses fictional crewmates.

The Raven's art, text and code are [CC BY 4.0](../../public/raven/LICENSE.txt):
The Raven · Dude, Where's My Wallet? (DWMW), by bobdub and the DWMW crew.
