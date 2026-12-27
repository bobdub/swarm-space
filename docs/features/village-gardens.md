# Village gardens

Every villager in the NPC village grows vegetables behind its own home.

## What you see

- **Flowers** in a small bed on each side of the door.
- **Vegetables** in a half-circle bed behind the house: cabbages, carrots, corn
  or pumpkins. Each day's planting is a new pick.
- **A wooden crate** against the wall, between the flowers and the vegetables. It
  holds what was picked: it fills during the picking and empties meal by meal
  until the next one.
- A garden is laid when its home is finished, so a newborn's comes with its hut.

## A day in the garden

A village day is about 3 hours 26 minutes of real time.

1. Once a day the villager walks round behind its home. About half the village
   goes first thing; the rest go after their first job.
2. It picks the ripe bed bare, plant by plant, in about 4 real minutes. Each
   piece of work (one every 6 seconds) puts 1 food in its stores.
3. It plants the next crop and tends it for the rest of the visit.
4. The crop is ripe about 2 real hours later, and stands until the next picking.

Villagers still hunt and fish when they are hungry later in the day. Garden food
counts like any other: it is what they eat, and it counts toward having children.

## How it stays the same for everyone

What is planted, how tall it is, how much is picked and what is left in the
crate are worked out from the
villager's name, personality and the shared clock (`gardenAt` and `harvestAt` in
`src/lib/brain/npc/villageGarden.ts`). Nothing is sent between devices. The food
in a villager's stores is counted per device, as before, together with what it
hunts and fishes, and never changes how the bed or the crate looks. Gardening earns labour credit like other village work.

| What | Where |
|---|---|
| Growing, picking, crops | `src/lib/brain/npc/villageGarden.ts` |
| When a villager gardens | `src/lib/brain/npc/villageNeeds.ts` |
| Bed sizes and where the villager stands | `villageHomeShape.ts`, `villageHomeSlots.ts` |
| Food picked | `gardenWork` in `src/lib/world/wetWork.ts` |
| Drawing | `src/components/brain/npc/HomeGarden.tsx` |
