# Bounties, airdrops and token drops

Three ways to give tokens away. All of them lock the tokens first, and all of
them need an open peer connection, for making one and for claiming from one.

| | Where | Who makes it | How it ends |
| --- | --- | --- | --- |
| **Bounty** | Creator's market page, **Claim Bounties** | The token's creator, as many as they like | Every place is paid, or it is cancelled |
| **Airdrop** | Banner on the same page | The token's creator, one at a time | Every place is taken, or its game-days pass (7 game-days is about 1 real day) |
| **Drop** | Builder panel, **Drops** tab, in the Main Brain | Anyone signed in, up to 20 lying about | The first player to click it keeps it |

What is left of a bounty or an airdrop goes back when its creator presses
**Reclaim**. An airdrop cannot be stopped early. The owner of a drop can take it
back from the Drops tab until somebody finds it.

## The Bounty Board

Every open bounty a device knows is on one list, newest first: `/bounties` (the
**Bounties** tile in Apps), the board on the pub's front wall, left of the door as you
come in, and the **Bounties** card in The Raven's ship log. A row goes to the
post that announced the bounty, or to the creator's market page when that post
isn't on the device. It adds no rules: bounties are submitted to, paid and cancelled
as before.

- Posting is free and has no limit. A poster with more than three open bounties
  gets one row that opens into the rest. A device keeps at most 200 bounties and
  airdrops of one creator, so nobody can fill it; finished ones count until they are
  cleared after 30 days.
- Bounties of members you blocked are left out.
- Releases from before the board list only a creator's ten oldest open bounties.
- `src/lib/tokenHolds/bountyBoard.ts` stacks them, `components/bounties/BountyBoard.tsx`
  is the list and `components/brain/BountyWallBoard.tsx` the painted board.

## Where the tokens wait

Each one has a **hold**: a new account with a key of its own. Locking, paying,
claiming and reclaiming are ordinary signed `wallet_tip` transfers to and from
it, marked with `holdStep` and `holdRef`. The ledger's own rules therefore do
the work: a hold cannot pay out more than it holds, and a second payment to the
same person has the same id as the first. Nothing about blocks changed, so
older releases accept these transfers.

- A **bounty's** and an **airdrop's** key is sealed to the creator's identity
  key inside the record. Only the creator can pay from it, on any device they
  sign in on. So airdrop claims are paid while the creator's app is open,
  unlocked and connected; a claim made while they are away waits.
- A **drop's** key is in the record in clear, because the finder signs the one
  transfer that empties it. If two players take it at once, the block decides:
  the other is told, and their claim is let go. A creator token found this way
  joins the finder's holdings once a block holds the claim.

- An **adventure vault's** key (Roleplay, `docs/features/roleplay.md`) is sealed the
  same way. It may hold several assets, and needs no open peer connection,
  because nobody but its owner can move anything out of it.

- A **Page Vault's** key (hosted pages, `docs/features/hosted-pages.md`) is sealed the
  same way, and its record names the one page it pays for.

## Discovering a new asset

The ledger credits a finder straight away, but the wallet and the Drops tab list
imported tokens (DREAMS, MTCG) only once they are added. So the first time a member
is given one they don't hold, it joins their wallet by itself, under the name
its own contract gives it if that answers within 4 seconds. Infinity says "You
discovered a new asset" in Notifications and, on that device, in the Brain chat. Tips,
prizes and transfers count as well as drops, and a creator token is announced the same
way once it is in the holdings (`src/lib/blockchain/wallets/assetDiscovery.ts`).

Anybody can put a token into somebody's list by sending them some, so there are two
ways to refuse, both kept on the device:

- **One token:** **Reject this token** on the chat notice, or **Delete** in the wallet.
  It is not added by itself again, however much more arrives.
- **All of them:** switch off **Add new assets automatically** under Assets in the wallet.

What was received stays on the ledger. The same place lists tokens that were not
added, each with an **Add** button. Creator tokens are holdings, not list entries, so
they can't be rejected; the switch only silences their news.

## Records

`src/lib/tokenHolds/` keeps them apart from the world's placed objects, in the
IndexedDB database `swarm-token-holds`. Each is signed with its maker's identity
key, and its id is the hash of what it says. Nothing is shown until its lock is
on the ledger. They travel on the mesh channel `token-holds`; a peer who
connects asks for the ones it lacks.

## Limits

- Credits cannot be dropped: they have no shared ledger to lock them in.
- A bounty note is not private. Every peer who syncs the bounty can read it.
- The 5 m reach of a drop is checked by the finder's own app. A changed app
  could take a drop from further off, though never twice.
- A creator can always open their own hold with a changed app, as they can
  their own wallet. The lock keeps the tokens from being spent by mistake, and
  every move out of it is on the ledger.
- Accounts cannot be merged while they have tokens locked, or while a drop they
  picked up or took back still waits for a block. An airdrop claim or bounty
  submission not yet paid does not stop a merge, and would be paid to the old
  account.
