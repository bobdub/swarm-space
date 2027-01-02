/**
 * emberAnimals — the beasts of Ember's Brew live: Jill's cows, Dot's wolf and
 * its pack ("a bigger meal for his pack"), and the frog and the toad by
 * their bridges. They keep the look and the places the books give them, and
 * live by the rules of the land's hens (`land/chickens.ts`):
 *
 *   - each goes its own rounds from the spot the story gives it, stopping to
 *     feed, and rests there for the other part of the island's day;
 *   - it has a young one while it is old, which grows up beside it and takes
 *     its place when it dies;
 *   - a knife can catch it, for everyone. The event is the hens' own
 *     (`hen-caught`), so older devices pass it on, and it is forgotten within
 *     the hour: by then a young one has been born there and is grown.
 *
 * All of it is a pure function of the shared clock and those events. Nothing
 * else is sent, and nothing is stored.
 */
import { listNatureEvents, subscribeNatureEvents } from '@/lib/world/natureEventsStore';
import { networkNow } from '@/lib/time/networkClock';
import { GAME_HOUR_SECONDS, getEarthPoseTime, type Vec3 } from '../earth';
import { groundElevationAt } from '../groundHeight';
import { hoursSince, solarHourAt } from '../nature/wildClock';
import { hash01 } from '../npc/npcIdentity';
import type { DeckSurface } from '../sea/deckSupport';
import { EMBER_PROPS, emberIsleNormal, emberMetres, planMetres } from './emberIslePlan';
import { isClearWay } from './emberPaths';
import { emberWaterDepthAt } from './emberWater';

export type EmberAnimalKind = 'cow' | 'wolf' | 'frog' | 'toad';
interface Kind {
  /** How many live round the story's spot, besides the ones the plan places. */
  more: number;
  /** How far it goes from its spot, its walk (m/s), and how high its spot lies over the ground (m). */
  roamM: number; paceMps: number; seatM: number;
  /** It is about from this solar hour on, for so many hours. */
  upH: number; aboutH: number;
  /** Days from one birth to the next, and to be grown. */
  lifeDays: number; growDays: number;
  /** Half its width, for whoever walks into it (0: it is stepped over), and half its length. */
  bodyM: number; halfLongM: number;
  /** How far from its mother a young one keeps (m). */
  besideM: number;
  food: number; name: string; young: string;
}
export const EMBER_ANIMAL_KINDS: Record<EmberAnimalKind, Kind> = {
  cow: { more: 0, roamM: 16, paceMps: 0.7, seatM: 0, upH: 5.5, aboutH: 15, lifeDays: 20, growDays: 4, bodyM: 0.45, halfLongM: 0.6, besideM: 1.8, food: 8, name: 'cow', young: 'calf' },
  wolf: { more: 2, roamM: 18, paceMps: 1.5, seatM: 0, upH: 16.5, aboutH: 16, lifeDays: 14, growDays: 3, bodyM: 0.3, halfLongM: 0.3, besideM: 1, food: 3, name: 'wolf', young: 'cub' },
  frog: { more: 2, roamM: 5, paceMps: 0.8, seatM: 0.24, upH: 16, aboutH: 17, lifeDays: 8, growDays: 2, bodyM: 0, halfLongM: 0, besideM: 0.85, food: 1, name: 'frog', young: 'young frog' },
  toad: { more: 2, roamM: 5, paceMps: 0.5, seatM: 0.4, upH: 17, aboutH: 15, lifeDays: 8, growDays: 2, bodyM: 0, halfLongM: 0, besideM: 0.85, food: 1, name: 'toad', young: 'young toad' },
};

/** One place in a herd, always filled: who is in it changes. */
interface Place { id: string; kind: EmberAnimalKind; home: [number, number]; /** The way it faces at home, on the ground plan. */ turn: number; seatM: number; round: Round; /** Where its young one keeps, from it: always the same way, so that it too has a clear path. */ young: [number, number] }
interface Round { stops: { at: [number, number]; from: number; stayS: number }[]; totalS: number }

/** Straight from `a` to `b` on dry ground. A bridge is for people. */
function isDryWay(a: readonly [number, number], b: readonly [number, number], free?: (x: number, z: number) => boolean): boolean {
  const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.35);
  for (let i = 0; i <= steps; i++) if (emberWaterDepthAt(emberIsleNormal(a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps)) > 0) return false;
  return isClearWay(a, b, free);
}

const shifted = (p: readonly [number, number], by: readonly [number, number]): [number, number] => [p[0] + by[0], p[1] + by[1]];

/** The side of it on which there is room for a young one at home. */
function youngSide(id: string, kind: Kind, home: [number, number]): [number, number] {
  const start = hash01(`${id}:young`) * Math.PI * 2;
  for (let i = 0; i < 12; i++) {
    const a = start + (i / 12) * Math.PI * 2, by: [number, number] = [Math.cos(a) * kind.besideM, Math.sin(a) * kind.besideM];
    const p = shifted(home, by);
    if (isDryWay(p, shifted(p, [0.4, 0])) && isDryWay(p, shifted(p, [-0.4, 0]))) return by;
  }
  return [0, 0];
}

function roundFor(id: string, kind: Kind, home: [number, number], young: [number, number]): Round {
  // Its own seat is no hindrance to it.
  const free = (x: number, z: number) => Math.hypot(x - home[0], z - home[1]) < 1;
  const at: [number, number][] = [home];
  const start = hash01(`${id}:start`) * Math.PI * 2;
  for (let i = 0; i < 9; i++) {
    const a = start + ((i + 0.8 * hash01(`${id}:a${i}`)) / 9) * Math.PI * 2, d = kind.roamM * (0.3 + 0.7 * hash01(`${id}:d${i}`));
    const p: [number, number] = [home[0] + Math.cos(a) * d, home[1] + Math.sin(a) * d];
    // It must be able to go on to there, and home from there.
    // And so must a young one beside it.
    const last = at[at.length - 1], [y, yLast, yHome] = [p, last, home].map((q) => shifted(q, young));
    if (isDryWay(last, p, free) && isDryWay(p, home, free) && isDryWay(yLast, y) && isDryWay(y, yHome)) at.push(p);
  }
  let from = 0;
  const stops = at.map((p, i) => {
    const stayS = 12 + 30 * hash01(`${id}:s${i}`), next = at[(i + 1) % at.length];
    const stop = { at: p, from, stayS };
    from += stayS + Math.hypot(next[0] - p[0], next[1] - p[1]) / kind.paceMps;
    return stop;
  });
  return { stops, totalS: from };
}

let places: readonly Place[] | null = null;
export function emberAnimalPlaces(): readonly Place[] {
  if (places) return places;
  const out: Place[] = [];
  for (const p of EMBER_PROPS) {
    if (!(p.kind in EMBER_ANIMAL_KINDS)) continue;
    const name = p.kind as EmberAnimalKind, kind = EMBER_ANIMAL_KINDS[name], spot = planMetres(p.at);
    for (let i = 0, placed = 0; placed <= kind.more && i < 40; i++) {
      const id = `ember-animal:${p.id}:${i}`;
      const a = hash01(`${id}:where`) * Math.PI * 2, d = i ? 1.6 + 1.6 * hash01(`${id}:far`) : 0;
      const home: [number, number] = [spot[0] + Math.cos(a) * d, spot[1] + Math.sin(a) * d];
      if (i && (!isDryWay(home, [home[0] + 0.7, home[1]]) || out.some((o) => Math.hypot(o.home[0] - home[0], o.home[1] - home[1]) < 1.3))) continue;
      const young = youngSide(id, kind, home);
      out.push({ id, kind: name, home, turn: (p.turn ?? 0) + (i ? a : 0), seatM: i ? 0 : kind.seatM, round: roundFor(id, kind, home, young), young });
      placed++;
    }
  }
  return places = out;
}

// ── Where each is ──────────────────────────────────────────────────────

export interface AnimalPose {
  m: [number, number]; normal: Vec3; elevation: number;
  /** The way it faces, on the ground plan. */
  dir: [number, number];
  act: 'rest' | 'feed' | 'walk';
  /** Metres gone on this walk. */
  gone: number;
}

const poseAt = (m: [number, number], dir: [number, number], act: AnimalPose['act'], gone = 0, up = 0): AnimalPose => {
  const normal = emberIsleNormal(m[0], m[1]);
  return { m, normal, elevation: groundElevationAt(normal) + up, dir, act, gone };
};

/** Where whoever holds this place is at shared epoch `seconds`. */
export function animalPoseAt(p: Place, seconds: number): AnimalPose {
  const kind = EMBER_ANIMAL_KINDS[p.kind], { stops, totalS } = p.round;
  const facing: [number, number] = [Math.sin(p.turn), -Math.cos(p.turn)];
  const up = kind.upH + (hash01(`${p.id}:up`) - 0.5);
  const since = hoursSince(solarHourAt(emberIsleNormal(p.home[0], p.home[1]), seconds), up) * GAME_HOUR_SECONDS;
  // Whole rounds only, so that it is home again when its day ends.
  if (since >= Math.floor((kind.aboutH * GAME_HOUR_SECONDS) / totalS) * totalS || stops.length < 2) return poseAt(p.home, facing, 'rest', 0, p.seatM);
  const t = since % totalS;
  let k = stops.length - 1;
  while (stops[k].from > t) k--;
  const here = stops[k], next = stops[(k + 1) % stops.length], last = stops[(k + stops.length - 1) % stops.length];
  const way: [number, number] = [next.at[0] - here.at[0], next.at[1] - here.at[1]], l = Math.hypot(...way);
  const gone = (t - here.from - here.stayS) * kind.paceMps;
  if (gone > 0) {
    const m: [number, number] = [here.at[0] + (way[0] * gone) / l, here.at[1] + (way[1] * gone) / l];
    const up = k === 0 ? 1 - gone / 0.7 : k === stops.length - 1 ? 1 - (l - gone) / 0.7 : 0;
    return poseAt(m, [way[0] / l, way[1] / l], 'walk', gone, p.seatM * Math.max(0, up));
  }
  const came = [here.at[0] - last.at[0], here.at[1] - last.at[1]], cl = Math.hypot(came[0], came[1]);
  return poseAt(here.at, k === 0 ? facing : [came[0] / cl, came[1] / cl], 'feed', 0, k === 0 ? p.seatM : 0);
}

// ── Who is there ───────────────────────────────────────────────────────

export const ANIMAL_EVENT_ANCHOR = 'ember-animals';
/** After a catch: until a young one is born there, and until it is grown (ms). Both within the hour the event is kept. */
export const ANIMAL_BIRTH_MS = 10 * 60_000, ANIMAL_BACK_MS = 50 * 60_000;
const DAY_MS = 86_400_000;
/** Newborn size against grown. */
const NEWBORN = 0.35;

export interface EmberAnimal { id: string; place: Place; kind: EmberAnimalKind; /** 1 when grown. */ size: number; /** It goes beside its mother. */ beside: boolean }

let caught: Map<string, number> | null = null;
let listening = false;
function catches(): Map<string, number> {
  if (!listening) { listening = true; subscribeNatureEvents(() => { caught = null; }); }
  if (!caught) {
    caught = new Map();
    for (const e of listNatureEvents(ANIMAL_EVENT_ANCHOR)) if (e.kind === 'hen-caught' && e.at > (caught.get(e.blockId) ?? -Infinity)) caught.set(e.blockId, e.at);
  }
  return caught;
}

export function _resetEmberAnimalsForTest(): void { caught = null; listening = false; }

/** Whoever holds a place at `now` (ms), with its young one, if it has one. */
function livingIn(p: Place, now: number): EmberAnimal[] {
  const kind = EMBER_ANIMAL_KINDS[p.kind], life = kind.lifeDays * DAY_MS, grow = kind.growDays * DAY_MS;
  const age = now + hash01(`${p.id}:born`) * life, n = Math.floor(age / life), since = age - n * life;
  const out: EmberAnimal[] = [];
  const size = (part: number) => NEWBORN + (1 - NEWBORN) * Math.min(1, part);
  // The old one lives until its young one is grown.
  const old = `${p.id}:${since < grow ? n - 1 : n}`, at = catches().get(old);
  const gone = at === undefined || now < at ? Infinity : now - at;
  if (gone === Infinity || gone >= ANIMAL_BACK_MS) out.push({ id: old, place: p, kind: p.kind, size: 1, beside: false });
  else if (gone >= ANIMAL_BIRTH_MS) out.push({ id: `${old}+`, place: p, kind: p.kind, size: size((gone - ANIMAL_BIRTH_MS) / (ANIMAL_BACK_MS - ANIMAL_BIRTH_MS)), beside: false });
  if (since < grow) out.push({ id: `${p.id}:${n}`, place: p, kind: p.kind, size: size(since / grow), beside: true });
  return out;
}

/** Every one of them living at `now` (ms). */
export const emberAnimalsAt = (now = networkNow()): EmberAnimal[] => emberAnimalPlaces().flatMap((p) => livingIn(p, now));

/** Where one of them is: a young one keeps to its mother's side. */
export function emberAnimalPose(a: EmberAnimal, seconds = getEarthPoseTime()): AnimalPose {
  const pose = animalPoseAt(a.place, seconds);
  if (!a.beside) return pose;
  return poseAt(shifted(pose.m, a.place.young), pose.dir, pose.act, pose.gone);
}

/** The nearest grown one within reach of somebody at `n`. */
export function nearestEmberAnimal(n: Vec3, reachM: number, seconds = getEarthPoseTime(), now = networkNow()): { animal: EmberAnimal; pose: AnimalPose } | null {
  const m = emberMetres(n);
  if (!m) return null;
  let best: { animal: EmberAnimal; pose: AnimalPose } | null = null, near = reachM;
  for (const p of emberAnimalPlaces()) {
    if (Math.hypot(p.home[0] - m[0], p.home[1] - m[1]) > EMBER_ANIMAL_KINDS[p.kind].roamM + reachM) continue;
    for (const animal of livingIn(p, now)) {
      if (animal.size < 1) continue;
      const pose = emberAnimalPose(animal, seconds), d = Math.hypot(pose.m[0] - m[0], pose.m[1] - m[1]);
      if (d <= near) { near = d; best = { animal, pose }; }
    }
  }
  return best;
}

/** The big ones are solid to a walker, wherever they are now. */
export function emberAnimalDeck(): DeckSurface {
  return {
    id: 'ember-isle:animals',
    elevationAt: () => null,
    confine(n: Vec3, feet, radius) {
      const m = emberMetres(n);
      if (!m) return null;
      let [x, z] = m, moved = false;
      for (const p of emberAnimalPlaces()) {
        const kind = EMBER_ANIMAL_KINDS[p.kind];
        if (!kind.bodyM || Math.hypot(p.home[0] - x, p.home[1] - z) > kind.roamM + 3) continue;
        for (const a of livingIn(p, networkNow())) {
          if (a.beside) continue;
          const { m: c, dir, elevation } = emberAnimalPose(a);
          if (feet - elevation > 1.3 * a.size) continue;
          const half = kind.halfLongM * a.size, along = Math.max(-half, Math.min(half, (x - c[0]) * dir[0] + (z - c[1]) * dir[1]));
          const [ox, oz] = [x - c[0] - dir[0] * along, z - c[1] - dir[1] * along], away = Math.hypot(ox, oz), reach = kind.bodyM * a.size + radius;
          if (away >= reach || away < 1e-6) continue;
          x += ox * (reach / away - 1); z += oz * (reach / away - 1); moved = true;
        }
      }
      return moved ? emberIsleNormal(x, z) : null;
    },
  };
}
