# Launch and bounty announcements

Launching a creator token or a sub-chain, or creating a bounty, publishes a
post in the maker's name and tells connected peers.

| | Tag on the post | Alert channel | Notice links to |
| --- | --- | --- | --- |
| Creator token | `market_deploy:v1:<tokenId>` | `market-announce` | the maker's Market tab |
| Sub-chain | `chain_deploy:v1:<coinId>` | `chain-deploy-alert` | Wallet, Chain tab |
| Bounty | `bounty:v1:<id>` | `bounty-alert` | the maker's bounties, opened |

## The post

`useAnnounce` runs once the launch or the lock is done and never fails it.
`announcePost.ts` writes the post and publishes it through `publishPost`, so it
is signed like any other. Launch posts carry a banner drawn from the ticker,
name and token id (`launchBanner.ts`). The tag is the only new data: older
releases show an ordinary post. `PostCard` reads it and loads a live card.

The bounty card reads the hold ledger. It shows a bounty only in its own
creator's post. A submission still needs the creator to accept it.

The [Bounty Board](token-holds.md#the-bounty-board) lists open bounties and links to these posts.

## The alert

A packet is only a hint, an id and an owner. Nothing in it is shown
(`alerts.ts`). The receiver rings when its own ledger agrees:

- a launch needs an entry **in a block, signed by the owner**, so the notice
  comes with the next block and not at the press of the button;
- a bounty needs its signed record, with the whole reward locked.

A hint that isn't backed waits up to a day in memory. News older than a day,
blocked members and private cells stay quiet. An account rings once for its
token, once for its sub-chain, and for at most five bounties a day. The maker's
device tells every peer it meets for a day, so a reload loses nothing.

A sub-chain's packet also carries the card that Share my Chain signs, so the
receiver can add the chain. The notice says a member signed the launch and a
block holds it. For a sub-chain it doesn't prove that the launch fee was paid,
because the ledger has no rule tying the two together.
