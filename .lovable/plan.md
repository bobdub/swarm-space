# Digging: your own land, real holes, and depth stages

## How I read your points
- **Salt:** beach sand is washed back by the tide, so salt digging needs no land and leaves no lasting hole.
- **Old holes:** holes that are not on claimed land are removed.
- **Depth stages:** planned here as Phase 2, built after Phase 1.

## Phase 1: fix digging

### 1. Dig only on your own land
- Digging, gold included, and filling holes work only on land you have claimed.
- The whole hole, edge included, must be inside your land.
- Unclaimed ground, roads, the pond and other players' land refuse, and tell you to claim the block with the Boundary Marker.
- Chopping trees, breaking rocks and building stay as they are now.

### 2. Salt and the tide
- Anyone can scoop salt with a shovel on beach sand, as now.
- Each scoop leaves a small shallow mark, and the next high tide smooths it away (about every 1.7 real hours).
- The tide only rises about 0.3 m, so higher up the beach the sand smooths over at the same moment without getting wet.

### 3. Remove old holes on unowned land
- Holes on unclaimed ground, roads, the pond or the beach are removed when the world next loads.
- Holes on claimed land stay.
- Nothing is removed if your land records have not loaded.
- Dirt, Clay and Gold you already gathered stay in your bag.

### 4. Make the holes real
- The ground is cut open so you can see down through the layers.
- The flat ring around each hole is removed, and the edge sits at true ground height.
- You can step into a hole and stand on its floor.
- One dig is 3.4 m deep, twice your height, so a **Climb out** button appears when you are inside.

Holes are saved on your own device, so other players still see solid ground there, as today. Villagers also keep walking over them.

## Phase 2: depth stages

| Stage | Depth | Tool |
|---|---|---|
| Top layer (untouched ground) | the first dig | Shovel or bucket |
| Small hole | after that, down to about 408 m | Shovel |
| Near the gold | about 408 m down to the bottom of the gold | Pick-axe |

- About 408 m is where the Stone Shovel already stops today, one layer above the gold (about 545 m).
- The Stone Pick digs the layer above the gold. The gold itself still needs the Prospector's Pick.
- A bucket still takes water when water is in reach, and digs only on dry ground.
- The wrong tool tells you which tool to use.
- Reaching gold takes about 80 to 160 digs. This stays as it is unless you want gold closer to the surface.

## Technical details
- New fail-closed dig check in `src/lib/world/landPermissions.ts` (missing player, missing position, unclaimed, commons or foreign land all refuse). Used by `digShell`, `fillPitWithDirt` and `groundInFrontTarget` in `toolActions.ts`.
- A pure sweep in `carvedCellsStore.ts` that drops pits outside private claims, run only after the land claim store has loaded.
- Pit depth applies to the player's floor only. `groundElevationAt` stays unchanged, because terrain, water, beach, map and villagers read it. Pit walls hold the player in, as the volcano shaft does, and the camera stays inside the shaft. Holes stay dry below sea level.
- `EarthBody.tsx` cuts the nearest open pits out of the ground (a fixed-size list, the same way the pond is cut). `CarvedCellsLayer.tsx` loses the ring and seats pits at the drawn ground height.
- Salt scoop marks are local and unsaved, cleared at the next high water from the shared tide.
- Automated tests for the dig check, the sweep, the pit floor and climbing out, plus an update to the digging rule in `AGENTS.md`. You confirm the look and feel in the Brain.
