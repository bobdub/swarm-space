# Polar dragons

Two X-Large flying dragons share a cold, icy roost at whichever geographic
pole is farthest from the shared village. On the current Earth that is the
South Pole, about 3.97 km along the surface. The requested 500 km cannot fit
on the 1.7 km-radius planet; this is the maximum of the two polar choices,
not the antipode of the village.

The Magical Eye replaces the plain ice shelf at the same South Pole
location. Its faceted mountain begins 36 m below mean sea level (under
the ocean bed), reaches a 45 m-radius summit 32 m above the sea and holds
two immense black monoliths, a simple white throne and a dual-colour
luminous Eye. A small rainbow inlay honours the poem that inspired it.
The summit and polygonal slopes use the same profile for mesh and support;
the mountain is only walkable above the current swim floor. Solid
monument blocks have their own support and walker confinement. The nest
is to the side of the throne, leaving the open courtyard accessible.
The map marks **Magical Eye (Dragon roost)**. This is a landmark, not a
new teleporter, throne interaction, flight or egg lifecycle rule. Boats run
aground on the rock as on any shore, and can push off again; swim or step
ashore from there and walk up. The rock counts as solid ground, so the camera
stays above it on the way down and out of the monoliths behind you.

The Earth has no seasons: the Sun stays 23° below the horizon here, so it is
always night at the South Pole. The stone therefore carries its own light,
worked out once with its shape (`bakeGlow`): faint starlight, and the Eye's
gold and violet on the faces turned to it.

Two distinct circular patrols keep the pair
near this one habitat. The procedural models have elongated bodies,
horns, claws, tapered tails and ribbed, scalloped wings, with a 36 m span.
These are detailed procedural stand-ins, not photorealistic imported models.
They are ambient wildlife: no combat, capture, riding or harvesting was added.

## Life and eggs

- At most two dragons live on Earth. There are exactly two identity slots.
- Both start as adults on December 20, 2026, UTC, aged 80 and 1 game years.
- A sole survivor can retain fertilization for 100 game years. While two
  are alive it is renewed; this is a fictional dragon rule, not a claim
  about real animal biology.
- An egg is laid only when one dragon remains, at most one egg at a time.
  It hatches only during that one-survivor interval, returning the count to two.
- Implementation defaults not specified by the owner: natural lifespan
  160 game years, laying one game day after a death, incubation 30 game
  days, and growth to adult size over three game years. The first pair
  is adult-size from the start. Staggered natural aging keeps a survivor
  present; no event starts a third slot.
- Game years use the existing Earth constants (365 days, seven game days
  per real day). These are deliberately long lives, not rapid spawning.

Every device reconstructs the same two slots in constant time from the
Earth pose clock, including after refresh or a long absence. Without a
network tick, the existing clock falls back to the device clock. There are
no routine dragon messages, ledger entries, local saves or Infinity training.
Device health never changes births or ancestry.

## Rendering and boundaries

The layer is inside the memoized world layers and uses the existing
ambiance frame governor. It draws nothing beyond 750 m of the roost or
in a hidden tab. One merged body and two merged wings per dragon keep
the pair to six animal draw calls; shared resources are disposed on unmount.
Flight is an absolute-time visual patrol, not a new aerodynamic simulation.
No existing animal behavior, global terrain or lighting is changed. The mountain and Eye use four merged static meshes and no extra lights.

Dragon is also a cellular morphospace resemblance landmark. That coordinate
does not seed cells, attract their traits or decide their fitness.

Focused tests cover the farthest pole, population limits, fertilization
expiry, egg and hatch boundaries, long-run reconstruction, roost support
and landmark registration. Real-device appearance and flight smoothness
remain to be reviewed; automated checks are not a live multi-device trial.