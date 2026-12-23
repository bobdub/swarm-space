# The first life on land

All cell life in the Brain descends from one base cell in the ocean nurseries.
A replay of every nursery, epoch by epoch, finds the first lineage able to
leave the sea, and the shared life clock is set so that moment is
**23 December 2026, 00:00 UTC**.

| | |
|---|---|
| Found in | epoch 3,030 of 3,000 s each: 105 real days, about 736 in-game days (two game years) after the base cell |
| From | `nursery-34`, about 40,000 cell generations and 109 branchings from the base cell |
| Comes ashore | the beach nearest that nursery (first walkers pin on the mini-map) |
| Nearest known form | Chicken, 0.20 away in morphospace (only a resemblance) |

## What counts as walking on land

A lineage qualifies when all of these hold on the shore beside its nursery:

- it loses little enough water through its skin (permeability against wall);
- it is stiff enough to stand without water holding it up, more so if heavy;
- it can carry itself (locomotion of at least 0.3);
- it is a body of many cells (mass of at least 0.1), not a lone cell;
- it can feed there, and its births outrun its deaths;
- it has held a viable population in the sea for four epochs.

These limits live in `src/lib/brain/evolution/constants.ts` (`LAND_*`). Nothing
steers a lineage toward them. A different limit would pick a different walker.

## From then on

The walker founds a colony on its beach and evolves there under the same rules
of mutation, selection and speciation, with the land limits in place of the
water ones. The oceans carry on from the same epoch. Every device computes the
same walkers from the shared clock; nothing is sent or stored.

If the ocean rules change, `shore.test.ts` fails until `FIRST_WALKER` and
`LANDING_EPOCH` are recorded again.
