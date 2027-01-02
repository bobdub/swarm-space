# The villagers' evenings out

This is the evening on the Light and Base picks (Builder Panel → Options → Performance).
On Game nobody is on a rota: see [Villagers' lives](villager-lives.md).

From sunset until a little after 9 in the evening, village time, the villagers go out.
A village evening is about 25 minutes long and comes round every three and a half hours.

- **The bar is staffed in turns.** One of the eight founding villagers stands behind the
  counter each evening, and the next one the evening after.
- **Four go out together.** They sit at the counter for a drink, move to the gaming table
  for a round, and go up the stairs to the arcade, where three play the house machines and
  one looks on. The other three founders stay by the village circle, and two of them then go
  [fishing for sharks](villager-lives.md). Villagers born later
  come every other evening, to the pub table or the lounge upstairs.
- **The community chest pays** (the vault of [the village's Trading Stand](village-stand.md)).
  No villager has a wallet. Each evening it can pay once for drinks at the bar, once for a
  round, once for arcade games, and once for a gift to the Market Vault.
- **Small glasses.** Villagers are a metre tall: their glass is a tenth of a player's
  measure at a tenth of the price. Arcade games cost what a coin costs.
- **An empty chest buys nothing.** They still go out, but no glass appears. One order takes
  at most half of the chest, a gift only a tenth, and only while it holds over 20 SWARM.

## How it works

| Part | Where |
| --- | --- |
| Who goes, where they sit and the way in | `src/lib/brain/npc/villagePub.ts` |
| Walking there and home, on the shared clock | `src/lib/brain/npc/villageSchedule.ts` |
| Ordering, paying and what was served | `src/lib/world/tradingStand/villageTab.ts` |
| What peers accept as a payment out of the chest (quiz fees: `src/lib/pub/quiz/quizLedger.ts`) | `src/lib/world/tradingStand/villageChest.ts` |
| Glass in hand and the crate underfoot | `src/components/brain/npc/HeldProps.tsx`, `NpcSwarmLayer.tsx` |

Who is where comes from names and the shared clock, so everybody sees the same evening
with nothing sent. The payments are ledger entries. The device of a signed-in, online member near
the village writes them, under an id every device would give, so each is paid once. With no
such member around, nothing is bought that evening. SWARM is used first, and Credits (at the
base rate of 100 for one SWARM) when there is too little SWARM.

Villagers do not know when a player has taken one of their stools; the two then share it.
