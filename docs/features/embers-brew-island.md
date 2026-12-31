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
  carry walkers. The underworld's door is only to look at.
- **The stone tablet** by the gateway carries the whole song the traveler reads there in "A Myth, A Myth", in the book's
  words (`emberIsle/tabletWords.ts`), as bobdub asked. In the later books it cracks and shatters; here it is still whole.
- **Houses you can walk into** (`emberIsle/emberHouses.ts`, drawn by `emberHouseParts.ts`): Potions of Ale with its
  counter, stools and back door; Jill's house with an upper floor; Farmer Bill's farmhouse with a porch; Sue's hut and
  her shed; the scarecrow's mansion of three floors; the barn; and Cane's cottage with its door broken in. Each stands
  where its outline is on the plan. The walls and floors underfoot come from the same numbers as the drawing. Doors
  stand open, and indoors you see through your own eyes.
- **Who lives there** (`emberIsle/emberFolk.ts`, drawn by `EmberFolkLayer.tsx`), asked for by bobdub: Jill keeps the bar,
  with Courage and Dew as guests. Dot looks out of Jill's window and Bell is by her door. The Traveler sits on the farm
  porch, and The Boy feeds the hens. Nate picks blueberries and Cliff minds the fishing stand. Hope and Magic talk
  before the mansion, and Poe and Rose walk up and down the road. Those who are dead in the story have their graves
  instead. You talk to them, and to the troll, as to any villager ([villager-talk.md](villager-talk.md)).
  They are in no roster: they do not eat, sleep, age or own anything, and only Poe and Rose walk about (on Game; on
  Light and Base everyone stands still).
- **Honey bees:** three skeps by the trail from the farm to the bar. Their bees keep the hours of the island. They are no
  colony of the bees' shared history, and give no honey.
- **What is only drawn:** the corn and pumpkin fields are outlines. The lake and the rivers, which run into the sea, are
  drawn on the ground and hold no real water. Beds, fires and jars are furniture and cannot be used.
- **Farmer Bill's chickens** are an ordinary flock (`ember-farm`), added last in `land/chickens.ts` so no other flock's
  name or place depends on it.
- **Light:** the nights are long this far south, so ten signposts carry a lantern, a lamp hangs in each lived-in house, and
  the marks show faintly.

## Ember's Throne

The throne is the dragons' roost itself, the white throne under the Magical Eye on the flat top of their mountain at
the South Pole
(`dragons.ts`, [polar-dragons.md](polar-dragons.md)). The mountain is 440 m high because the planet is small: anything
lower than about 385 m is under the horizon from the middle of the island. The gateway and the tablet stand on the
island's shore instead, about 1 km from the pole, because the dragons strike whoever comes near.

The island is worked out alike on every device; nothing is sent or stored. Wild bees do not settle on it, because their
shared history began before it was there. The land may be claimed like any other.

Distances in the story are miles (60 from the mountain to town); the plan keeps the layout, not the scale.
