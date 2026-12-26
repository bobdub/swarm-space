/**
 * structureDeck — the floor, door ramp and walls of a building as ground
 * for the physics, through the same walkable-deck registry the village
 * jetty and the pub lounge use. Avatars, the physics floor and the camera
 * therefore agree with what is drawn (`structureShape.ts`).
 */
import type { Vec3 } from '@/lib/brain/earth';
import { DECK_STEP_UP, type DeckSurface } from '@/lib/brain/sea/deckSupport';
import { furnitureBoxes, wallBoxes, type BuildingShape, type SolidBox } from '@/lib/world/structureShape';
import {
  fitToGround, floorBulge, normalToSite, siteToNormal, type GroundFit, type StructureFrame,
} from '@/lib/world/structureFrame';

/** Room kept between the camera and an inside wall. */
const EYE_GAP = 0.25;

/** Walkable elevation at (r, f), or null off the building. */
export function floorElevation(s: BuildingShape, fit: GroundFit, r: number, f: number, radius?: number): number | null {
  if (Math.abs(r) <= s.halfW && Math.abs(f) <= s.halfD) return fit.floor + floorBulge(r, f, radius);
  const out = -s.halfD - f;
  if (Math.abs(r) > s.doorHalf || out < 0 || out > fit.rampLen) return null;
  const top = fit.floor + floorBulge(r, -s.halfD, radius);
  return top + (fit.rampFoot - top) * (out / fit.rampLen);
}

/** Push a walker of `radius` out of every box they overlap. Null when clear. */
export function pushOutOfBoxes(
  boxes: readonly SolidBox[], r0: number, f0: number, feetAboveFloor: number, radius: number,
): { r: number; f: number } | null {
  let r = r0, f = f0;
  // Twice, so a corner between two walls settles in one step.
  for (let pass = 0; pass < 2; pass++) {
    for (const b of boxes) {
      if (feetAboveFloor > b.top - 0.05 || feetAboveFloor < -2.5) continue;
      const w = r - (b.r0 - radius), e = b.r1 + radius - r;
      const so = f - (b.f0 - radius), n = b.f1 + radius - f;
      if (w <= 0 || e <= 0 || so <= 0 || n <= 0) continue;
      const m = Math.min(w, e, so, n);
      if (m === w) r = b.r0 - radius;
      else if (m === e) r = b.r1 + radius;
      else if (m === so) f = b.f0 - radius;
      else f = b.f1 + radius;
    }
  }
  return r === r0 && f === f0 ? null : { r, f };
}

/** Does the straight line from (r0, f0) to (r1, f1) touch the building, `gap` m of air round it included? */
function crossesBuilding(s: BuildingShape, r0: number, f0: number, r1: number, f1: number, gap: number): boolean {
  let from = 0, to = 1;
  for (const [p, q, half] of [[r0, r1, s.halfW + gap], [f0, f1, s.halfD + gap]]) {
    if (Math.abs(q - p) < 1e-9) {
      if (Math.abs(p) > half) return false;
      continue;
    }
    const a = (-half - p) / (q - p), b = (half - p) / (q - p);
    from = Math.max(from, Math.min(a, b));
    to = Math.min(to, Math.max(a, b));
  }
  return from <= to;
}

export function structureDeck(
  id: string, frame: StructureFrame, s: BuildingShape, fit: GroundFit = fitToGround(frame, s),
): DeckSurface {
  const boxes = [...wallBoxes(s), ...furnitureBoxes(s.prefabId)];
  const near = (n: Vec3) => {
    const at = normalToSite(frame, n);
    return at && Math.abs(at.r) < s.halfW + 2 && Math.abs(at.f) < s.halfD + fit.rampLen + 2 ? at : null;
  };
  return {
    id,
    world: frame.world,
    elevationAt(n) {
      const at = near(n);
      return at ? floorElevation(s, fit, at.r, at.f, frame.radius) : null;
    },
    confine(n, feet, radius) {
      const at = near(n);
      const fixed = at && pushOutOfBoxes(boxes, at.r, at.f, feet - fit.floor, radius);
      return fixed ? siteToNormal(frame, fixed.r, fixed.f) : null;
    },
    cameraReach(from, to, feet) {
      const above = feet - fit.floor;
      if (above < -DECK_STEP_UP || above > s.wallH) return 1;
      const a = near(from);
      const b = a && normalToSite(frame, to);
      if (!a || !b) return 1;
      const iw = s.halfW - s.wallT, id_ = s.halfD - s.wallT;
      if (Math.abs(a.r) > iw || Math.abs(a.f) > id_) return 1;
      const along = (p: number, q: number, lim: number) => (Math.abs(q) <= lim ? 1 : Math.min(1, Math.max(0, (Math.sign(q) * lim - p) / (q - p))));
      return Math.min(along(a.r, b.r, iw - EYE_GAP), along(a.f, b.f, id_ - EYE_GAP));
    },
    closeUp: s.closeUp ? (from, back, feet, held) => {
      const above = feet - fit.floor;
      if (above > s.wallH) return false;
      const a = normalToSite(frame, from);
      if (!a) return false;
      if (above >= -DECK_STEP_UP && Math.abs(a.r) <= s.halfW && Math.abs(a.f) <= s.halfD) return true;
      const b = held ? normalToSite(frame, back) : null;
      return !!b && crossesBuilding(s, a.r, a.f, b.r, b.f, EYE_GAP);
    } : undefined,
  };
}
