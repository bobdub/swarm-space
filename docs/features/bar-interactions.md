# Bar Interactions (Scaffold)

Status: **darts shipped (beta)** — proximity hook + table store live;
the remaining interactions are still `planned`.

## Goal

The starter bar prefab (replacing the previous example structure) contains
stools, a counter, a darts board, a pool table, and a jukebox. Each piece
gets an anchor tag so a proximity scan can surface a context HUD when the
player approaches.

## Anchor tags (source of truth)

Defined in `src/lib/world/barInteractions.ts`:

| Interaction | Anchor tag      | Radius |
| ----------- | --------------- | ------ |
| Sit         | `bar-stool`     | 1.0 m  |
| Order at the bar | `bar-counter` | 1.8 m |
| See the bounties | `bounty-board` | 2.2 m |
| Pick up the quiz | `bar-quiz` | 2.2 m |
| Get snacks  | `snack-stand`   | 1.8 m  |
| Play darts  | `darts-board`   | 2.5 m  |
| Play pool   | `pool-table`    | 2.0 m  |
| Pick a song | `jukebox`       | 1.5 m  |

The bar prefab stamps these tags onto the corresponding placed pieces at
spawn. Tag string is the contract between the prefab and the proximity hook.

## Trigger model (implemented)

`src/hooks/useNearbyInteractable.ts` polls the local avatar at 5 Hz and:

1. Iterate world placements with a `tag` matching any `anchorTag` in `BAR_INTERACTIONS`.
2. Picks the closest within its `radiusM`.
3. Returns `{ anchor, interaction, distance } | null`.

Anchors register themselves at spawn through `src/lib/world/pubAnchors.ts`
(bar prefab → BuilderBlock bodyId → live world position). `PubGameLayer`
renders one contextual press-and-hold prompt (`Press and hold to Play darts`,
the same ring as raising a staged build; mouse and touch both work), opens
the game panel once the ring fills, and frees the seat when the player walks away for 10 s or presses Q.
Prompts are gated on `status !== 'planned'`.

## Darts table (v1)

- State lives in `src/lib/pub/gameTableStore.ts`; rules in `src/lib/pub/darts.ts`.
- Host = earliest-joined seat. Host runs the reducer and broadcasts the table;
  everyone else sends intents on `pub:table:intent` and renders what arrives.
- Table snapshots gossip on `pub:table` with last-writer-wins on `seq`,
  plus `pub:table:sync-request/response` backfill for late joiners.
- Free play only so far: `stake` exists on the table but nothing debits it yet.

## Quantum Quiz

The lit sheet on the counter. See [Quantum Quiz](quantum-quiz.md). It lies among the stools, so it is marked `beside`:
it never counts as the nearest thing, and has a button of its own next to "Sit", also while you sit at the counter.

## Games arcade

Through the doorway on the lounge's west side. See [Games arcade](arcade.md).
Its prompts open a window of their own (`ArcadeOverlay`) and never take a table or a seat.

## Viewing lounge and watch-party screen

- The lounge is the pub's second floor, over its east half; stairs run up
  the front wall just right of the door. Its shape lives in
  `src/lib/pub/pubLounge.ts` (drawn by `PubLounge.tsx`) and is registered as
  a walkable deck (`sea/deckSupport.ts`) with walls and a camera limit.
- What is on the 5.6 m screen is one shared state per universe
  (`pubScreenStore.ts`): video id, playing, position and the network-clock
  moment it was there. Newest `rev` wins, ties by `id`. It travels on
  `pub:screen` with `pub:screen:sync-request/response` for late joiners.
- Each device plays the film itself from YouTube and `pubScreenSync.ts` keeps
  it on the shared clock, so no video or sound crosses the mesh.
- The player exists only while you are in the lounge, so games downstairs
  stay quiet. Mute, volume and "hide for me" are per device
  (`pubScreenLocal.ts`). Anyone in the lounge may use the remote, until
  somebody reserves the screen.
- **Reserving the screen** (`screenReservations.ts`, `ScreenReserve.tsx`): a
  member pays 5 SWARM, or the same value in Credits at the Market's rate, per
  15 minutes, up to an hour at once and two hours ahead. The money goes into
  the Market Vault. Until the time is up only that member can change, pause
  or turn off the film. Everybody else keeps their own mute, volume and hide.
- The signed payment is the reservation. Its `screenTime` is a fingerprint of
  the screen and the time, so one payment can't be used twice and the public
  ledger never names a private project. Reservations travel with the screen
  state and are kept on each device until an hour after they end.
- While reserved, a change counts only when the holder's identity key signed
  it. Every device checks that, so another app version can't take the screen
  over. Someone on a release from before this still sees their own changes on
  their own screen until they update.
- While somebody has the screen, anybody else can reserve **the next spot**:
  their time begins when all the time paid for so far is over, and the panel
  says when that is and who is next. More time for the one who has the screen
  then goes after that spot. Nobody's time ever moves once paid for.
- Two people who pay at the same moment both get their time, one after the
  other. SWARM payments count once the ledger holds them. Credits live on
  each member's device, so peers check only the signature and the amount.
- Films play only in the Game performance pick; in Base and Light the screen
  shows a card saying so.
- A browser that blocks sound until a tap shows a **Join** button.
- The film sits on the page behind the canvas, seen through a window cut in
  the 3D picture, so avatars and sofas in front cover it. The canvas needs
  `alpha: true` for this.
- YouTube refuses to embed some videos and may show ads at different times on
  different accounts; sync resumes when the film does.

## Popcorn, sodas and candy

- The bar counter's menu has a **Snacks** tab beside the drinks. Upstairs a snack
  stand sells the same: one against the lounge's back wall, one in the arcade by
  the doorway (`src/lib/pub/snackStands.ts`, drawn by `SnackStands.tsx`, solid
  through `pubLounge.ts`). Their table ids begin with `pub:bar:`, so walking up,
  holding and leaving work as at the counter.
- The menu is `SNACKS_MENU` in `barTab.ts`, apart from `DRINKS_MENU`, from which
  every device works out what the villagers order. An order is an ordinary bar tab
  payment into the Market Vault. A stand has no bartender, so there is no tip.
- What you got floats beside you for two minutes, for everyone to see, and a line
  goes into the chat. An older release shows a pint instead. Snacks, like drinks,
  are for fun and don't fill Hunger.

## World clock and calendar

- A clock and calendar hang on the back wall in the east corner, across from
  the donor board; The Raven has a matching one on her bridge. See
  `docs/features/world-clock.md`.

## Out of scope (this scaffold)

- Minigame implementations (darts, pool).
- Inventory / drink economy.
- NPC bartender wiring.
- Persistent seat occupancy.