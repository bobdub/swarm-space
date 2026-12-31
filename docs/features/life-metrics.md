# Life metrics: Health, Hunger and Stamina

The player's body in the Brain is a vector in `[0, 1000]³`, starting full:

```
u(t) = (H, N, S) = (Health, Hunger, Stamina),   u(0) = (1000, 1000, 1000)
u(t+1) = u(t) + O_UQRC(u) + Σ_μ D_μ u + L_damage
```

Code: `src/lib/brain/life/` (pure model `lifeMetrics.ts`, device store `lifeStore.ts`, dragon checks `lifeHazards.ts`) and `src/components/brain/life/` (scene driver, ghost tint, Brain Bar, Life & Biology card, Eat button).

## Drift (D)

| Metric | Drains | Rate | Refills |
|---|---|---|---|
| Hunger | always, while in the Brain | 1000 over 3 in-game days = 3 × `GAME_DAY_SECONDS` ≈ 37 029 s ≈ 0.027 /s | food |
| Stamina | only while `isSwimmingAt` (deep water, not on a deck) | 1000 over the swim range: 25 km = 0.04 /m | full in 10 min out of deep water |

Only *active presence* counts: the driver steps in the Canvas frame loop, a hidden tab draws no frames, and one step covers at most 2 s, so time away from the Brain never empties anyone's belly.

### Endurance

Lifetime metres swum (saved with the rest of the state) widen the range:

| Lifetime swum | Range | Drain |
|---|---|---|
| 0 km | 25 km | 0.040 /m |
| 25 km | 30 km | 0.033 /m |
| 100 km | 40 km | 0.025 /m |
| 250 km | 50 km | 0.020 /m (the 50% cap) |

## Coupling (O_UQRC)

- Hunger at 0 erodes Health at 0.5 /s (only for the seconds actually spent at 0).
- Stamina at 0 in deep water erodes Health at 5 /s (minor drowning) until the swimmer reaches a hull, a jetty or the shallows.
- The cold of Nivara erodes Health at 1.1 /s (`COLD_SECONDS`: 15 minutes from full) for as long as you are outside The Raven there. Her own floor, ramp included, is out of the cold; a building is not. You are told on stepping out how long you can last, and again when Health is low.

## Damage (L_damage)

- Shark bite: −200 Health, on top of the existing 2 m shove and Food theft (`SeaLifeLayer`). Sharks ignore ghosts.
- Polar dragon: −350 Health for a wing buffet (within half the wingspan + 4 m of its body) or breath (standing within 18 m of the point under it). Each dragon then leaves you alone for 20 s. Dragon flight is already a pure function of the shared clock, so this check needs nothing from the network.
- The volcano: falling down the vent into the magma, or through to the core, takes all Health at once (`volcanoFall.ts`). A ghost who falls in is only carried back to the village.
- The lava on Cindra: standing in a glowing crack takes all Health at once, and you wake as a ghost in the village pub, by the tavern door. A ghost who steps in it is only carried back. A jump clears a crack, and a floor built over one is safe. `src/lib/brain/cindraLava.ts` works out where the lava is with the same noise the shader draws it with.
- Falls on Verdane: coming down faster than 6 m/s costs 9 Health for each (m/s)² over that (`fallDamage`), up to 200 for running off one of its cliffs, about 350 for leaping off, and everything from 23 m. A plain jump is safe. Feet no longer follow ground steeper than `VERDANE_CLIFF` (about 35 degrees), so running over a cliff's edge is a fall; going down it slowly, or by a gentler slope, is not. Other worlds have no such falls.
- Home-guarding villagers: **not built yet.** Players cannot attack villagers today, so there is nothing for them to defend against.

## Food

Eat from the Gathered tab's **Eat** button. Each food fills Hunger and heals Health by the same points (`FOOD_POINTS`), so food is how a hurt player heals. Raw chicken and shark must be cooked first.

| Food | Hunger and Health |
|---|---|
| Fruit | +60 |
| Raw Egg | +80 |
| Raw Fish | +100 |
| Honey | +120 |
| Fried Egg | +250 |
| Grilled Fish | +400 |
| Roast Chicken | +550 |
| Shark Steak | +800 |

Eating with Hunger and Health both full is refused and spends nothing. Sushi is not in the game yet; when it lands it only needs an entry in `MEAL_HUNGER`.

## Death, ghost and rebirth

1. Health reaches 0 (starvation, drowning, shark, dragon, volcano, Cindra's lava, Nivara's cold, a fall on Verdane, or The Raven run out of air, power or heat). Aboard The Raven under way the ghost stays on the ship instead of going to the village (`docs/features/the-raven.md`).
2. The body is carried to the village circle (`spawnNearSharedVillage`), or into the pub from the planets' own dangers (lava, cold and falls: `leadsToPub`, `carryToPub`), `u = (0, 0, 0)`, `ghost: true`.
3. The avatar is drawn spectral: opacity 0.45, cyan-to-violet glow (`GhostTint`).
4. Tool and weapon swings and building are refused (`applyToolToTarget`, build staging, `PendingBuildsLayer`). Gather tools on nature still work, so fruit and honey can be foraged with the Wooden Bucket (a free starter tool a ghost can still take in hand), and the pond's rod rack lends to ghosts too.
5. Eating **any** harvested food (fruit, honey, fish, eggs or a meal) resets `u` to full and clears the ghost.
6. The village bar always has a free meal for a ghost (`GHOST_BAR_MEAL`, in `BarMenuPanel`): no payment, no bar tab, no mesh needed. Fruit may be green and the hive empty, so this is the way back that never runs out. Every ghost message says so (`GHOST_WAY_BACK`).

There is no permanent death and no time limit on being a ghost.

## Where to see it

- **Brain Bar:** three thin stacked meters under the Brain status readout. Ruby `#ef4444` Health, amber `#f59e0b` Hunger, azure `#06b6d4` Stamina (dim when full on land, pulsing while swimming). A ghost sees one spectral line.
- **Settings → Account → Life & Biology** and **Builder → Options:** exact points, time until starving, swim distance left, total swum, endurance tier and the next one, times fallen.

## Storage and the network

State lives in `localStorage` under `brain-life-v1:<userId>`, and like the bag it goes on wherever you sign in: your own devices pass it to each other, and a death on one is a death on all. Nothing is written to the ledger or engraved, and Health, Hunger and Stamina are never sent to anyone else. The room presence carries one flag, `ghost`, sent as soon as you die or are reborn, so everyone in the room sees your ghost form and you see theirs.
