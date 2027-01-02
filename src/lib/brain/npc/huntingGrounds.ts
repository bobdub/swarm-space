/**
 * huntingGrounds — where the villagers hunt: among the free-range hens of
 * their own island (`brain/land/chickens.ts`), on every Performance pick.
 *
 * Where a hen walks is known ahead from the shared clock, so a hunter can go
 * to meet one. A hunt is a string of stalks: on each it takes up a place where
 * one hen of the flock will pass and waits for her there. Which flock, which
 * hen and where is a pure function of (name, solar day, activity, stalk), like
 * the rest of the routine, and never of whether that hen is alive: what has
 * been caught reaches devices at different times, and nobody may stand
 * somewhere else because of it. What a hunter brings home is in `henCatch.ts`.
 */
import { flockOf, getHens, henPoseAt, isHenAway, type Hen } from '@/lib/brain/land/chickens';
import { normalToTangent } from '@/lib/world/landGrid';
import { onHomeIsland } from './homeIsland';
import { hash01 } from './npcIdentity';
import { isClear, type PathPoint } from './villagePaths';
import { fromVillageCentre } from './villageSite';

/** `siteId` prefix of a hunt among a flock. */
export const HUNT_SITE_PREFIX = 'hunt:';
/** Seconds into a stalk at which the hen is met: time enough to walk over the island to her. */
export const STALK_MEET_S = 90;
/** How far from the hen's path the hunter waits (m): well inside a knife's reach. */
const STAND_OFF_M = 0.8;
/** Flocks farther from the village circle than this are left alone (m). */
const HUNT_RANGE_M = 300;
/** A flock's birds are all within this of its nest (m): their loops, and how far apart those lie. */
const FLOCK_REACH_M = 12;

interface Ground { nest: PathPoint; hens: Hen[] }

let _grounds: Ground[] | null = null;

/** The flocks the villagers can walk to, nearest first. Looked up once. */
function grounds(): Ground[] {
  return (_grounds ??= getHens()
    .filter((h) => h.rooster)
    .map((h) => ({ nest: normalToTangent(h.nest), hens: flockOf(h) }))
    .filter(({ nest }) => fromVillageCentre(nest.tx, nest.tz) <= HUNT_RANGE_M && onHomeIsland(nest.tx, nest.tz) && isClear(nest))
    .sort((a, b) => fromVillageCentre(a.nest.tx, a.nest.tz) - fromVillageCentre(b.nest.tx, b.nest.tz)));
}

let _hens: Hen[] | null = null;

/** Every hen they may be after: by the hen, not by the flock, so a small flock is hunted less. Never a rooster. */
const quarry = (): Hen[] => (_hens ??= grounds().flatMap((g) => g.hens).filter((h) => !h.rooster));

export interface Stalk extends PathPoint {
  hen: Hen;
  siteId: string;
}

/** Where `name` waits on a stalk whose hen is met at `meetAt` (shared pose seconds), or null with no flock about. */
export function stalkSpot(name: string, day: number, block: number, stalk: number, meetAt: number): Stalk | null {
  const all = quarry();
  if (all.length === 0) return null;
  const flock = flockOf(all[Math.floor(hash01(`${name}:${day}:${block}:flock`) * all.length)]).filter((h) => !h.rooster);
  const hen = flock[Math.floor(hash01(`${name}:${day}:${block}:${stalk}:hen`) * flock.length)];
  const at = normalToTangent(henPoseAt(hen, meetAt).n);
  const a = hash01(`${name}:${day}:${block}:${stalk}:side`) * Math.PI * 2;
  const aside = { tx: at.tx + Math.cos(a) * STAND_OFF_M, tz: at.tz + Math.sin(a) * STAND_OFF_M };
  return { ...(isClear(aside) ? aside : at), hen, siteId: `${HUNT_SITE_PREFIX}${hen.flock}` };
}

/** The nearest bird out within `reach` metres of a spot on the village frame, or null. */
export function birdNear(at: PathPoint, reach: number, seconds: number, nowMs: number): PathPoint | null {
  let best: PathPoint | null = null;
  let bestD = reach;
  for (const g of grounds()) {
    if (Math.hypot(g.nest.tx - at.tx, g.nest.tz - at.tz) > reach + FLOCK_REACH_M) continue;
    for (const h of g.hens) {
      if (isHenAway(h.id, nowMs)) continue;
      const p = normalToTangent(henPoseAt(h, seconds).n);
      const d = Math.hypot(p.tx - at.tx, p.tz - at.tz);
      if (d <= bestD) { bestD = d; best = { tx: p.tx, tz: p.tz }; }
    }
  }
  return best;
}

/** Test seam. */
export function _resetHuntingGroundsForTest(): void {
  _grounds = null;
  _hens = null;
}
