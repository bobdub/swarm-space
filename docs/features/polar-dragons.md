# Polar dragons

Two X-Large flying dragons share a cold, icy roost at whichever geographic
pole is farthest from the shared village. On the current Earth that is the
South Pole, about 3.97 km along the surface. The requested 500 km cannot fit
on the 1.7 km-radius planet; this is the maximum of the two polar choices,
not the antipode of the village.

The roost is the Magical Eye, on the summit of the dragons' mountain, and is
also **Ember's Throne** from bobdub's story *Ember's Brew*; the map marks it by
that name. The mountain is baked into the Earth's terrain
(`dragonMountainLift`): about 270 m in radius and 90 m high, as high
as the volcano ([embers-brew-island.md](embers-brew-island.md) says why it was once 440 m).
Boats run aground on it as on any shore, and can push off again. A faceted dark
rock crowns it, its foot buried in the mountain, with a flat summit 45 m in
radius that holds two immense black monoliths, a simple white throne and a
dual-colour luminous Eye. A small rainbow inlay on the rock's front honours the
poem that inspired it. The rock uses the same profile for mesh and support. It
counts as solid ground, so the camera stays above it and out of the monoliths
behind you. Solid monument blocks have their own support and walker
confinement. The nest is to the side of the throne, leaving the open courtyard
accessible. This is a landmark, not a new teleporter, throne interaction or
egg lifecycle rule. The dragons circle above the summit and come down to the nest to sleep.

The dragons fly above the drawn air, whose shell would hide them by day, so
`DragonLayer` draws them, and the rock and Eye, after the sky. The mountain itself is the Earth's own ground.

The pole has half a year of day and half a year of night, each about 26 real days:
the Sun rises there on 14 January, sets on 9 February and rises again on 7 March 2027.
For the night the rock carries its own light, worked out once with its shape
(`bakeGlow`): faint starlight, and the Eye's gold and violet on the faces
turned to it.

Two distinct circular patrols keep the pair
near this one habitat. They roost in turn: about every 22 minutes each
dragon leaves its round, glides down to the nest, lies down with its wings folded and
legs drawn up for about nine minutes, and climbs back to the place its round has reached
(`dragonFlightAt`). Their turns are half a cycle apart, so one is always on the wing.
A sleeping dragon strikes nobody; one landing or taking off still does. An egg lies
before the middle of the nest, between the sleeper's feet and chin.

Once in the same 22 minutes each flies out over the sea to Ember's Brew, two and a half
times round above the village at about 75 m, and home again. The mountain lies under
the island's horizon, so this is when its people see the dragons: one or the other
comes about every 11 minutes. Out there they strike nobody.
 The procedural models have elongated bodies,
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
ambiance frame governor. It draws nothing beyond 1,700 m of the roost
or
in a hidden tab. One merged body, its legs and two merged wings per dragon keep
the pair to eight animal draw calls; shared resources are disposed on unmount.
Flight is an absolute-time visual patrol, not a new aerodynamic simulation.
No existing animal behavior, sailing physics or lighting is changed. One flock
of wild hens lived where the mountain now stands, and is gone. The rock and Eye
use four merged static meshes and no extra lights.

Dragon is also a cellular morphospace resemblance landmark. That coordinate
does not seed cells, attract their traits or decide their fitness.

Focused tests cover the farthest pole, population limits, fertilization
expiry, egg and hatch boundaries, long-run reconstruction, landing and sleep, roost support
and landmark registration. Real-device appearance and flight smoothness
remain to be reviewed; automated checks are not a live multi-device trial.