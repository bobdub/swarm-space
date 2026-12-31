/**
 * terraformActions — working the ground of your own land on the Moon and the
 * planets: a shovel or a pick lowers the block in front of you, a shovel also
 * raises it, or makes it level with the ground you stand on.
 *
 * Every half metre is one Dirt, out of the ground or back into it, counted from
 * the block's natural height (`dirtOut`), so no order of digging and filling
 * makes Dirt out of nothing.
 */
import { toast } from 'sonner';
import { getEarthPose, type Vec3 } from '@/lib/brain/earth';
import { BODY_LIFT_M } from '@/lib/brain/footing';
import { facingForward } from '@/lib/brain/facing';
import { GHOST_WAY_BACK } from '@/lib/brain/life/lifeMetrics';
import { isGhost } from '@/lib/brain/life/lifeStore';
import { getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { getToolAny } from '@/lib/brain/toolCatalog';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { upAt } from '@/lib/brain/worldGround';
import { getHarvested, spendHarvestedDraws } from '@/lib/remix/harvestedInventory';
import { placementFootprint, type BuildFootprint } from '@/lib/world/landFences';
import {
  chordMetres, drawnGroundRadius, gridToWorldPoint, landFaceOfTangent, landUnder, landWorldOfBlock, normalToTangent, tangentDirection,
  type LandWorldId,
} from '@/lib/world/landGrid';
import { PLOT_CELL, getPlotAtCell, plotKind, tangentToCell } from '@/lib/world/landPlots';
import { placementWorld } from '@/lib/world/placementController';
import { recordPlayerHarvest } from '@/lib/world/playerHarvest';
import { swingProgress, swingSuccess } from '@/lib/world/swingFeedback';
import { emitImpactFx } from '@/lib/world/swingFxBus';
import { SHAPE_REACH_M, SHAPE_STEP_M, fixedGround, isReshaped, naturalHeight, reshapeBlock, shapedHeight } from '@/lib/world/terraform';
import { listPlacements } from '@/lib/world/worldPlacementsStore';

export interface Block { cx: number; cz: number }
export type GroundWork = 'dig' | 'raise' | 'level';
const DIRT_KEY = 'good:dirt';
/** Heights nearer than this (m) are the same. */
const SAME_M = 0.01;
/** Feet higher over the ground than this (m) are not on it: on a deck, aboard ship or in the air. */
const ON_GROUND_M = 2;
/** Clear of The Raven's middle by this much (m), hull, legs and ramp. */
const RAVEN_CLEAR_M = 20;

let ravenOver: (world: LandWorldId) => Vec3 | null = () => null;
/** Handed in by the scene (`GroundWorkLayer`), so that a swing of a tool does not load the whole ship. */
export function setRavenOver(fn: (world: LandWorldId) => Vec3 | null): void { ravenOver = fn; }

/** Where the player stands off the Earth, and the block one step ahead. Null on the Earth, or with no ground underfoot. */
export function groundAheadOffEarth(selfId?: string): { world: LandWorldId; under: Block; ahead: Block } | null {
  const body = selfId ? getBrainPhysics().getBody(selfId) : undefined;
  if (!body) return null;
  const { world, n, r } = landUnder(body.pos);
  if (world === 'earth' || r - BODY_LIFT_M - drawnGroundRadius(n, world) > ON_GROUND_M) return null;
  const forward = facingForward(getBrainPhysics().getIntent(selfId!));
  if (!forward) return null;
  const to = landUnder([0, 1, 2].map((k) => body.pos[k] + forward[k] * PLOT_CELL) as [number, number, number]);
  if (to.world !== world) return null;
  const [under, ahead] = [n, to.n].map((v) => { const t = normalToTangent(v, world); return tangentToCell(t.tx, t.tz); });
  return { world, under, ahead };
}

/** Does something built cover any of this block? */
function coversBlock({ cx, cz }: Block, b: BuildFootprint): boolean {
  const mid = { tx: (cx + 0.5) * PLOT_CELL, tz: (cz + 0.5) * PLOT_CELL };
  const half = PLOT_CELL / 2 - 0.05;
  if (landFaceOfTangent(b.tx) !== landFaceOfTangent(mid.tx)) {
    // Across a join of the grid: by distance alone.
    return !!b.at && chordMetres(b.at.n, tangentDirection(mid.tx, mid.tz), landWorldOfBlock(cx)) < Math.hypot(b.halfWidth, b.halfDepth) + half;
  }
  const [dx, dz] = [b.tx - mid.tx, b.tz - mid.tz];
  const [u, v] = [Math.abs(b.ux), Math.abs(b.uz)];
  // Two rectangles are apart only when some side of one of them has the other wholly beyond it.
  return Math.abs(dx) < half + b.halfWidth * u + b.halfDepth * v
    && Math.abs(dz) < half + b.halfWidth * v + b.halfDepth * u
    && Math.abs(dx * b.ux + dz * b.uz) < b.halfWidth + half * (u + v)
    && Math.abs(dz * b.ux - dx * b.uz) < b.halfDepth + half * (u + v);
}

/** May this player reshape this block now? Fails closed. */
export function mayReshape(c: Block, actorId: string | undefined): { ok: true } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason });
  const plot = getPlotAtCell(c.cx, c.cz);
  if (!actorId || !plot) return no('Claim this block with the Boundary Marker to reshape it.');
  if (plotKind(plot) === 'commons') return no('This is public land. Nobody can reshape it.');
  if (plot.ownerId !== actorId) return no('This land belongs to another player.');
  const fixed = fixedGround(c);
  if (fixed) return no(fixed);
  const world = landWorldOfBlock(c.cx);
  const built = listPlacements().some((r) => {
    if (placementWorld(r) !== world || getToolAny(r.prefabId)) return false;
    const prefab = getPrefab(r.prefabId);
    const print = prefab && placementFootprint(r, prefab);
    return !!print && coversBlock(c, print);
  });
  if (built) return no('Something is built on this block. Move it first.');
  const raven = ravenOver(world);
  if (raven && chordMetres(raven, tangentDirection((c.cx + 0.5) * PLOT_CELL, (c.cz + 0.5) * PLOT_CELL), world) < RAVEN_CLEAR_M) {
    return no('The Raven is too close. Reshape this block when she has moved.');
  }
  return { ok: true };
}

/** Dirt out of the ground of a block at this height, against its natural height. Less than nothing when it was raised. */
const dirtOut = (natural: number, height: number): number => Math.round((natural - height) / SHAPE_STEP_M);

const metres = (m: number): string => `${Number(Math.abs(m).toFixed(1))} m`;
function standing(height: number, natural: number): string {
  const by = height - natural;
  return Math.abs(by) < 0.05 ? 'It is back at its natural height.' : `It is now ${metres(by)} ${by < 0 ? 'below' : 'above'} its natural height.`;
}

/**
 * Work the block in front of the player. Null when they are not on the ground
 * of another world, so that the Earth's rules apply; else whether it did anything.
 */
export function workGround(work: GroundWork, toolPrefabId: string, selfId?: string): boolean | null {
  const at = groundAheadOffEarth(selfId);
  if (!at || !selfId) return null;
  const label = getPrefab(toolPrefabId)?.label ?? '';
  const say = (line: string) => { swingProgress(toolPrefabId, label, line); return false; };
  if (isGhost()) {
    toast.message('You are a ghost', { id: 'life-ghost-tool', description: `You cannot reshape the ground. ${GHOST_WAY_BACK}` });
    return false;
  }
  const c = at.ahead;
  const may = mayReshape(c, selfId);
  if (may.ok === false) { toast.error(may.reason, { id: 'dig-land' }); return false; }

  const natural = naturalHeight(c);
  const now = shapedHeight(c);
  const held = Math.floor(getHarvested(DIRT_KEY));
  const [lowest, highest] = [natural - SHAPE_REACH_M, natural + SHAPE_REACH_M];
  const wish = work === 'dig' ? now - SHAPE_STEP_M : work === 'raise' ? now + SHAPE_STEP_M : shapedHeight(at.under);
  let to = Math.max(lowest, Math.min(highest, wish));
  if (Math.abs(to - now) < SAME_M && (work !== 'level' || isReshaped(c))) {
    if (Math.abs(wish - to) < SAME_M) return say('This block is already level with where you stand.');
    return say(to === lowest ? `You can dig ${SHAPE_REACH_M} m below the natural ground, and no deeper.` : `You can raise land ${SHAPE_REACH_M} m above the natural ground, and no higher.`);
  }
  const cost = (h: number) => dirtOut(natural, now) - dirtOut(natural, h);
  // Levelling goes as far as the Dirt lasts.
  while (cost(to) > held && to - SHAPE_STEP_M > now) to -= SHAPE_STEP_M;
  const spent = cost(to);
  if (spent > held) return say('You have no Dirt to raise the ground with. Dig some up first.');
  if (spent > 0 && !spendHarvestedDraws([{ symbol: DIRT_KEY, count: spent }])) return false;
  // Dug and filled back to where it was, the block is natural ground again. Level ground stays level.
  if (!reshapeBlock(c, selfId, work !== 'level' && Math.abs(to - natural) < SAME_M ? null : to)) {
    if (spent > 0) recordPlayerHarvest('dirt', spent);
    return say('This world holds as much reshaped land as it can for now.');
  }
  // What comes out of the ground. Minerals of a planet's own would be decided here.
  if (spent < 0) recordPlayerHarvest('dirt', -spent);

  const point = gridToWorldPoint((c.cx + 0.5) * PLOT_CELL, (c.cz + 0.5) * PLOT_CELL, 0.1, getEarthPose());
  emitImpactFx({ point, up: upAt(point), color: getPrefab(toolPrefabId)?.color ?? '#8b6b4a', radius: 1.2, intensity: 0.5, label: work, success: true, material: 'soil' });
  const did = work === 'dig' ? 'Dug down.' : work === 'raise' ? 'Raised the ground.' : Math.abs(to - wish) < SAME_M ? 'Made it level with where you stand.' : 'Part of the way there.';
  const dirt = spent === 0 ? '' : ` ${spent > 0 ? '−' : '+'}${Math.abs(spent)} Dirt.`;
  swingSuccess(toolPrefabId, label, `${did}${dirt} ${standing(to, natural)}`);
  return true;
}
