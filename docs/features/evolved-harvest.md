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

What is rooted is never an animal, whatever its numbers resemble. In a meadow
or a mushroom bed it is a **mushroom** if it absorbs more than it makes, else a
tree, flower or fruit, whichever is nearest. Until 1 January 2027 most rooted
life counted as chickens or eggs, so a Bucket refused it.

| Closest kin | Tool | Gives |
|---|---|---|
| Mushroom | Bucket | 1 Food |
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

## On other worlds

What lives on Verdane, Cindra and Nivara is gathered, felled and hunted in the same way (since 1 January 2027; until
then tools only found the Earth's life), and is dead for everyone in the same way. Deaths are kept by the Earth's count
of epochs wherever the place is (`earthEpoch`): each world's life counts from its own beginning, a whole number of
epochs after the Earth's. Two things are still the Earth's alone: a fishing line can't be cast into a planet's pool,
so fish-kin and shark-kin there are too quick to gather, and no dragon-kin hunts there.

## How much may be taken

As much as is there. There is no quota on a kind, a place or a player: whoever
finds twelve creatures can catch all twelve. What limits a catch is natural:

- A dead body stays dead, for everyone, and so does all that would have come of
  it. See below.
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

## Dead is dead

A creature or plant that is killed (hunted, fished, felled, or gathered whole)
is dead for every player (bobdub asked, 1 January 2027), and its death is part of evolution:

- **For the rest of the epoch** nobody sees it again, nor anything that would
  have divided from it.
- **From the next epoch on** its lineage goes on only from what was left. Kill
  half, and it holds about half as much of its place, so others spread. The
  survivors breed as they always have, so a place that was only thinned out is
  full again with their young.
- **Kill the last of a lineage** and it is gone from that place for good, stable
  species included. If its species lives nowhere else, it is extinct.
- **Kill everything at a place** and it lies empty for one real day
  (`RESETTLE_EPOCHS`). Then new first settlers find it, as the first ones did,
  and evolve their own way.

`src/lib/world/evolvedDeaths.ts` keeps one record per place, epoch and lineage:
who died, and how many thousandths of the lineage were left. Copies join by the
lower number and all the dead, so peers agree in whatever order they hear. Whoever
lives an epoch through in which hunters were out of touch counts again who survived
them all (`keptIn`, within the frame's tick budget), so two who between them killed
the last have ended it. They
go out live and are caught up on connecting and every two minutes (only when the
two devices' digests differ). Late news makes a device work that place out
again. Nothing before 31 December 2026, 19:00 UTC can be changed by a death.

Limits: like felled trees and caught hens, a death is believed from any peer.
Someone on an older release doesn't see these deaths. Players who are not
connected each see their own until they meet.

Fruit and honey kill nothing: those, and bees whose home was broken, are kept
for the player's own devices only (`evolvedTakes.ts`). Yields go through
`recordPlayerHarvest`, so offline gathers stay local.

## What it is called

A gather, cut or catch names the species as the player knows it, or says
"Unknown species"; the closest kin is never named. See
[Discovered species](discovered-species.md).

## What lives there now

Sampled over two days from the landing, settled lineages resemble mostly
chickens (nearly all walkers, and about three in four meadow plants, which are
novel forms), then eggs and flowers on land, and fruit, chickens, fish and eggs
in the sea. Tree-kin are rare. No shark-kin or dragon-kin appeared in the sample.
