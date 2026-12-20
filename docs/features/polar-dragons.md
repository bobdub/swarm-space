# Polar dragons

Two X-Large flying dragons share a cold, icy roost at whichever geographic
pole is farthest from the shared village. On the current Earth that is the
South Pole, about 3.97 km along the surface. The requested 500 km cannot fit
on the 1.7 km-radius planet; this is the maximum of the two polar choices,
not the antipode of the village.

The roost has a 45 m-radius ice shelf, rising from the polar ocean bed to
8 m above mean sea level. Its flat top is registered with the existing
walkable-surface system, using the same plane for drawing and support.
The map marks **Dragon roost**. Two distinct circular patrols keep the pair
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
No existing animal behavior, sailing physics, terrain or lighting is changed.

Dragon is also a cellular morphospace resemblance landmark. That coordinate
does not seed cells, attract their traits or decide their fitness.

Focused tests cover the farthest pole, population limits, fertilization
expiry, egg and hatch boundaries, long-run reconstruction, roost support
and landmark registration. Real-device appearance and flight smoothness
remain to be reviewed; automated checks are not a live multi-device trial.