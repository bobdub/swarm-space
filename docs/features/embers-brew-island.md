# Ember's Brew island

The village of *Ember's Brew* (MindsGaming, Wattpad) traced on an island of its own in the Brain, close to the
polar dragons' roost. bobdub asked for a separate island for the village, very close to the dragons
(30 December 2026).

- **Where:** its middle is 450 m from the South Pole and the island is about 380 m across, in the widest open water
  round the pole. Its nearest shore is outside the dragons' patrol, so they fly in view and harm nobody on it.
- **Ground:** registered in `earth.ts` like the shared village's island, so the terrain, the map and walking all read
  it. The polar ice is thawed round it: the code asks `polarIce.ts`, and the Earth shader thaws the same circle
  (`EMBER_THAW_GLSL`). Trees, flowers and grass grow there by the ordinary wild rules, off the roads.
- **Plan:** `emberIsle/emberIslePlan.ts` holds each place, road and stream in the units of the story's map, with the
  dragon's mountain at the top, nearest the roost. Change a place there and its mark, signpost and clear ground move.
- **What is drawn:** `EmberIsleLayer.tsx` marks the roads, streams, fields and the outlines of buildings on the
  ground, and puts a named signpost at each place. It is a tracing: no
  buildings, no raised mountain, no real water in
  the lake or streams yet.
- **Scarecrow:** moved here from the bank of the village pond (bobdub asked, 31 December 2026). It stands by the
  well and watches the pumpkin patch. That well is the story's **Well of Souls**, so the pond no longer has the name.
- **Light:** the Brain's Sun stands north of the equator all year, so it never rises on the island or the dragons'
  roost. Eight signposts carry a lantern, and the marks on the ground show faintly in the dark.
- **Map:** one pin, "Ember's Brew".

The island is worked out alike on every device; nothing is sent or stored. Bees do not settle on it, because their
shared history began before it was there. The land may be claimed like any other.

Distances in the story are miles (60 from the mountain to town); the plan keeps the layout, not the scale.
