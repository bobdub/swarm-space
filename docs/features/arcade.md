# Games arcade

The arcade is the west half of the pub's second floor, through a doorway from the
viewing lounge. Members put their games in its cabinets, give them away or sell
copies. The same screens are at `/arcade`, and `/arcade/<game>` is the link to share.

## Using it

- Hold the prompt at a cabinet to play its game. The first two are the house's:
  **Honey Chase**, a bee maze chase in a yellow and red eighties upright whose
  screen plays by itself, and **Raven Run**. Members' games follow,
  the last changed first. Twelve stand in the room; `/arcade` lists them all.
- The desk, or an empty cabinet, opens **Add your game**: an HTML file with its
  scripts, pictures and sounds (or a folder), a draft from the site editor, or,
  for a free game, a page you published. A hosted page with a Page Vault works too.
- A game is **free**, or for sale for **SWARM**, for **dollars**, or both.
- SWARM: the buyer's device first reaches the author's, so nobody pays while the
  author is away. The whole price goes to the author, and the game follows.
- Dollars: the buyer pays in the author's own shop or checkout. SWARM neither
  sees nor handles that money. The author makes **copy codes** on the game's page
  and sends each buyer one. A code works once.
- Selling needs SWARM open on the device the game was added from. A free game is
  passed on by everybody who has played it.

## Limits, stated plainly

- With everything inside, a game can be about 1.5 MB. It runs in the same sandbox
  as a site: no network, no WebAssembly, nothing saved between visits. A script that
  imports other files has to be built into a single one first.
- A buyer has the game's files. Nothing stops them from passing those on.
- A free game can't be called back. Players keep the copies they have.
- Sales and unused codes stay on the author's device and do not follow the account
  to another one. SWARM payments can be checked again from the ledger; used codes can't.
- A game is one of the twenty sites an author can have.

## How it works

| Part | Where |
| --- | --- |
| Room, cabinets, which game is in which | `src/lib/pub/pubArcade.ts`, drawn by `PubArcade.tsx` and, for Honey Chase, `BeeCabinet.tsx`; floor, walls and camera in `pubLounge.ts` |
| Listing: a peer site with a `swarm-game` mark | `src/lib/arcade/gameListing.ts` |
| Full copies, bought copies, sales, codes | `src/lib/arcade/arcadeStore.ts` (IndexedDB, this device only) |
| Paying, checking a payment, codes | `arcadeSales.ts` |
| Giving copies out, fetching one | `arcadeHost.ts`, `copyLink.ts`, on direct links only |
| Files into one page, the cabinet's picture | `gameFile.ts` |
| House games | `src/lib/arcade/house/` |
| Screens | `src/components/arcade/`, `src/pages/Arcade.tsx` |

A listing holds the SHA-256 of the game, never the game, unless the game is itself
a published page. What arrives is kept only when its hash matches. The author's
device gives a game for sale only to the account proven on that link, and only when
its own ledger holds a signed `wallet_tip` from that account whose `meta.gameSale`
is the game and which covers the price, or when that account used a code. The
device writes down each price it offers an account and accepts it from that account
for 30 days, so a raised price doesn't catch anybody who was about to pay.
