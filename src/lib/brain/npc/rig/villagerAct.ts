/**
 * villagerAct — what a villager's body shows, from what its routine and its
 * tools say: the act, the seat under it and what it turns to. Read-only.
 */
import { EARTH_EPOCH_MS, getEarthPoseTime } from '@/lib/brain/earth';
import { driveToResourceKind } from '@/lib/world/resourceTargeting';
import { listWorkSites, type ResourceSite } from '@/lib/world/baseResources';
import { isWildTreeDown } from '@/lib/brain/nature/wildLand';
import type { Npc, NpcDrive } from '../npcTypes';
import { toolFor, toolKindOf, type NpcToolKind } from '../npcTools';
import { CRATE_LIFT, pubFacing, pubSeat, pubSpot } from '../villagePub';
import { pubNow } from '../villageSchedule';
import { hutPlacement } from '../villageHomes';
import { birdNear } from '../huntingGrounds';
import { craftStations, workshopSite } from '../villageCraftYard';
import { VILLAGE_CENTRE } from '../villageSite';
import { LOUNGE_FLOOR } from '@/lib/pub/pubLounge';
import type { Act } from './acts';

export interface VillagerAct {
  act: Act;
  /** Top of the seat from the villager's own feet (m); 0 is the floor. */
  seat: number;
  /** Village tangent point it turns to once it stands still, or null to stay as it is. */
  face: { tx: number; tz: number } | null;
}

/** The tool kinds a drive works with, best first. Crafting has its own, by what it works at (`toolInHand`). */
const DRIVE_TOOLS: Partial<Record<NpcDrive, readonly NpcToolKind[]>> = {
  gather: ['chop'],
  hunt: ['whittle'],
  drink: ['carry'],
  fish: ['fish'],
  grow: ['reap', 'dig'],
  explore: ['mark'],
};

/** Things that hang or stand upright from the hand, rather than turning with it. */
export const hangsUpright = (prefabId: string): boolean => {
  const kind = toolKindOf(prefabId);
  return kind === 'fish' || kind === 'carry';
};

/** A site or bench this near is what it works at (m). */
const AT_WORK_M = 2;
/** A hunter crouches for a hen this near (m). */
const HUNT_SIGHT_M = 8;

const near = (a: { tx: number; tz: number }, b: { tx: number; tz: number }) => Math.hypot(a.tx - b.tx, a.tz - b.tz);

function closest<T extends { tx: number; tz: number }>(npc: Npc, list: readonly T[]): T | null {
  // Far off after a tool: its numbers are on another plane, and no work site is there.
  if (npc.face) return null;
  let best: T | null = null;
  let bestD = AT_WORK_M;
  for (const s of list) {
    const d = near(npc, s);
    if (d < bestD) { bestD = d; best = s; }
  }
  return best;
}

const MATERIALS: ReadonlySet<ResourceSite['kind']> = new Set(['stone', 'fiber']);

/** The boulder or grass tuft a crafter stands at, if it does. */
const rawSite = (npc: Npc) => closest(npc, listWorkSites().filter((s) => MATERIALS.has(s.kind)));

/** Which of its tools (prefab ids) `npc` has in hand: the one its work needs, else the first it can carry. */
export function toolInHand(npc: Npc, owned: readonly string[]): string | null {
  const carried = owned.filter((id) => toolKindOf(id) !== 'ride');
  if (carried.length === 0) return null;
  let kinds = npc.currentDrive ? DRIVE_TOOLS[npc.currentDrive] : undefined;
  if (npc.currentDrive === 'craft') {
    const bench = closest(npc, craftStations());
    const site = bench ? null : rawSite(npc);
    if (bench) kinds = ['chop'];
    else if (site) kinds = site.kind === 'stone' ? ['mine', 'chop'] : ['reap', 'whittle'];
    else kinds = ['dig', 'chop'];
  }
  return toolFor(carried, kinds ?? []) ?? carried[0];
}

/** What `npc` shows while standing still, with `held` (a tool kind) in its hand. */
export function villagerAct(npc: Npc, held: NpcToolKind | null, seconds = getEarthPoseTime()): VillagerAct {
  if (npc.atPub) {
    // After closing it is on its way home, and on the stairs it has no place yet.
    const pub = pubNow(npc, seconds);
    if (!pub) return { act: 'stand', seat: 0, face: null };
    const { role, phase } = pub;
    if (near(npc, pubSpot(role, phase)) > 0.1) return { act: 'stand', seat: 0, face: null };
    const up = npc.up ?? 0;
    const seat = pubSeat(up);
    const face = pubFacing(role, phase);
    if (seat !== null) return { act: 'sit', seat, face };
    if (role.kind === 'bartender') return { act: 'serve', seat: 0, face };
    return { act: up === LOUNGE_FLOOR + CRATE_LIFT.arcade ? 'play' : 'stand', seat: 0, face };
  }

  const drive = npc.currentDrive;
  const kind = driveToResourceKind(drive);
  switch (drive) {
    case 'rest':
      return { act: 'sleep', seat: 0, face: null };
    case 'eat': {
      return npc.indoors ? { act: 'eat', seat: 0, face: hutPlacement(npc.name) } : { act: 'stand', seat: 0, face: null };
    }
    case 'build':
      return { act: held === 'chop' ? 'chop' : 'work', seat: 0, face: hutPlacement(npc.name) };
    case 'grow': {
      // The bed runs round the back of the home, outside the strip it stands on.
      const hut = hutPlacement(npc.name);
      return { act: 'pick', seat: 0, face: { tx: npc.tx * 2 - hut.tx, tz: npc.tz * 2 - hut.tz } };
    }
    case 'socialise':
      return { act: 'talk', seat: 0, face: VILLAGE_CENTRE };
    case 'craft': {
      const bench = closest(npc, craftStations());
      if (bench) return { act: 'work', seat: 0, face: { tx: npc.tx + workshopSite().ux, tz: npc.tz + workshopSite().uz } };
      const site = rawSite(npc);
      if (site?.kind === 'stone' && (held === 'chop' || held === 'mine')) return { act: 'chop', seat: 0, face: site };
      return { act: !site && held === 'dig' ? 'work' : 'pick', seat: 0, face: site };
    }
    case 'hunt': {
      const bird = npc.face ? null : birdNear(npc, HUNT_SIGHT_M, seconds, EARTH_EPOCH_MS + seconds * 1000);
      return { act: bird ? 'hunt' : 'stand', seat: 0, face: bird };
    }
    case 'gather':
    case 'fish':
    case 'drink': {
      const face = closest(npc, listWorkSites().filter((s) => s.kind === kind && !(kind === 'wood' && isWildTreeDown(s.id))));
      // Nobody works at a place it hasn't reached, or at a tree somebody has felled.
      if (!face) return { act: 'stand', seat: 0, face: null };
      const act: Act = drive === 'drink' ? 'scoop'
        : drive === 'fish' ? (held === 'fish' ? 'fish' : 'scoop')
          : held === 'chop' ? 'chop' : 'pick';
      return { act, seat: 0, face };
    }
    default:
      return { act: 'stand', seat: 0, face: null };
  }
}
