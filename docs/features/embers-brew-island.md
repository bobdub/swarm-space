# Ember's Brew island

The village of *Ember's Brew* (MindsGaming, Wattpad) traced on an island of its own in the Brain, across the water
from the dragons' mountain. bobdub asked for a separate island for the village, very close to the dragons, with
sunrises and the mountain in sight (31 December 2026).

- **Where:** its middle is 1.2 km from the South Pole and the island is about 380 m across. Nearer than about 1 km the
  Sun never clears the horizon. Here it is up for about a fifth of each game day and stays low, so sunrise and sunset
  are long.
- **Ground:** registered in `earth.ts` like the shared village's island, so the terrain, the map and walking all read
  it. The Earth shader fades to polar ice from about here, and thaws a circle round the island (`EMBER_THAW_GLSL`).
  Trees, flowers and grass grow by the ordinary wild rules, off the roads.
- **Plan:** `emberIsle/emberIslePlan.ts` holds each place, road, stream, bridge and thing in the units of the story's
  map, its top towards the mountain. Change one there and its mark, signpost and clear ground move with it.
- **What stands there** (`emberIsleProps.ts`): the scarecrow by the Well of Souls (moved from the home pond), five
  graves, Cane's big tree, Frog's Bridge with the one-eyed troll under it and the way into the underworld beside it,
  Toad's Bridge, the fishing stand by the lake, and the gateway to Ember's Throne with its stone tablet. The bridges
  carry walkers. The troll and the underworld's door are only to look at.
- **What is only traced:** the houses, the scarecrow's mansion, the bar and the fields are outlines. The lake and the
  rivers, which run into the sea, are drawn on the ground and hold no real water.
- **Farmer Bill's chickens** are an ordinary flock (`ember-farm`), added last in `land/chickens.ts` so no other flock's
  name or place depends on it.
- **Light:** the nights are long this far south, so ten signposts carry a lantern and the marks show faintly.

## Ember's Throne

The throne is the dragons' roost itself, the white throne under the Magical Eye on the flat top of their mountain at
the South Pole
(`dragons.ts`, [polar-dragons.md](polar-dragons.md)). The mountain is 440 m high because the planet is small: anything
lower than about 385 m is under the horizon from the middle of the island. The gateway and the tablet stand on the
island's shore instead, about 1 km from the pole, because the dragons strike whoever comes near.

The island is worked out alike on every device; nothing is sent or stored. Bees do not settle on it, because their
shared history began before it was there. The land may be claimed like any other.

Distances in the story are miles (60 from the mountain to town); the plan keeps the layout, not the scale.
