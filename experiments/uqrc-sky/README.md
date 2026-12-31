# UQRC sky

What the sky does when the field's own gravity moves the Sun, Earth, Moon and
planets, instead of clock formulas. The live world does not use any of this.

```bash
bun run experiments/uqrc-sky/run.ts [years] [split each step by]
```

`sky.ts` starts from today's sky at the shared epoch: each body in the same
direction, heading the same way. After that only `−∇Φ` acts, with `∇²Φ = ρ`,
the 𝒢_mass term of `step3D`. `run.ts` checks that law against `step3D` itself.

## Result (200 game years)

- Every orbit holds; energy stays within 1 part in 10¹².
- The Sun swings 23° north and south although no tilt is set. A body pulled by
  the Earth-Sun gravity circles in a plane through both, so the live sky, a Sun
  that stays 23° up all year, is not a possible orbit.
- The game year stays 52.14 real days, new Moon to new Moon 27.98 game days.
- The south pole has about half a year of Sun, then half a year of night.
- Bun and Node, which run different JavaScript engines, end on identical bits.
- At the live world's distances the Moon is torn away in seconds.

## What is chosen, not derived

- The Sun weighs 1,000 Earths. The distances follow from that and from the
  periods the world already keeps (year, month), at the Earth's real pull.
- The first instant, and the Earth's spin.
- The closed form `Φ = −Σ GM/r` stands in for a grid. On a 32-cell grid
  `step3D` agrees within about 2% from 6 cells out, and 16% off at 2 cells.
- Damping is left out between worlds. `uqrcPhysics.ts` has it for walkers.

## Not covered

- Earth's 6-hour path round the galactic core. It does not fit these distances.
- Drawing bodies this far away, and the Raven's flights to them.
