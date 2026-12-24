/**
 * roads — any player lays a road, block by block, with the Boundary Marker
 * set to "Road".
 *
 * A road block is an ordinary signed land claim marked `kind: 'road'`
 * (`landClaimsStore`), which `claimsToPlots` reads as a `commons` plot: the
 * same public ground developers lay, so nobody can build on it, it gets no
 * fence, and every peer holds it. It costs `ROAD_BLOCK_PRICE_SWARM`.
 *
 * Roads run between places: a new block must touch a road, your own land,
 * or the ground beside a building or jetty, and it can only cross free,
 * dry ground.
 */
import { getEarthLocalSiteFrame, type Vec3 } from '@/lib/brain/earth';
import { getVillageDockSite } from '@/lib/brain/sea/dockSite';
import { BAR_FORWARD_M, BAR_HALF_D_M, BAR_HALF_W_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import { WORLD_GRID_ORIGIN_ANCHOR } from '@/lib/world/buildGrid';
import { recordLocalLandClaims } from '@/lib/world/landClaimsStore';
import { PLOT_CELL, cellInRect, getPlotAtCell, loadLandPlots, plotKind, type LandPlot } from '@/lib/world/landPlots';
import {
  blockStatus, defaultClaimDeps, isWaterBlock, signAs, type ClaimDeps, type ClaimResult,
} from '@/lib/world/boundaryMarker';
import { underVillageBuilding } from '@/lib/world/structureRules';
import { isPondPlot } from '@/lib/world/pondLand';
import { isVillagePlot } from '@/lib/world/villageLand';
import { siteToNormal } from '@/lib/world/structureFrame';
import { blocksAcrossJoin, chordMetres, landWorldOfBlock, tangentDirection, type LandWorldId } from '@/lib/world/landGrid';
import { buildingShape } from '@/lib/world/structureShape';
import { standingStructures } from '@/lib/world/standingStructures';

/** SWARM burned for one block of road: a third of what private land costs. */
export const ROAD_BLOCK_PRICE_SWARM = 1;

/** Ground a road may start from: this close (m) to the middle of a place. */
export interface RoadPlace {
  n: Vec3; reachM: number;
  /** The world it is on, when that is not the Earth. */
  world?: LandWorldId;
}

/** Places a road can lead to: the village bar and jetty, and everything built. */
export function roadPlaces(): RoadPlace[] {
  const out: RoadPlace[] = [
    { n: siteToNormal(getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR), BAR_RIGHT_M, BAR_FORWARD_M), reachM: Math.hypot(BAR_HALF_W_M, BAR_HALF_D_M) + PLOT_CELL },
  ];
  // A jetty starts on the beach, which can't be claimed, so its road may
  // begin on the first dry ground behind it.
  const JETTY_REACH_M = 25;
  const add = (n: Vec3, reachM: number, world?: LandWorldId) => out.push({ n, reachM, world });
  const dock = getVillageDockSite();
  if (dock) add(dock.jettyStart, JETTY_REACH_M);
  for (const r of standingStructures()) {
    const s = buildingShape(r.prefabId);
    add(r.localNormal, s ? Math.hypot(s.halfW, s.halfD) + PLOT_CELL : JETTY_REACH_M, r.world);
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
  const world = landWorldOfBlock(cx);
  const mid = tangentDirection((cx + 0.5) * PLOT_CELL, (cz + 0.5) * PLOT_CELL);
  return places.some((p) => (p.world ?? 'earth') === world && chordMetres(p.n, mid, world) <= p.reachM);
}

/** Lay one block of road as `ownerId`, paying `ROAD_BLOCK_PRICE_SWARM`. */
export async function layRoadBlock(
  input: { cx: number; cz: number; ownerId: string },
  deps: ClaimDeps = defaultClaimDeps,
): Promise<ClaimResult> {
  const { cx, cz, ownerId } = input;
  if (!ownerId) return { ok: false, reason: 'Sign in to lay a road.' };
  const { status, plot } = blockStatus(cx, cz, ownerId, deps.isWater ?? isWaterBlock);
  if (status === 'water') return { ok: false, reason: "A road can't cross water." };
  if (status === 'own') return { ok: false, reason: 'This block is your private land. A road can run up to it.' };
  if (status === 'foreign') return { ok: false, reason: 'This block belongs to another player.' };
  if (isPondPlot(plot)) return { ok: false, reason: 'The village pond is public land. A road can run up to it.' };
  if (isVillagePlot(plot)) return { ok: false, reason: 'This land belongs to the NPC village. A road can run up to it.' };
  if (status === 'commons') return { ok: false, reason: 'There is already a road here.' };
  // Any corner or the middle under a wall: the road goes round, up to the door.
  for (const [dx, dz] of [[0.5, 0.5], [0.05, 0.05], [0.95, 0.05], [0.05, 0.95], [0.95, 0.95]]) {
    if (underVillageBuilding((cx + dx) * PLOT_CELL, (cz + dz) * PLOT_CELL)) {
      return { ok: false, reason: "A road can't run through a building." };
    }
  }
  if (!roadConnects(cx, cz, ownerId)) {
    return {
      ok: false,
      reason: landWorldOfBlock(cx) === 'earth'
        ? 'Start a road beside another road, your own land, a building or a jetty.'
        : 'Start a road beside another road or your own land.',
    };
  }
  const price = ROAD_BLOCK_PRICE_SWARM;
  if ((await deps.getBalance(ownerId).catch(() => 0)) < price) {
    return { ok: false, reason: `A block of road costs ${price} SWARM.` };
  }
  const signed = await signAs(deps, ownerId, [{ cx, cz, claimedAt: deps.now(), priceSwarm: price, kind: 'road' }]);
  if (!signed) return { ok: false, reason: 'Unlock your account to lay a road.' };
  // Re-check: a peer's claim may have arrived while signing.
  if (getPlotAtCell(cx, cz)) return { ok: false, reason: 'Someone just claimed this block.' };
  try {
    await deps.burn({ from: ownerId, amount: price, reason: 'road-block' });
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'Could not charge SWARM.' };
  }
  // No deed: a road is a place, so a block lost to an earlier claim is not
  // moved somewhere else the way private land is.
  const kept = recordLocalLandClaims(signed, deps.now());
  return kept.length > 0
    ? { ok: true, claim: kept[0] }
    : { ok: false, reason: 'Someone claimed this block first.' };
}
