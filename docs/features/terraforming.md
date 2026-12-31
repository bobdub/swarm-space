# Terraforming

On the Moon, Cindra, Verdane and Nivara you can reshape the ground of land you own. (On the Earth you dig holes instead.)

- **Dig** with a shovel or a pick: the block in front of you goes down half a metre and gives 1 Dirt.
- **Raise** with a shovel: it goes up half a metre for 1 Dirt.
- **Level** with a shovel: it becomes level with the ground you stand on, for as much Dirt as that takes or gives.

A line shows which block you are about to work: green where you may, red where you can't. Press anyway and it says why. A block goes
at most 6 m below or above its natural ground. The walls of a pit can be walked up, so nobody gets stuck.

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
  of half a metre, and those are both drawn (`ShapedGround.tsx`) and stood on. `groundAt` is the ground as it is now, `naturalAt` as it was made.
- `terraformActions.ts` holds the tools and the rules above. Dirt is counted from the block's natural height, so no order of
  digging and filling makes any out of nothing.

## Known boundaries

- A player on a version from before this sees the natural ground, and walks on it.
- Each device keeps at most 3,000 reshaped blocks.
