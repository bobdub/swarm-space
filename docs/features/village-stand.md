# The village's Trading Stand

One stand on the lane west of the village circle sells what the villagers' gardens
could spare. Walk up to it and open it like any other Trading Stand.

- **Same prices, same window** as a player's stand: SWARM or Credits, dearer as a good
  runs short. It buys goods from players too, paid from its chest above the 40% floor.
- **Vegetables** are the bag's Food. Each founding villager's home spares 3 to 6 every
  village day, brought together late in the afternoon; the stand has room for 100. A day's
  vegetables wait three village days for a first buyer, then go to compost; once somebody
  has bought, what is left stays on the shelf until it sells, as at any stand.
- **The community chest** is the stand's own vault. Nobody owns the stand, so 95% of a
  sale goes into the chest and 5% to the community pool. No villager has a wallet.
- **What the chest buys** is the villagers' evenings out: see [Village evenings](village-evenings.md).

## How it works

| Part | Where |
| --- | --- |
| What the gardens spare, from the shared clock | `src/lib/brain/npc/villageSurplus.ts` |
| The stand's scope: its chest and its supply | `src/lib/world/tradingStand/villageStand.ts` |
| What the chest may pay out | `src/lib/world/tradingStand/villageChest.ts` |
| Where it stands, drawn by `VillageHomesLayer` | `src/lib/brain/npc/villageStandSite.ts` |

Stock is what the ledger holds plus what has come in from the gardens since. Nothing is
written on a harvest: when somebody buys, their device first records the vegetables that
came in (`village-delivery`), one entry for each day's, under an id every device would
give it, so a day's vegetables count once whoever writes them. As at every stand, peers can check that goods arrived but not where they grew.

The chest has no key. Every peer accepts a payment out of it only to a player selling
goods, or to the Market Vault for what the villagers spend: once per purpose in three
hours, and at most half of what it holds. That rule applies with the entry checks that
start on 5 January 2027. A device still on a release from before the rule would refuse
a block that carries such a spend until it updates.
