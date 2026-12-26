# The first plants and mushrooms

The same replay that found the [first walker](first-land-life.md) was run for
life that stays where it takes hold. Nothing steers a lineage toward it.

| | |
|---|---|
| First plant | epoch 734, from `nursery-89`: 7 December 2026, 01:20 UTC, 16 days before the first walker |
| What it lives on | mostly what is dissolved in the ground, and light; little by absorbing others |
| First mushroom | epoch 821, in a meadow: about 14 and a half hours after the first plant, and descended from it |

So the first rooted life was a plant, not a mushroom.

## What counts

A rooted lineage must keep its water in, stand in air, be a body of many cells,
feed and out-breed its deaths, exactly as a walker must. The one difference is
that it is **too slow to walk** (locomotion under 0.3). A **mushroom** is a
rooted lineage that absorbs more of its food than it makes. The soil holds some
litter for such feeders (`LITTER`), a judgement; the first plant is the same
with none.

## In the Brain

Eight meadows lie on the grass behind the beaches, one on the village island.
The mini-map pins the first and the village one (🌱). Each has its own seed, so
some have turned mostly to mushrooms and others stay leafy. The land's quick
turnover and hard seasons apply; hunters are grazers here, and thorns help.

Leaves grow as far as a body makes its food and a cap as far as it absorbs it.
Height, spread, thorns, spots and colours are inherited. No text is shown. Each
10 minutes a meadow is founded again from its lineages: a lineage's own plants
keep their places, and their scattered young do not.

## In the village pond

The same first plant also took hold on the bed of the village pond, 1 epoch per
100 m on from the village island's meadow, and has evolved there since
(`getPondBed` in `shore.ts`, `env.wet`). Water changes three things:

- nothing dries out or needs to hold itself up, and drought never comes;
- buoyant bodies gain by the light nearer the surface (`liftOf`);
- the pond's fish eat most of what dies (`POND_LEFTOVERS`), so there is little
  for mushrooms to live on. They still arise now and then.

They are drawn as water plants, never as meadow flowers or mushrooms
(`pondHabit.ts`, `pondPlants.ts`). Where a plant stands decides which:

| | |
|---|---|
| Cattail | in the shallows, up to 1.25 m of water: strap leaves and brown heads above the surface |
| Water lily | two in three of the plants in deeper water: notched pads on the surface and a bloom in the plant's inherited colour |
| Waterweed | the rest, and everything that absorbs its food: ribbons that sway under water |

They are gathered like any evolved plant, with a Bucket, Axe or Knife by their
nearest kin. One that most resembles a fish can only be watched, so a line in
the pond is always for its fish. They are drawn within 45 m of the pond. The
pond's fish and their bloodline are untouched.

If the ocean rules change, `meadow.test.ts` fails until the results are
recorded again.
