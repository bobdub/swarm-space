# The village's Trading Stand

One stand on the lane west of the village circle sells what the villagers
could spare of everything they gather and grow. Walk up to it and open it like any other Trading Stand.

- **Same prices, same window** as a player's stand: SWARM or Credits, dearer as a good
  runs short. It buys goods from players too, paid from its chest above the 40% floor.
- **What it sells** is food (vegetables from the gardens, meat from the hunters), water,
  wood, fish, stone, fibre, clay and dirt. All of it is brought together late in the
  afternoon, and the stand has room for 100 of each.
- **How much** follows what the founding villagers did that day: every garden spares 3 to 6
  vegetables, and each hour spent at a spring, a tree, the water's edge, a hunt, a boulder, a grass
  tuft or a clay pit leaves something over. A day nobody cut wood brings no wood. Food,
  water and fish come every day; stone, fibre, clay and dirt only now and then.
- **Unsold goods** wait three village days for a first buyer, then are thrown out; once
  somebody has bought a good, what is left of it stays on the shelf until it sells, as at
  any stand.
- **The community chest** is the stand's own vault. Nobody owns the stand, so 95% of a
  sale goes into the chest and 5% to the community pool. No villager has a wallet.
- **What the chest buys** is the villagers' evenings out: see [Village evenings](village-evenings.md).

## How it works

| Part | Where |
| --- | --- |
| What the villagers spare, from the shared clock | `src/lib/brain/npc/villageSurplus.ts` |
| The stand's scope: its chest and its supply | `src/lib/world/tradingStand/villageStand.ts` |
| What the chest may pay out | `src/lib/world/tradingStand/villageChest.ts` |
| Where it stands, drawn by `VillageHomesLayer` | `src/lib/brain/npc/villageStandSite.ts` |

Stock is what the ledger holds plus what has come in from the villagers since. Nothing is
written when they gather: when somebody buys, their device first records the deliveries of
that good (`village-delivery`), one entry for each day's, under an id every device would
give it, so a day's goods count once whoever writes them. As at every stand, peers can check
that goods arrived but not where they came from. The amounts come from the shared routine
(`gatheredOn`), never from the stores each device keeps for its villagers.

The chest has no key. Every peer accepts a payment out of it only to a player selling
goods, or to the Market Vault for what the villagers spend: once per purpose in three
hours, and at most half of what it holds. It may also pay a villager's fee into a
[Quantum Quiz](quantum-quiz.md) they are due in, once per quiz. That rule applies with the entry checks that
start on 5 January 2027. A device still on a release from before the rule would refuse
a block that carries such a spend until it updates.
