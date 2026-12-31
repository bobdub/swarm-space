# The land grid

Land is claimed in 2.5 m blocks on any dry ground on the Earth, and anywhere on the Moon, Cindra, Verdane and Nivara. `src/lib/world/landGrid.ts` is the only
place that turns ground into block numbers and back.

A flat sheet can't wrap a ball, so the planet is cut into twelve faces like a dodecahedron, each with its
own flat sheet. Every block stays close to square: a side is between 2.5 m and about 3.2 m on the ground.

- **Face 0** is the village's and is the sheet land was always claimed on. Older claims keep their blocks,
  numbers and signatures.
- **Faces 1 to 11** use `cx` numbers 2,000 further along each (`FACE_SPAN_CELLS`), so a claim, a road and a
  plot are the same records as before.
- **Far out on the old sheet.** It used to run past where face 0 ends now, about 940 m from the village.
  A claim held out there keeps its ground unless a block on the new face over the same spot was claimed first.
- **Joins.** Two faces meet at an angle, so blocks along a join are cut short by it. Land and roads carry on
  across: `blocksAcrossJoin` finds the blocks that touch, which counts for the twelve connected blocks of a
  house, for roads and for fences.

## The Moon and the planets

They are cut into twelve faces each in the same way, numbered on from the Earth's (`LAND_WORLDS`): the Moon has faces 12
to 23, Cindra 24 to 35, Verdane 36 to 47 and Nivara 48 to 59. The block number alone says which world a claim is on, so
claims, signatures, fences, signs and roads are the same records as at home. What a block costs there is in [real estate](real-estate.md).

- Their sheets lie on the bare sphere, not on the terrain: crater walls and cliffs are too steep to number blocks by.
  The first face of each looks north. A fence's sign hangs on the side nearest that pole.
- Directions and points of a block are in its own world's frame. `landUnder` says which world a point of the scene is
  over, and `gridToWorldPoint` takes a block out into the scene.
- They have no water, so every block can be owned.
- The ground map of each world draws its land and, zoomed in, the lines between blocks (`blockLines` in `src/lib/brain/groundMap.ts`).
- The space map shows a flag on each piece of your land, with the distance to the nearest. When the nearest is off the map, its flag is pinned to the edge, or beside the pin of its own world when both lie the same way.
- You can [build there](player-buildings.md#on-the-moon-and-the-planets) on your own land, and [reshape its ground](terraforming.md).
- Land there is marked with boulders instead of a picket fence, with the same ways in and the owner's name on a slab.

## Known boundaries

- A player on a version from before this sees nobody's land on the Moon and the planets, and does not pass it on.

- A player still on an older version sees claims on the new faces in the wrong place, or not at all, until
  they update.
- The village pond is public land (`src/lib/world/pondLand.ts`): walk, fish and scoop water there, but nobody claims,
  digs or builds on it. A road can run up to it. Your own pieces already there can still be moved or removed.
- The NPC village has a plot of its own (`src/lib/world/villageLand.ts`), fenced and signed: walk through it, but
  nobody claims, paves, digs or builds there. Land somebody claimed there before the village moved stays theirs.
- Block numbers no ground has are refused like water (`blockExists`), here and from peers.
- Ordinary builder pieces snap to the grid drawn round the player, which away from the village does not line
  up with the land blocks. Houses and bars do line up, and off the Earth everything does.
