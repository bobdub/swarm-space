# Player buildings, roads and the Fishing Rod

Any player can raise a house, a bar or a jetty in the Brain, join them with roads, and hang art on the
outside walls. Buildings are in Builder Mode under **Buildings**; the Fishing Rod is under **Tools**.

| Item | Prefab id | Where it may stand | Cost |
| --- | --- | --- | --- |
| User House | `structure_user_house` | 6 × 6 m, wholly on your own land, in a holding of at least 12 connected blocks | Wood 36, Stone 18, Water 12, Fibre 16, Food 2, Clay 6 |
| Jetty & Boat | `structure_jetty` | A shoreline with 25 to 85% water round it and a deep enough berth, 800 m or more from any other jetty | Wood 48, Stone 8, Water 11, Fibre 16, Salt 4 |
| Blank Bar | `structure_blank_bar` | 24 × 20 m, wholly on your own land (at least 80 connected blocks), 800 m or more from any other bar | Wood 60, Stone 48, Water 19, Fibre 20, Food 4, Honey 4, Clay 12 |
| Fishing Rod | `tool_fishing_rod` | Carried | Made once from its materials and 1 Dirt (the worms), then free on that device |
| Unicycle | `ride_unicycle` | Ridden | Made once, then free on every device of the account ([unicycle.md](unicycle.md)) |

Costs, mass, curvature basin, water resistance and flammability are all derived from each item's elements
(`constituents` in `prefabHouseCatalog.ts`). `solidFraction` is the share of a building's box that is
material, so a house does not weigh as a solid block; `extraGoods` are gathered goods on top.

## Single pieces

Foundations, floors, walls, doors, windows, roofs, the Trading Stand and Lab builds go only on
your own land, edge to edge (`checkPiece` in `structureRules.ts`). A piece may lie up to 0.2 m over the line
onto free ground, so a wall can stand on your border, but not onto public land or another player's. The ghost
turns red and says why. The same check runs when you place, when you finish the build and when you move a
piece. Pieces built before this rule stay where they are; their owner can remove them, or move them onto
owned land. Tools and other carried things may be put down anywhere.

Deleting a Trading Stand loses nothing it held. Its stock, SWARM, Credits and tokens stay on the ledger, and
the next stand its owner builds, anywhere, opens with exactly what was left (`tradingStand/standVaults.ts`).
Delete two and build two, and both come back, the last one deleted first. A stand that has already been
stocked or funded keeps its own goods, so a deleted stand's stock waits for the next new one.

A Fire Pit may also go on free ground, where it lasts 3 in-game days (see [fire pits](fire-pits.md)).

## Building

Pick the building and a ghost squares itself up with the land blocks, door towards you. The turn buttons
go a quarter at a time (a jetty turns freely). If it can't stand there, the ghost says why. Place it,
walk over and hold to build. A new bar asks for its name; until it has one its sign is blank, and the
owner can rename it later. Tap your building to move, refresh or delete it.

The turn, Cancel and Place buttons stand under the joystick (`PlacementControls`), never at the ghost. A
building being moved is not drawn where it stood, or it would hide its own ghost. Its ghost goes where you
click (or drag it by touch) and waits there for Place; it does not follow the mouse.
**Cancel** closes the buttons and changes nothing.

- No building stands on the village's own bar, workshop or huts, on The Raven, on another building, on
  steep ground, or over the bees' tree. Trees, boulders and flowers under a new building are cleared.
- Land can be claimed on any dry ground on the planet (see [the land grid](land-grid.md)), so houses, bars
  and roads can go on any continent.
- Two players who were apart may each build a bar or jetty within 800 m. Everyone then keeps the older
  one. The younger is not raised, and its owner sees its ghost with a note, to move or delete it.

## Deleting, and putting back

**Delete** asks first. A deleted building or piece can be put back for 30 days, with what hung on its walls and at
no cost: press **Undo** in the notice, or open the hammer, **Options**, **Deleted buildings**. The spot must still
be free and yours. Trading Stands and Fire Pits are not kept (a stand's goods wait for your next stand).

The copy is kept on the device it was deleted on (`src/lib/world/deletedBuildings.ts`). A house or bar deleted before
copies were kept, or on another device, left only its id. The id names the spot and the time it was built, so
it is offered too if that spot is on your land. Its posts come back; its Lab pictures, a bar's name and the way it faced do not,
and if it had been moved it comes back where it was first built. A building put back keeps its id and counts as built now, so every peer takes it despite the deletion.

## Seeing inside a house

A User House is too small for the camera behind you, so from the doorway in, you see through your own eyes
(`closeUp` in `structureShape.ts` and `structureDeck.ts`). The view you had chosen comes back once you are out and the
camera behind you would be clear of the walls. The view button changes nothing in there; the overhead builder view
still opens. It is the same in anybody's house and on every world. A Blank Bar has room, so it keeps your view.

## On the Moon and the planets

Every piece, the house and the bar can be built on your own land on the Moon, Cindra, Verdane and Nivara, in the same way.
Only a jetty can't: there is no water. Portals stay on the Earth, and nothing can be dug.

- A placement off the Earth carries `world`, and its directions are in that world's own frame (`src/lib/brain/worldGround.ts`),
  which turns with its ground. Without `world` it is on the Earth, as every older record is.
- The rules look at one world at a time: bars keep their 800 m from bars of the same world, and the village counts only on the Earth.
- Pieces square up with the land blocks (`snapPieceDir`), walls on their lines. The blocks there are up to 3.25 m wide and a wall fills
  2.5 m, so beside something already built the squares are its own: what is built closes up. A piece is lifted onto what lies under it (`piecesOverlap`).
- Floors and walls hold whoever stands in that world's footing (`globeFooting`), and single pieces push walkers in the same frame.
- They travel between players on a channel of their own (`world:placement:away`), so a player on an older version doesn't see them at
  all, rather than on the Earth's ground. That player does not pass them on either.

## Outside walls

Every stretch of outside wall is a panel (`exteriorPanels`): a house has five, a bar's long walls are split
into bays. Tap one of your own to pin a post or picture with the ordinary wall composer. Panels show even
when the door is shut, and a post you stopped supporting is neither shown nor passed on.

## Pictures from the Lab

In the Lab, choose **Hang · Picture** and draw. The picture then sits in the Builder's Lab tab: pick it and
tap any wall you own (a plain wall, or a building's wall outside or inside) to hang it framed. The wall
composer also offers your pictures. A plain wall shows its picture on both faces. Tap a hung picture for **Take picture down**. Materials are paid while
drawing, so hanging is free.

The strokes, thinned to at most 900 points (`src/lib/world/labPicture.ts`), are saved in the wall's own
record, so peers see the picture with the wall and need no post or file. Inside walls (`interiorPanels`,
slots `in-…`) take pictures only, never posts. Pictures made before drawings were kept hang as a plain
panel in their material's colour.

## Roads

A road is built on land you own. Buy the land first (claim it with the Boundary Marker, or buy it from another
player), then switch the marker from **Land** to **Road** and hold on your block. Paving costs 1 SWARM a block.

- The block becomes public ground for good: anyone walks on it, nobody builds, digs or sells there, and it has
  no fence. What you paid for the land is not given back.
- A block must touch a road, more of your own land, or the ground beside a building or jetty.
- It can't be paved while it is up for sale, has something of yours built on it, or has an open hole.
- Anyone can break a road with an axe or a pick: five swings a block. The ground stays public.
- Anyone can pave public ground where a road was broken, for the same 1 SWARM, without buying it. Water, the
  village pond and the NPC village's plot can't be paved.
- Roads laid before land had to be bought first stay as they are.

Breaking and re-laying are signed `land_paving` records in the same file; the latest one for a block decides.
Turning land public is a signed `land_road` record (`landRoads.ts`) on top of the claim, which is never changed. If a buyer's
payment for the same land was already made, or is held by a block, the sale stands and the road does not. A device
on an older release goes on showing the block as private land, and can still lay a road the old way, until it updates.

## Fishing Rod

Stand near any water, the sea or the village pond, on a beach, a jetty or a deck, and press **Cast** (or F).
The float lands up to 8 m ahead; with no water that close, a long cast reaches water up to 28 m off, and
turns up to 60° towards it. It never lands under a jetty or a boat. Hook the bite and fight it
as at a boat's rod holder. Walking off, swapping tools or taking a station aboard winds the line in. In
the pond a grown fish that really lives there is caught, for everyone; fry are left to grow.

### Rods from the Lab

In the Lab, choose **Fish · Rod and reel** (or the size **Fishing rod**, under Picture), draw the rod and
press **Make rod**. It joins your Tools and Lab tabs and costs nothing more to take up. What you drew it
from decides how it fishes, shown as you draw (`src/lib/brain/sea/rodCraft.ts`):

| Material | Fish | Shark |
| --- | --- | --- |
| Gold | 6 | 10 |
| Gems | 7 | 9 |
| Stone | 3 | 6 |
| Wood | 5 | 4 |
| Fiber | 9 | 3 |
| Honey | 8 | 1 |
| Water | 1 | 1 |

A mix averages its materials by share, and a rod needs 12 units for its full strength. A higher fish rating
brings bites sooner and widens the gold zone. A higher shark rating draws sharks from farther away (20 to
46 m, twice as far on a shark rod), widens the zone, slows the marker, wins back more line with each strike and forgives more misses
(1 to 4). The rod keeps its materials (`Tool.rod`), and every device works the ratings out from them.

A rod with a higher shark rating than fish rating is a **shark rod** (gold, gems or stone alone make one).
Its big hook puts fish off: they take 20 times as long to bite, so few do. Its bait draws sharks from twice as
far, up to 110 m, and it always shows the way to the nearest shark.

With a Lab rod in hand sharks are never a matter of luck: see [fishing for sharks](boats.md).

A rack of rods stands on the village side of the pond. Hold **Borrow a rod** beside it to fish without
making one. A borrowed rod goes back to the rack when you put it down or walk about 20 m from the pond,
and whatever you were carrying returns to your hand.

The scarecrow that stood on the pond's bank, and the name **Well of Souls** that the pond had for a while, are now
on the island of Ember's Brew (`embers-brew-island.md`).

## Where it lives

| Part | File |
| --- | --- |
| Walls, door, panels | `src/lib/world/structureShape.ts` |
| Frame, snapping, ground fit | `src/lib/world/structureFrame.ts` |
| Floor and walls for physics | `src/lib/world/structureDeck.ts` |
| Placement rules | `src/lib/world/structureRules.ts`, `standingStructures.ts` |
| Drawing | `src/components/world/StructureView.tsx`, `StructurePlacement.tsx`, `StructureGhost.tsx` |
| Jetty berths and boats | `src/lib/brain/sea/berths.ts`, `fleet.ts` |
| Roads | `src/lib/world/roads.ts`, `src/lib/world/landRoads.ts`, `src/components/world/RoadsLayer.tsx` |
| Rod | `src/lib/brain/sea/handRod.ts`, `src/lib/world/craftedTools.ts` |
| Scarecrow on Ember's Brew | `src/lib/brain/nature/scarecrowSite.ts`, `src/components/brain/nature/Scarecrow.tsx` |
| Rack by the pond | `src/lib/brain/nature/pondRods.ts`, `src/components/brain/nature/PondRodRack.tsx` |
