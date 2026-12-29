# Games arcade

The arcade is the west half of the pub's second floor, through a doorway from the
viewing lounge. Members put their games in its cabinets, give them away or sell
copies. The same screens are at `/arcade`, and `/arcade/<game>` is the link to share.

## Using it

- Hold the prompt at a cabinet to play its game. The first three are the house's
  own machines, whose screens play by themselves: **Honey Chase**, a bee maze chase
  in a yellow and red eighties upright; **Cargo Drop**, falling crates to pack into a
  ship's hold; and **Raven Pinball**, a table with a lit back box. Members' games
  follow, the last changed first. Twelve stand in the room; `/arcade` lists them all.
- The house's machines take **coins**: one coin, one game. When it is over the
  machine asks for the next. A coin costs 0.1 SWARM or the same in Credits at the
  Market's rate, in lots of 1, 5 or 10, and what is paid goes into the Market Vault.
  Members' games take no coins: their authors set their own price.
- On a phone or tablet every game has **controls on the screen**. The house's
  machines draw their own under the picture: a stick for Honey Chase, move, turn
  and drop buttons for Cargo Drop, two flippers and a launch button for Raven
  Pinball. Swiping and tapping the picture still work. A member's game that reads
  the keyboard gets a stick for the arrow keys (or W, A, S and D) and two buttons,
  A for Space and B for Enter; one that doesn't gets only a small **Show controls**
  button. **Hide controls** puts them away.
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
- The controls on a member's game press keys, and can only guess which: a game
  that wants other keys than the arrows, W A S D, Space and Enter is not helped.
  A hosted page with a Page Vault gets none.
- A buyer has the game's files. Nothing stops them from passing those on.
- A free game can't be called back. Players keep the copies they have.
- Sales and unused codes stay on the author's device and do not follow the account
  to another one. SWARM payments can be checked again from the ledger; used codes can't.
- Coins, best scores and what you bought follow the account to its other devices. The
  copy of a bought game does not: each device fetches its own from the author, who has
  to be online. A coin played on two devices that hadn't met yet gives two games; the
  balance then stops at zero, and coins bought after that can all be played.
  Buying coins needs an account and the mesh; playing with coins you have doesn't.
  The coin slot guards the house's own takings and nothing of anybody else's: a
  member who edits their own browser's storage can play for nothing.
- A game is one of the twenty sites an author can have.

## How it works

| Part | Where |
| --- | --- |
| Room, cabinets, which game is in which | `src/lib/pub/pubArcade.ts`, drawn by `PubArcade.tsx`, with the house's machines in `UprightCabinet.tsx` (art in `machineArt.ts`) and `PinballTable.tsx`; floor, walls and camera in `pubLounge.ts` |
| Listing: a peer site with a `swarm-game` mark | `src/lib/arcade/gameListing.ts` |
| Full copies, bought copies, sales, codes, coins | `src/lib/arcade/arcadeStore.ts` (IndexedDB; coins, scores and receipts of finished sales go to the member's own devices through `src/lib/account/recordKinds.ts`) |
| Paying, checking a payment, codes | `arcadeSales.ts` |
| Giving copies out, fetching one | `arcadeHost.ts`, `copyLink.ts`, on direct links only |
| Files into one page, the cabinet's picture | `gameFile.ts` |
| House games | `src/lib/arcade/house/`, each inside the page `shell.ts` makes |
| Controls on the screen | `src/lib/arcade/touchPad.ts`: part of the game's page, inside its sandbox, added when a game is opened and never stored or hashed with it |
| Coins | `src/lib/arcade/coins.ts`, paid through `src/lib/blockchain/vaultSale.ts`; the slot is `CoinGame.tsx` |
| Screens | `src/components/arcade/`, `src/pages/Arcade.tsx` |

A listing holds the SHA-256 of the game, never the game, unless the game is itself
a published page. What arrives is kept only when its hash matches. The author's
device gives a game for sale only to the account proven on that link, and only when
its own ledger holds a signed `wallet_tip` from that account whose `meta.gameSale`
is the game and which covers the price, or when that account used a code. The
device writes down each price it offers an account and accepts it from that account
for 30 days, so a raised price doesn't catch anybody who was about to pay.

A house game says `{ over: true, score }` through the bridge hosted pages use and
then waits: only a new coin opens the machine again. Its names and art are ours.
Don't add another company's game, name or characters.
