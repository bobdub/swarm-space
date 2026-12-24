/**
 * roads — any player paves their own land, block by block, with the Boundary
 * Marker set to "Road".
 *
 * The land has to be bought first, by claim or from another player. Paving it
 * costs `ROAD_BLOCK_PRICE_SWARM` and turns it into public ground for good
 * (`landRoads.ts`): `claimsToPlots` reads it as a `commons` plot, the same as
 * the ground developers lay, so nobody can build on it, it gets no fence, and
 * every peer holds it. What the land cost is not given back.
 *
 * Roads run between places: a new block must touch a road, more of your own
 * land, or the ground beside a building or jetty.
 */
import { getEarthLocalSiteFrame, type Vec3 } from '@/lib/brain/earth';
import { getPrefab, isCarriedPrefab } from '@/lib/brain/prefabHouseCatalog';
import { getVillageDockSite } from '@/lib/brain/sea/dockSite';
import { BAR_FORWARD_M, BAR_HALF_D_M, BAR_HALF_W_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import { networkNow } from '@/lib/time/networkClock';
import { WORLD_GRID_ORIGIN_ANCHOR } from '@/lib/world/buildGrid';
import { ownsPlacement } from '@/lib/world/buildOwnership';
import { CLOSED_EPS_M, getCarvedDepth } from '@/lib/world/carvedCellsStore';
import { PLOT_CELL, cellInRect, loadLandPlots, plotKind, type LandPlot } from '@/lib/world/landPlots';
import { blockStatus, defaultClaimDeps, dropDeedsAt, isWaterBlock, type ClaimDeps } from '@/lib/world/boundaryMarker';
import { listUpListings } from '@/lib/world/landListings';
import { acceptLandRoads, signLandRoad, verifyLandRoad, type LandRoad } from '@/lib/world/landRoads';
import { holdingAt, salesOf, titleAt } from '@/lib/world/landSales';
import { placementLocalDir } from '@/lib/world/placementController';
import { PIECE_EDGE_SLACK_M, footprintCells, underVillageBuilding } from '@/lib/world/structureRules';
import { isPondPlot } from '@/lib/world/pondLand';
import { isVillagePlot } from '@/lib/world/villageLand';
import { siteToNormal, structureFrame } from '@/lib/world/structureFrame';
import { blocksAcrossJoin, chordMetres, normalToTangent, tangentDirection } from '@/lib/world/landGrid';
import { buildingShape, isStructure } from '@/lib/world/structureShape';
import { standingStructures } from '@/lib/world/standingStructures';
import { listPlacements } from '@/lib/world/worldPlacementsStore';

export type RoadResult = { ok: true; road: LandRoad } | { ok: false; reason: string };

/** SWARM burned for paving one block, on top of what the land itself cost. */
export const ROAD_BLOCK_PRICE_SWARM = 1;

/** Ground a road may start from: this close (m) to the middle of a place. */
export interface RoadPlace { n: Vec3; reachM: number }

/** Places a road can lead to: the village bar and jetty, and everything built. */
export function roadPlaces(): RoadPlace[] {
  const out: RoadPlace[] = [
    { n: siteToNormal(getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR), BAR_RIGHT_M, BAR_FORWARD_M), reachM: Math.hypot(BAR_HALF_W_M, BAR_HALF_D_M) + PLOT_CELL },
  ];
  // A jetty starts on the beach, which can't be claimed, so its road may
  // begin on the first dry ground behind it.
  const JETTY_REACH_M = 25;
  const add = (n: Vec3, reachM: number) => out.push({ n, reachM });
  const dock = getVillageDockSite();
  if (dock) add(dock.jettyStart, JETTY_REACH_M);
  for (const r of standingStructures()) {
    const s = buildingShape(r.prefabId);
    add(r.localNormal, s ? Math.hypot(s.halfW, s.halfD) + PLOT_CELL : JETTY_REACH_M);
  }
  return out;
}

/** Does this block touch a road, the player's own land, or a place? */
export function roadConnects(
  cx: number, cz: number, ownerId: string,
  plots: readonly LandPlot[] = loadLandPlots(), places: readonly RoadPlace[] = roadPlaces(),
): boolean {
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    for (const c of [{ cx: cx + dx, cz: cz + dz }, ...blocksAcrossJoin(cx, cz, dx, dz)]) {
      const plot = plots.find((p) => cellInRect(c.cx, c.cz, p.cellRect));
      if (plot && (plotKind(plot) === 'commons' || plot.ownerId === ownerId)) return true;
    }
  }
  const mid = tangentDirection((cx + 0.5) * PLOT_CELL, (cz + 0.5) * PLOT_CELL);
  return places.some((p) => chordMetres(p.n, mid) <= p.reachM);
}

/** Does anything of the player's, or anyone's house or bar, stand on this block? */
function builtOn(cx: number, cz: number, ownerId: string): boolean {
  const here = (c: { cx: number; cz: number }) => c.cx === cx && c.cz === cz;
  if (standingStructures().some((s) => {
    const shape = buildingShape(s.prefabId);
    return !!shape && footprintCells(s.localNormal, s.yaw, shape).some(here);
  })) return true;
  // A wall on the border line may stay: only what reaches past its slack counts.
  const inside = (v: number, c: number) => v > c * PLOT_CELL + PIECE_EDGE_SLACK_M && v < (c + 1) * PLOT_CELL - PIECE_EDGE_SLACK_M;
  return listPlacements().some((r) => {
    const prefab = getPrefab(r.prefabId);
    if (!prefab || isStructure(r.prefabId) || isCarriedPrefab(prefab) || !ownsPlacement(r, ownerId)) return false;
    const frame = structureFrame(placementLocalDir(r), 0);
    const nr = Math.max(1, Math.ceil(prefab.width * 4)), nf = Math.max(1, Math.ceil(prefab.depth * 4));
    for (let i = 0; i <= nr; i++) {
      for (let j = 0; j <= nf; j++) {
        const { tx, tz } = normalToTangent(siteToNormal(frame, prefab.width * (i / nr - 0.5), prefab.depth * (j / nf - 0.5)));
        if (inside(tx, cx) && inside(tz, cz)) return true;
      }
    }
    return false;
  });
}

/** Paving is ordered against payments for the land, which are stamped by the network clock. */
const defaultRoadDeps: ClaimDeps = { ...defaultClaimDeps, now: networkNow };

/**
 * Pave one block of `ownerId`'s own land, paying `ROAD_BLOCK_PRICE_SWARM`. The
 * block becomes public ground for good and what they paid for it is not returned.
 */
export async function layRoadBlock(
  input: { cx: number; cz: number; ownerId: string },
  deps: ClaimDeps = defaultRoadDeps,
): Promise<RoadResult> {
  const { cx, cz, ownerId } = input;
  const no = (reason: string): RoadResult => ({ ok: false, reason });
  if (!ownerId) return no('Sign in to lay a road.');
  const { status, plot } = blockStatus(cx, cz, ownerId, deps.isWater ?? isWaterBlock);
  if (status === 'water') return no("A road can't cross water.");
  if (status === 'foreign') return no('This block belongs to another player.');
  if (isPondPlot(plot)) return no('The village pond is public land. A road can run up to it.');
  if (isVillagePlot(plot)) return no('This land belongs to the NPC village. A road can run up to it.');
  if (status === 'commons') return no('There is already a road here.');
  // Any corner or the middle under a wall: the road goes round, up to the door.
  for (const [dx, dz] of [[0.5, 0.5], [0.05, 0.05], [0.95, 0.05], [0.05, 0.95], [0.95, 0.95]]) {
    if (underVillageBuilding((cx + dx) * PLOT_CELL, (cz + dz) * PLOT_CELL)) return no("A road can't run through a building.");
  }
  if (status === 'free') return no('Buy this land first: switch the marker to Land and claim it.');
  const title = titleAt(cx, cz);
  if (!title || holdingAt(cx, cz)?.ownerId !== ownerId) return no("This land's claim is not ready yet. Try again in a moment.");
  if (salesOf(cx, cz).at(-1)?.settled === false) return no('Your payment for this land is still waiting for a block. Try again soon.');
  if (listUpListings().some((l) => l.sellerId === ownerId && l.blocks.some((b) => b.cx === cx && b.cz === cz && b.title === title))) {
    return no('This land is up for sale. Take it off the Market first.');
  }
  if (builtOn(cx, cz, ownerId)) return no('Something is built on this block. Move it off first.');
  if (getCarvedDepth(`block:${cx}:${cz}`) > CLOSED_EPS_M) return no('Fill the hole in this block first.');
  if (!roadConnects(cx, cz, ownerId)) return no('Start a road beside another road, more of your own land, a building or a jetty.');
  const price = ROAD_BLOCK_PRICE_SWARM;
  if ((await deps.getBalance(ownerId).catch(() => 0)) < price) return no(`A block of road costs ${price} SWARM.`);

  const user = deps.getUser();
  const privateKey = user?.publicKey && user.id === ownerId ? await deps.getPrivateKey() : null;
  if (!user?.publicKey || !privateKey) return no('Unlock your account to lay a road.');
  // Signed first, so a locked or wrong key never costs SWARM.
  const road = await signLandRoad({ cx, cz, title, laidAt: deps.now() }, { id: ownerId, publicKey: user.publicKey, privateKey });
  if (!(await verifyLandRoad(road))) return no('Unlock your account to lay a road.');
  // Re-check: an earlier claim or a sale may have arrived while signing.
  if (holdingAt(cx, cz)?.ownerId !== ownerId || titleAt(cx, cz) !== title) return no('This block just changed hands.');
  try {
    await deps.burn({ from: ownerId, amount: price, reason: 'road-block' });
  } catch (err) {
    return no(err instanceof Error ? err.message : 'Could not charge SWARM.');
  }
  await acceptLandRoads(road);
  // No deed any more: the land was given away, so nothing replaces it if an earlier claim turns up.
  dropDeedsAt(ownerId, cx, cz);
  return { ok: true, road };
}
