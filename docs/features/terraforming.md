# Terraforming

On the Moon, Cindra, Verdane and Nivara you can reshape the ground of land you own. (On the Earth you dig holes instead.)

- **Dig** with a shovel or a pick: the block in front of you goes down half a metre and gives 1 Dirt.
- **Raise** with a shovel: it goes up half a metre for 1 Dirt.
- **Level** with a shovel: it becomes level with the ground you stand on, for as much Dirt as that takes or gives.

- **Mine**: dig on below 6 m. See below.

A line shows which block you are about to work: green where you may, red where you can't. Press anyway and it says why. A block goes
at most 6 m above its natural ground, and Level takes it no more than 6 m below. Walk into a pit and you go down to its floor.
Its walls hold you there, as in a hole on the Earth, until you press **Climb out**. On Verdane a fall into a deep one hurts, as every fall there does.

## Mining

The layers are the Earth's, at the same depths and with the same tools (`digStrata.ts`). Below 6 m a swing goes down 3 m, or to
the end of the layer.

| Depth | Layer | Tool | Moon | Cindra | Verdane | Nivara | From one whole block |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 to 10 m | Soil, dirt | Shovel or pick | Dirt | Dirt | Dirt | Dirt | 20 |
| 10 to 20 m | Mixed earth | Shovel or pick | Clay | Clay | Clay | Clay | 4 |
| 20 to 36 m | Bedrock | Pick | – | – | – | – | 0 |
| 36 to 40 m, 43 to 52 m | Seams | Pick | – | Obsidian | Copper | Ice crystals | 5 |
| 52 to 66 m | Vein | Prospector's Pick | Gold | Fire gems | Jade | Silver | 5 |
| 66 m | Diamond | – | the bottom | the bottom | the bottom | the bottom | |

- Untouched ground gives its minerals **once**. The record keeps the deepest a block was ever dug (`dug`). Earth put back above
  that is Dirt, whoever owns the block by then.
- The minerals go in the bag as goods and trade at the [Trading Stand](village-stand.md). `planetMinerals.ts` says which is where.

## Rules

- **Only the owner.** The land must be claimed, private and yours. Its edges stay where they are against anybody else's
  land and unclaimed ground, so your digging never moves a neighbour's land. Your own reshaped blocks join up: give them
  one height and they make one level field.
- **Not under a building**, nor within 20 m of The Raven.
- **Not the banks of a life pool**, nor within 60 m of a pole, nor where two faces of the [land grid](land-grid.md) meet.
- **Cindra's lava stays.** A crack runs where it always ran, at the bottom of a pit or over the top of raised land, and it still burns.
- Land that is sold keeps its shape. Land that becomes a road goes back to its natural ground.

## How it works

- `src/lib/world/terraform.ts` keeps one signed record a block, the height of its middle, on the channel `land:shape`. A peer keeps
  it only when the block's claim is the signer's. The newest wins, and `height: null` is natural ground.
- `Globe.reshape` (`src/lib/brain/globe.ts`) lays it over the world's mesh. A cell with reshaped ground in it is cut into triangles
  of about a third of a metre, and those are both drawn (`ShapedGround.tsx`) and stood on. `groundAt` is the ground as it is now, `naturalAt` as it was made.
- `src/lib/world/groundWalls.ts` keeps a walker in a pit. A side of a dug block is a wall when the ground beyond it is more than 0.6 m
  higher, so blocks dug to about one depth are open to each other and a stair of blocks can be walked. In a wide pit the
  button shows beside a wall. The physics is handed it (`setShapedWalls`), for this device's player only.
- `terraformActions.ts` holds the tools and the rules above. Dirt put into the ground comes back out to the bag it was spent from (`groundFill.ts`), so offline Dirt stays offline. Dirt is counted from the block's natural height, so no order of
  digging and filling makes any out of nothing.

## Known boundaries

- A player on a version from before this sees the natural ground, and walks on it.
- Each device keeps at most 3,000 reshaped blocks.
