# UQRC sky

Checks the sky of the Brain (`src/lib/brain/gravitySky.ts`), in which gravity
alone moves the Sun, Earth, Moon and planets after the first instant.

```bash
bun experiments/uqrc-sky/run.ts [years]
```

Only `−∇Φ` acts, with `∇²Φ = ρ`, the 𝒢_mass term of `step3D`. `run.ts` checks
that law against `step3D` itself.

## Result (60 game years)

- Every orbit holds; energy stays within 2 parts in 10¹¹.
- The Earth goes round the Sun, 24,435 km out. The Sun, 1,000 times as heavy,
  stirs by 35 km at most.
- The Sun swings 23° north and south although no tilt is set. A body pulled by
  the Earth-Sun gravity circles in a plane through both, so the sky before this
  one, a Sun that stayed 23° up all year, was not a possible orbit.
- The game year stays 52.14 real days. The Moon stays 105.5 km off.
- The south pole has about half a year of Sun, then half a year of night.

## What is chosen, not derived

- The Sun weighs 1,000 Earths. The distances follow from that and from the
  periods the world keeps (year, day), at the Earth's real pull.
- The first instant, and the Earth's spin.
- The closed form `Φ = −Σ GM/r` stands in for a grid. On a 32-cell grid
  `step3D` agrees within about 2% from 6 cells out, and 16% off at 2 cells.
- Damping is left out between worlds. `uqrcPhysics.ts` has it for walkers.
