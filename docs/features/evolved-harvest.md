# Gathering and hunting evolved life

Life that evolved in the ocean nurseries, on the beaches, in the meadows and on the pond's bed can
be gathered, fished and hunted, all of it.

## Who may be touched

Every creature and plant, however new its kind is. Each body follows the rules
of the known life it is itself closest to (`bodyKin()`), even when it is a
novel form outside every landmark's basin or has mutated away from its lineage.
The exception is dragon-kin, once their lineage is **settled** (4 viable epochs
in water or 2 on land; an epoch is 10 minutes): they hunt the player. A body
that only looks like a dragon counts as its next closest kin. What resembles a
fish or shark on the pond's bed is rooted, and is gathered as a flower.

| Closest kin | Tool | Gives |
|---|---|---|
| Tree | Bucket, once grown | 3 Food, and it stays standing |
| Tree | Axe, four cuts | 3 Wood |
| Flower | Bucket | 1 Fibre |
| Fruit | Bucket | 1 Food |
| Bee | Bucket | 3 Honey, and they stay |
| Bee | any other tool | nothing: they leave and settle elsewhere next epoch |
| Egg | Bucket | 1 Egg |
| Fish | Fishing Rod | 1 Fish |
| Shark | Fishing Rod, the shark fight | 1 Shark |
| Chicken | Stone Knife | 1 Chicken |
| Dragon | none | it hunts the player |

Fish-kin and shark-kin that went ashore are caught by casting right at them.
Eggs in the chickens' nests now need a Bucket too.

## How much may be taken

As much as is there. There is no quota on a kind, a place or a player: whoever
finds twelve creatures can catch all twelve. What limits a catch is natural:

- A body can be taken once, and whatever would have divided from it is gone
  too. The place fills again when the next epoch founds it.
- A picked tree bears again with the next epoch. The other trees beside it can
  be picked meanwhile, and so can its seedlings once they are grown.
- Bees of one lineage share a home at a place, so its honey is taken once and
  the comb is full again with the next epoch.
- Reach, the right tool, and a bite or a fight on the line.

## Dragon-kin

They see a player 14 m off, run at them up to 12 m from their own spot, and
strike for the same Health as a polar dragon; then all of them rest for 20
seconds. Those of the sea go for swimmers, those ashore for walkers. Ghosts are
left alone.

## What is shared

Nothing with other players. Yields go through `recordPlayerHarvest`, so offline gathers stay
local. The colonies stay a pure function of the shared clock: a taken body goes
on living there and is only no longer drawn or offered on that player's own
devices until the next epoch. That survives a reload and holds for all devices of the account together. Another player therefore still sees what you took, and can
take it too.

## What it is called

A gather, cut or catch names the species as the player knows it, or says
"Unknown species"; the closest kin is never named. See
[Discovered species](discovered-species.md).

## What lives there now

Sampled over two days from the landing, settled lineages resemble mostly
chickens (nearly all walkers, and about three in four meadow plants, which are
novel forms), then eggs and flowers on land, and fruit, chickens, fish and eggs
in the sea. Tree-kin are rare. No shark-kin or dragon-kin appeared in the sample.
