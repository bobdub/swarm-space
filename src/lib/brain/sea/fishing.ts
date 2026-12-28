/**
 * fishing — a rod over the rail, so a crew becalmed far from land can
 * still eat (rowing burns Food; see `crew.ts`).
 *
 * Take a rod at either rod holder forward of the mast. Cast, wait for a
 * bite, and hook it while the float is down. Then the fish fights: a
 * marker sweeps along a bar, and you strike while it is inside the
 * highlighted zone. Three good strikes land it (+1 Fish, credited like
 * any other gathered good via `recordHarvestForResource`); two bad ones
 * and it throws the hook. Each good strike makes the zone narrower and
 * the marker quicker. Miss the bite and it gets away.
 *
 * Over deep water with a shark about (`sharks.ts`), about one bite in ten
 * is the shark: a harder fight (five strikes, a smaller and faster zone)
 * for +1 Shark, and a landed shark is gone from the sea for everyone. Deeper water bites sooner than the shallows, and a boat making
 * more than 1.5 m/s trails the line too fast for anything to take it.
 *
 * A rod drawn in the Lab (`rodCraft.ts`) fishes by its own materials, and
 * its sharks are no matter of luck: one that swims within the rod's range
 * of the float comes for the bait, sooner the closer it is, and no fish
 * bites meanwhile. The farther off it came from, the more line it runs out
 * with, and a stronger rod wins more with every strike.
 *
 * The bite times are drawn per cast from an injectable random source, on
 * this device only: fishing is a local activity like rowing's Food spend.
 * The fish themselves are shared (`seaLife.ts`): cast where a school is
 * swimming under the boat and the wait drops to a few seconds.
 */

import { railHalfWidthAt } from './boatHull';
import type { RodHandling } from './rodCraft';
import { SHARK_BITE_CHANCE } from './sharks';

/** Rod holders (boat frame x, z): port and starboard, forward of the mast. */
const ROD_Z = -3.2;
const ROD_X = Math.max(0.3, railHalfWidthAt(ROD_Z) - 0.45);
export const ROD_SPOTS: ReadonlyArray<[number, number]> = [[-ROD_X, ROD_Z], [ROD_X, ROD_Z]];

/** Mean wait for a bite (s) in deep water and in the shallows. */
export const BITE_WAIT_DEEP_S = 12;
export const BITE_WAIT_SHALLOW_S = 25;
/** Mean wait (s) with a school of fish swimming under the boat. */
export const BITE_WAIT_SCHOOL_S = 5;
/** Depths (m) that count as shallows and as deep water. */
const SHALLOW_M = 3;
const DEEP_M = 15;
/** Seconds the float stays down: time to hook the fish. */
export const BITE_WINDOW_S = 5;
/** Good strikes to land a fish, and bad ones before it throws the hook. */
export const FIGHT_HITS = 3;
export const FIGHT_MISSES = 2;
/** Highlighted zone width (fraction of the bar) for each round. */
export const FIGHT_ZONES: readonly number[] = [0.4, 0.36, 0.32];
/** Seconds for the marker to sweep across the bar and back, first round. */
export const FIGHT_SWEEP_S = 4.8;
/** A shark fights harder: more strikes, a smaller zone, a quicker marker. */
export const SHARK_FIGHT_HITS = 5;
export const SHARK_FIGHT_ZONES: readonly number[] = [0.3, 0.28, 0.26, 0.24, 0.22];
export const SHARK_FIGHT_SWEEP_S = 4;
/** Food for a fish and for a shark. */
export const FISH_FOOD = 1;
export const SHARK_FOOD = 5;
/** Gentle acceleration preserves relaxed food gathering and moderate shark timing. */
const FIGHT_SPEEDUP = 0.95;
const SHARK_FIGHT_SPEEDUP = 0.98;
/** A round with no strike for this long counts as a bad one. */
export const FIGHT_ROUND_S = 12;
/** Seconds a shark takes to come for a Lab rod's bait: right by it, and at the edge of its range. */
export const SHARK_COME_MIN_S = 4;
export const SHARK_COME_MAX_S = 20;
/** Fewest and most good strikes a shark takes on a Lab rod. */
export const ROD_SHARK_MIN_HITS = 3;
export const ROD_SHARK_MAX_HITS = 8;
/** Widest a gold zone may get, whatever the rod. */
const ZONE_MAX = 0.65;
/** Seconds between looks for a shark, and how fast one loses interest in a bait that runs away (per s). */
const SEEK_EVERY_S = 0.25;
const INTEREST_FADE = 0.1;
/** Above this boat speed (m/s) nothing bites. */
export const TROLL_MAX_SPEED = 1.5;
/** Seconds the catch / got-away note stays up. */
const NOTE_S = 2.5;

export type FishingPhase = 'idle' | 'waiting' | 'bite' | 'fight' | 'caught' | 'missed';

export type CatchKind = 'fish' | 'shark';

export interface FishFight {
  /** Good strikes needed, and the zone width for each round. */
  need: number;
  zones: readonly number[];
  hits: number;
  misses: number;
  /** Bad strikes that lose it. */
  maxMisses: number;
  /** Metres of line out when it was hooked (a shark on a Lab rod), else 0. */
  line: number;
  /** Highlighted zone: centre and width as fractions of the bar. */
  zoneC: number;
  zoneW: number;
  /** Shared-clock time this round began, and the marker's sweep time. */
  roundAt: number;
  sweep: number;
  /** Where along its sweep the marker started this round (0..1). */
  start: number;
  /** The last strike and when, for a flash on the bar. */
  last: 'hit' | 'miss' | null;
  lastAt: number;
}

/** A shark and how far (m) it swims from the float. */
export interface NearShark {
  id: string;
  metres: number;
  /** Which way it lies from the float, as a compass point, when that helps to find it. */
  toward?: string;
}

export interface FishingState {
  phase: FishingPhase;
  /** Shared-clock time the phase began. */
  since: number;
  /** When the next bite comes (waiting only). */
  biteAt: number;
  /** True while the boat is too fast for a bite. */
  tooFast: boolean;
  catches: number;
  /** What is on the line (bite, fight, caught): a fish or a shark. */
  on: CatchKind;
  /** The shark on the line, or the one about that could take the bait. */
  sharkId: string | null;
  /** Cast right at that shark: nothing else can take the bait. */
  sharkOnly: boolean;
  /** How the Lab rod on this cast fishes; null for an ordinary rod. */
  rod: RodHandling | null;
  /**
   * The shark nearest a Lab rod's float, and how much of the way it has come
   * for the bait (0..1). Once it sets off, `near` keeps where it came from.
   */
  near: NearShark | null;
  interest: number;
  /** The rod has looked for a shark since this cast. */
  looked: boolean;
  /** The fight while a fish is on (phase 'fight'), else null. */
  fight: FishFight | null;
}

/**
 * Mean seconds to a bite at `depth` metres of water. With a school of
 * fish under the boat (`sea/seaLife.ts`) they come much sooner.
 */
export function meanBiteWait(depth: number, schoolNear = false): number {
  if (schoolNear) return BITE_WAIT_SCHOOL_S;
  const d = Math.max(0, depth);
  const u = Math.min(1, Math.max(0, (d - SHALLOW_M) / (DEEP_M - SHALLOW_M)));
  return BITE_WAIT_SHALLOW_S + (BITE_WAIT_DEEP_S - BITE_WAIT_SHALLOW_S) * u;
}

const state: FishingState = { phase: 'idle', since: 0, biteAt: Infinity, tooFast: false, catches: 0, on: 'fish', sharkId: null, sharkOnly: false, rod: null, near: null, interest: 0, looked: false, fight: null };
let soughtAt = 0;
let rng: () => number = Math.random;
type Reward = (food: number, kind: CatchKind, sharkId: string | null) => void;
let reward: Reward = () => {};
/** Is the saved shark still there to take the bait (deep water, near, not caught)? */
let sharkStillThere: (id: string) => boolean = () => true;
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) {
    try { fn(); } catch { /* ignore */ }
  }
}

export function subscribeFishing(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getFishing(): Readonly<FishingState> {
  return state;
}

/** Where a catch goes (the scene credits Food and records a shark); swapped in tests. */
export function setFishingReward(fn: Reward | null): void {
  reward = fn ?? (() => {});
}

/**
 * How to check, when the bait is taken and when a shark is landed, that
 * the shark saved at the cast is still hookable from where the boat is now
 * (the scene checks depth, distance and the shared catch record).
 */
export function setSharkCheck(fn: ((id: string) => boolean) | null): void {
  sharkStillThere = fn ?? (() => true);
}

/** Random source for bite times; swapped in tests. */
export function setFishingRandom(fn: (() => number) | null): void {
  rng = fn ?? Math.random;
}

function to(phase: FishingPhase, t: number): void {
  state.phase = phase;
  state.since = t;
  if (phase !== 'waiting') state.biteAt = Infinity;
  if (phase !== 'fight') state.fight = null;
  emit();
}

/**
 * Cast at shared time `t` over `depth` metres of water. `sharkId` is a
 * shark close enough to take the bait (`sharks.hookableShark`), if any.
 * `sharkOnly` is a cast at that shark itself. `rod` is the Lab rod in use:
 * its sharks come by where they swim (`updateFishing`), never by chance.
 */
export function cast(t: number, depth: number, schoolNear = false, sharkId: string | null = null, sharkOnly = false, rod: RodHandling | null = null): void {
  state.rod = rod;
  state.near = null;
  state.interest = 0;
  state.looked = false;
  soughtAt = t;
  state.sharkId = rod && !sharkOnly ? null : sharkId;
  state.sharkOnly = sharkOnly;
  state.on = 'fish';
  // Exponential wait: bites come at random, more often in deep water.
  const u = Math.min(0.999999, Math.max(1e-6, rng()));
  state.biteAt = t + 1.5 - Math.log(1 - u) * meanBiteWait(depth, schoolNear) * (rod?.biteWait ?? 1);
  state.phase = 'waiting';
  state.since = t;
  emit();
}

/** A new round of the fight: a fresh zone, the marker set off from an end. */
function newRound(f: FishFight, t: number): void {
  const w = f.zones[Math.min(f.hits, f.zones.length - 1)];
  f.zoneW = w;
  f.zoneC = w / 2 + 0.05 + rng() * (1 - w - 0.1);
  f.roundAt = t;
  f.start = rng() < 0.5 ? 0 : 0.5;
}

/** Marker position along the bar (0..1) at shared time `t`. */
export function markerAt(t: number, f: FishFight | null = state.fight): number {
  if (!f) return 0;
  const k = ((t - f.roundAt) / f.sweep + f.start) % 1;
  const u = k < 0 ? k + 1 : k;
  // Across and back: 0 → 1 → 0 over one sweep.
  return u < 0.5 ? u * 2 : 2 - u * 2;
}

/** True when the marker sits inside the highlighted zone at `t`. */
export function markerInZone(t: number, f: FishFight | null = state.fight): boolean {
  if (!f) return false;
  return Math.abs(markerAt(t, f) - f.zoneC) <= f.zoneW / 2;
}

/**
 * Reel at `t`. While the float is down this hooks the fish and starts the
 * fight (returns false: nothing landed yet). With the line out and no bite
 * it just winds in.
 */
export function reel(t: number): boolean {
  if (state.phase === 'bite' && t - state.since <= BITE_WINDOW_S) {
    const shark = state.on === 'shark';
    const { rod } = state;
    const wide = rod ? (shark ? rod.sharkZone : rod.fishZone) : 1;
    const zones = (shark ? SHARK_FIGHT_ZONES : FIGHT_ZONES).map((z) => Math.min(ZONE_MAX, z * wide));
    // A shark that came for a Lab rod's bait runs back the way it came, and has to be hauled in from there.
    const line = shark && rod && state.near ? state.near.metres : 0;
    const need = !shark ? FIGHT_HITS
      : line > 0 ? Math.max(ROD_SHARK_MIN_HITS, Math.min(ROD_SHARK_MAX_HITS, 2 + Math.ceil(line / rod!.sharkHaul)))
        : SHARK_FIGHT_HITS;
    const f: FishFight = {
      need,
      zones,
      line,
      maxMisses: rod ? (shark ? rod.sharkMisses : rod.fishMisses) : FIGHT_MISSES,
      hits: 0, misses: 0, zoneC: 0.5, zoneW: zones[0], roundAt: t,
      sweep: shark ? SHARK_FIGHT_SWEEP_S * (rod?.sharkSweep ?? 1) : FIGHT_SWEEP_S,
      start: 0, last: null, lastAt: t,
    };
    newRound(f, t);
    state.fight = f;
    to('fight', t);
    return false;
  }
  if (state.phase === 'waiting' || state.phase === 'bite') to('idle', t);
  return false;
}

/** A bad strike (or a round left too long): too many and the fish is off. */
function badStrike(f: FishFight, t: number): 'miss' | 'lost' {
  f.misses++;
  f.last = 'miss';
  f.lastAt = t;
  if (f.misses >= f.maxMisses) { to('missed', t); return 'lost'; }
  newRound(f, t);
  emit();
  return 'miss';
}

/**
 * Strike during the fight at `t`: good inside the highlighted zone, bad
 * outside it. Returns what happened: a good strike, a bad one, the fish
 * landed (+1 Fish), or the fish lost.
 */
export function strike(t: number): 'hit' | 'miss' | 'landed' | 'lost' | null {
  const f = state.fight;
  if (state.phase !== 'fight' || !f) return null;
  if (!markerInZone(t, f)) return badStrike(f, t);
  f.hits++;
  f.last = 'hit';
  f.lastAt = t;
  if (f.hits >= f.need) {
    // Someone else landed this shark mid-fight: the line comes up empty.
    if (state.on === 'shark' && (!state.sharkId || !sharkStillThere(state.sharkId))) {
      f.last = 'miss';
      to('missed', t);
      return 'lost';
    }
    state.catches++;
    const shark = state.on === 'shark';
    try { reward(shark ? SHARK_FOOD : FISH_FOOD, state.on, shark ? state.sharkId : null); } catch { /* ignore */ }
    to('caught', t);
    return 'landed';
  }
  f.sweep *= state.on === 'shark' ? SHARK_FIGHT_SPEEDUP : FIGHT_SPEEDUP;
  newRound(f, t);
  emit();
  return 'hit';
}

/** The one press: cast, hook, strike, or wind in, as the moment needs. */
export function castOrReel(t: number, depth: number, schoolNear = false, sharkId: string | null = null, sharkOnly = false, rod: RodHandling | null = null): void {
  if (state.phase === 'fight') strike(t);
  else if (state.phase === 'waiting' || state.phase === 'bite') reel(t);
  else cast(t, depth, schoolNear, sharkId, sharkOnly, rod);
}

/** Metres of line still to win back in this fight (a shark on a Lab rod), else 0. */
export function lineLeft(f: FishFight | null = state.fight): number {
  return f ? f.line * (1 - f.hits / f.need) : 0;
}

/** How far (m) the shark coming for a Lab rod's bait still has to swim. */
export function sharkComing(f: Pick<FishingState, 'near' | 'interest'> = state): number {
  return f.near ? f.near.metres * (1 - f.interest) : 0;
}

/**
 * A Lab rod's bait in the water: a shark that swims into the rod's range
 * comes for it, and keeps coming unless the boat outruns it or somebody else
 * lands it. Returns true once it bites.
 */
function drawShark(t: number, fast: boolean, seek: () => NearShark | null): boolean {
  const { rod } = state;
  const dt = t - soughtAt;
  if (!rod || (dt >= 0 && dt < SEEK_EVERY_S)) return false;
  soughtAt = t;
  const step = Math.min(1, Math.max(0, dt));
  // `near` stays as it was when the shark set off: how far it came.
  if (state.near && state.interest > 0 && !sharkStillThere(state.near.id)) state.interest = 0;
  if (state.interest <= 0) state.near = seek();
  state.looked = true;
  const { near } = state;
  if (near && !fast && (state.interest > 0 || near.metres <= rod.sharkRange)) {
    const far = near.metres / rod.sharkRange;
    state.interest = Math.min(1, state.interest + step / (SHARK_COME_MIN_S + (SHARK_COME_MAX_S - SHARK_COME_MIN_S) * far));
    // Fish keep clear while a shark is coming.
    state.biteAt = Math.max(state.biteAt, t + 1.5);
    if (state.interest >= 1) {
      state.on = 'shark';
      state.sharkId = near.id;
      to('bite', t);
      return true;
    }
  } else {
    state.interest = Math.max(0, state.interest - step * INTEREST_FADE);
  }
  emit();
  return false;
}

/**
 * Advance at shared time `t` with the boat making `speed` m/s. `seek` finds
 * the shark nearest the float; only a Lab rod asks for it.
 */
export function updateFishing(t: number, speed: number, seek?: () => NearShark | null): void {
  const fast = Math.abs(speed) > TROLL_MAX_SPEED;
  if (fast !== state.tooFast) { state.tooFast = fast; emit(); }
  if (state.phase === 'waiting') {
    if (seek && state.rod && !state.sharkOnly && drawShark(t, fast, seek)) return;
    // A fast boat drags the bite time along with it.
    if (fast) state.biteAt = Math.max(state.biteAt, t + 1.5);
    else if (t >= state.biteAt) {
      // A shark about takes the bait now and then.
      const id = state.sharkId;
      state.on = id && (state.sharkOnly || rng() < SHARK_BITE_CHANCE) && sharkStillThere(id) ? 'shark' : 'fish';
      // Cast at a shark that has gone since: nothing is there to bite.
      to(state.sharkOnly && state.on !== 'shark' ? 'missed' : 'bite', t);
    }
  } else if (state.phase === 'bite' && t - state.since > BITE_WINDOW_S) {
    to('missed', t);
  } else if (state.phase === 'fight' && state.fight && t - state.fight.roundAt > FIGHT_ROUND_S) {
    badStrike(state.fight, t);
  } else if ((state.phase === 'caught' || state.phase === 'missed') && t - state.since > NOTE_S) {
    to('idle', t);
  }
}

/** Put the rod down (leaving the station). */
export function stopFishing(t = 0): void {
  if (state.phase !== 'idle') to('idle', t);
}

export function _resetFishingForTest(): void {
  state.phase = 'idle';
  state.since = 0;
  state.biteAt = Infinity;
  state.tooFast = false;
  state.catches = 0;
  state.fight = null;
  state.on = 'fish';
  state.sharkId = null;
  state.sharkOnly = false;
  state.rod = null;
  state.near = null;
  state.interest = 0;
  state.looked = false;
  soughtAt = 0;
  sharkStillThere = () => true;
  rng = Math.random;
  reward = () => {};
}
