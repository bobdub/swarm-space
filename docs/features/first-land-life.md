# The first life on land

All cell life in the Brain descends from one base cell in the ocean nurseries.
A replay of every nursery, epoch by epoch, finds the first lineage able to
leave the sea, and the shared life clock is set so that moment is
**23 December 2026, 00:00 UTC**.

| | |
|---|---|
| Found in | epoch 3,030 of 10 minutes each: 21 real days, 147 in-game days after the base cell |
| From | `nursery-34`, about 40,000 cell generations and 109 branchings from the base cell |
| Comes ashore | the beach nearest that nursery ("First walkers" pin on the mini-map) |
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

The walker founds a colony on its beach, and over the next hours its kind
spreads to the beach nearest each other nursery, eight in all, one of them on
the village island. Every beach has its own seed, so they grow apart.

Land is faster and riskier than the sea. In long runs a beach holds about four
species at a time, a new one arises about once an hour, and a typical species
lasts about two hours; a few last most of a day. Now and then a **hard season**
strikes for one epoch: drought (leaky skins), famine (heavy bodies), hunters
(showy bodies that see poorly) or sickness (whatever is most common). If a
beach ever loses everything, the first walkers settle it again.

That was the first two days ashore. From 25 December 2026, 02:00 UTC, life
settles (next section); nothing before that moment changes.

## Becoming stable

From epoch 3,330 (`SETTLING_EPOCH`) luck, selection, branching and hard seasons
all run far slower (`LAND_PACE`, `SEA_PACE`), so a species that never becomes
stable typically lasts about 49 in-game days (7 real days).

Any species can become **stable**, in the sea, on a beach, in a meadow or on the
pond's bed. It must live well, its births outrunning its deaths, for 98 in-game
days (14 real days, `STABLE_EPOCHS`) and then hold at least 15% of its place.
From then on its largest lineage keeps its genome, its name and a refuge of a
tenth of the place, so neither luck, a hard season nor a newcomer can end it. It
still branches now and then, and a branch that moves far enough is a new species
with its own chance to become stable.

In simulation (48 worlds of each kind) most places have their first stable
species after 98 in-game days, about nine tenths of their life is stable after
300, and no stable species was ever lost. New species still appear, about one per
place in 75 to 140 in-game days.

The pond's fish become stable too: once their species has held for as long, their
fry differ far less from their parents and the species keeps its name.

## The newcomers

All land life above descends from one first walker and one first plant, so it
looks alike. In January 2027 three more kinds come ashore, from the Earth's own
sea (`newcomers.ts`):

| Kind | Lands (UTC) | What it is |
|---|---|---|
| Flowers | 2 January, 05:10 | rooted, green, flower-like |
| Sun-eaters | 10 January, 12:50 | walks, but lives on light |
| Runners | 17 January, 17:00 | fish-like in build and very fast |

On 2 January at 05:00 some sea life is cut off in tide pools beside its nursery.
A pool keeps the pace of evolution from before the settling, until a body in it
can live on land by the same limits as the first walker. The open sea is not
touched. Of 96 pools tried in simulation, these three gave the bodies least like
anything ashore. `newcomers.test.ts` searches the pools again and must find the
recorded bodies.

Each kind has eight beaches or meadows of its own, apart from all others, and
spreads between them at the usual speed over some hours. It changes fast for its
first two days ashore, as the first walkers did, then settles as described above.
Every place, species and name from before stays as it was. The map pins each
kind where it came ashore and on the village island, once it has landed there.

A device must have the new version before a landing to see it.

## Looks

Each lineage inherits sixteen looks beside its genome (`traits.ts`): number,
size and colour of eyes, body colour, spots, ears, horns, spines, snout, neck,
tail, and the length and number of legs. They mutate as genes do. On land they
matter: eyes find food and danger but cost energy, sand colours hide a body and
bright ones breed sooner, horns and spines protect but are heavy, long legs
cover ground. In the sea they only drift. No text is shown about a
creature in the world; the species you have met are listed in the Builder
panel's [Discovered tab](discovered-species.md).

The oceans carry on from the same epoch. Every device computes the
same walkers from the shared clock; the only thing sent or stored is
[what players killed](evolved-harvest.md).

If the ocean rules change, `shore.test.ts` fails until `FIRST_WALKER` and
`LANDING_EPOCH` are recorded again.
