# The villagers' bodies

The villagers have faces, hair, clothes, hands with fingers and feet with toes. How much of
that is drawn follows Options → Performance:

| Pick | What is drawn |
| --- | --- |
| **Light** | The six plain shapes in one colour, with a short pulse when a villager eats, drinks or works. |
| **Base** | The detailed body, standing still, turned the way the villager last walked. Nothing runs per frame. |
| **Game** | The same body, moving. |

## In Game

- **Walking** is worked out from how fast the villager really goes and how long its legs are.
  A foot on the ground stays where it was put, the heel lands first and the toes push off,
  knees and hips bend to reach, and each arm swings with the leg across from it. Slow is a
  walk; faster, both feet leave the ground and it runs.
- **At work** it chops with an axe, casts and waits with a rod, bends to pick, scoops water
  with its hands, and works at the bench. It turns to what it works at.
- **Out in the evening** it sits on its stool, lifts its glass to its mouth, wipes the counter
  when it keeps the bar, and plays the machines upstairs.
- **At rest** it breathes, blinks, and turns its head to a villager who comes near. It sits
  asleep by its hearth with its eyes shut.

## Who looks like what

Looks come from the villager's name, personality, age and body chemistry, so everybody sees
the same Aria. Curious villagers have larger heads and eyes, warm ones broader trunks, bold
ones stronger limbs. A child born in the village starts just over half an adult's height,
with a large head, and is grown at six of its years; hair greys late in life. The founders
arrived as adults. Ages are counted on each device, so a child's size can differ a little
from one player to the next.

## How it works

| Part | Where |
| --- | --- |
| Proportions, face and colours from chemistry, personality and age | `src/lib/brain/npc/rig/bodyPlan.ts` |
| Stride, bob and feet from leg length, mass and speed | `src/lib/brain/npc/rig/gait.ts` |
| What each act does with hands, hips and feet | `src/lib/brain/npc/rig/acts.ts` |
| The turn of every joint | `src/lib/brain/npc/rig/pose.ts` |
| Gliding between the village's eight beats a second | `src/lib/brain/npc/rig/motion.ts` |
| Which act, seat and direction the routine means | `src/lib/brain/npc/rig/villagerAct.ts` |
| The mesh, and drawing it | `src/components/brain/npc/villagerGeometry.ts`, `VillagerRig.tsx` |

A body is one mesh and one draw call, hung on the villager's core block. The six physics
blocks are the same in every pick. Everything here only draws: where a villager is and what
it does stay with the shared routine, and nothing is sent.

The walking code knows no humans. It reads a list of limbs with lengths, joint limits, mass
and a place in the stride, so a body with longer legs strides wider and one with four legs
walks on four. Evolved creatures do not use it yet.
