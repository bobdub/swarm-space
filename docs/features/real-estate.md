# Real estate

Land has a price that follows the world, and players can sell it to one another. The Market is a tab in the
Builder panel (`BuilderMarketPanel.tsx`).

## What a block is worth

`realEstatePricing.ts` is arithmetic only: no imports, no storage, no loop. `realEstateAppraisal.ts` reads the
world for it when a player looks at, claims, lists or buys land.

```
price = 3 SWARM × scarcity × (1 + bar + jetty + village + neighbourhood + buildings − holes)
```

held between 0.25× and 10× the base.

| Factor | How it counts |
| --- | --- |
| Land taken | `1 + 10 × owned / available`. Available is `BUILDABLE_BLOCKS` (dry blocks on the planet, counted once) less those owned. A test counts it again. |
| Near a bar, a jetty | Up to +60 % and +40 %, falling to about a third every 150 m over the ground. Player-built ones count. |
| Near the centre | From where the land grid starts, by the old bar (`landFaces()[0]`), not the NPC village. Up to +80 %, falling to about a third every 250 m. |
| Neighbourhood | Claimed blocks within 60 m, each building counting as 12. From 12: Settlement (+15 %), 80: Town (+40 %), 300: City (+80 %). |
| Buildings on it | House +50 %, bar +75 %, jetty +50 % on the blocks they cover; loose pieces +5 % each, up to +50 %. Trading Stands and tools do not count. |
| Holes to fill | −10 % for each dig step in the block, −3 % for each in the blocks beside it. Nothing once the hole is filled level. |

Claiming free land burns this price in SWARM and writes it into the signed claim.

On the Moon, Cindra, Verdane and Nivara the land taken, the neighbourhood, the bars and what is built there count. There is no village,
jetty or digging out there. Land taken is reckoned for each world by itself, against all the blocks it has (`blocksOnWorld`).

## Selling

1. The seller signs a `land_listing` (`landListings.ts`): the blocks, the title each is held under, the price, and
   the market price at the time. Any price is allowed. It lasts 14 days, and a signed cancellation ends it.
   A building cannot be split between listings.
2. The buyer signs a payment for the whole price to the seller, with the listing's id in it. SWARM goes as an
   ordinary wallet transfer; Credits at the Market's live rate. Nothing is burned and no fee is taken.
3. The two together are a `land_transfer` (`landSales.ts`). The seller need not be there.

The first claim on a block is never changed. `holdingAt` starts from it and follows the sales made under each title,
so a listing works once: after a sale the title is a new one, and a former owner's listing names the old.

- A sale counts once the device's ledger holds its payment. If the sale itself was lost, it is made again from the payment.
- Two buyers: the payment in the earlier block wins on every device. Until one is in a block, the earlier stamp stands.
  The other buyer has paid too, and their deed gets the nearest free block for each block lost (`reconcileDeeds`).
  Deeds follow the account, so any of its devices can finish a paid claim. Only the device that
  claimed or moved the deed last moves it: a claim can't be taken back, so two of them apart could end up with two blocks.
- Houses, bars and pieces go with the land (`buildOwnerId`). A Trading Stand holds its keeper's stock and stays theirs.
- A hole stays as it was until the new owner digs or fills.

## Limits

- Peers check a SWARM payment in full. Credits live on each member's own device, so of a Credits payment peers can check
  the buyer's signature and that it is no less than the lowest rate, as with every other Credits record.
- The daily and per-transfer caps on Credits tips do not apply to land, since most plots cost more.
- A device on a release without the market ignores sales and goes on showing the first owner.
