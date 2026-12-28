/**
 * villageLife — the villagers' evolving lives, for the Game pick.
 *
 * `villageNeeds.ts` starts every solar day from the same rested state. Here a
 * villager carries its state on from one day to the next: thirst, hunger and
 * fatigue, and with them health, sleep debt, the food it has put by, how far
 * its body clock has drifted, and how much it has come to like keeping the
 * bar. Each step it does what is most worth doing: first what keeps it alive,
 * then the village's work, then a night out.
 *
 *  - Hunger, thirst and lost sleep wear health down. Met needs build it up.
 *    Poor health takes the pull out of work and play alike.
 *  - The bar, the gaming table, the arcade, the film upstairs and the village
 *    circle are choices, weighed against its needs. Nobody has to go.
 *  - Two founders a night may go down to the beach after sharks, which feeds
 *    them too, but it is weighed like any evening out: a tired one goes to bed.
 *  - A late night out moves its body clock a little later, morning work a
 *    little earlier. Nothing caps that, so a villager can become a night owl.
 *  - Nobody is put on a rota for the bar. Whoever is most drawn to it and fit
 *    for it offers each evening, and serving makes the draw stronger. Over
 *    time someone becomes the bartender, and somebody else takes over when
 *    that one is worn out.
 *
 * Everything is rolled forward day by day from the first day the founders all
 * had homes, using only names, personalities and the solar day, and only
 * + − × ÷ and comparisons, which every browser rounds alike. So devices that
 * roll the same days reach the same lives with nothing sent. Payments on the
 * ledger and stores kept per device never feed into it. Changing any number
 * here rewrites every villager's history.
 */
import { hash01 } from './npcIdentity';
import {
  BEDTIME_H, FOOD_WORK, NEED_STEP_H, WORK, metabolism, stepNeeds, wakeHour, workDrives,
  type NeedSegment, type NeedState,
} from './villageNeeds';
import type { NpcDrive, PersonalitySeed } from './npcTypes';
import type { PubRole } from './villagePub';

export interface Body extends NeedState {
  /** 1 well, 0 worn out. */
  health: number;
  /** Sleep it owes: 0 none, 1 as bad as it gets. */
  sleepDebt: number;
}

export interface LifeState extends Body {
  /** Meals put by at home. */
  larder: number;
  /** Solar hours its body clock runs later than when it came to the village. No limit either way. */
  drift: number;
  /** How drawn it is to keeping the bar, 0 to 1. */
  keeping: number;
  /** Evenings in a row it has kept it. */
  streak: number;
  /** What it was doing at midnight, so the day carries on from there. */
  doing: Choice;
  /** Steps spent on that. */
  held: number;
  /** Since it last slept: pieces of work, its garden, its stroll. */
  bouts: number;
  tended: boolean;
  strolled: boolean;
}

/** A way to spend an evening. All but the circle are at the pub. */
export type Leisure = 'circle' | 'counter' | 'table' | 'arcade' | 'film';

interface Choice { drive: NpcDrive; sharks?: true; pub?: 'tend' | Exclude<Leisure, 'circle'> }

export interface LifeVillager { name: string; seed: PersonalitySeed }

/** What a night at the pub offers a villager: its seat there, or the bar to keep. */
export interface Night {
  /** The first evening hour's solar day. */
  night: number;
  /** Seat 0 to 3 at the counter, the gaming table or the arcade. */
  seat: number;
  /** Seat among the pub's guests (`PATRON_SEATS`) to watch the film from. */
  filmSeat: number;
  options: readonly Leisure[];
  keeps: boolean;
  /** Its place on the beach, on a night it may fish for sharks. */
  sharks?: number;
}

/** The pub's evening starts, and its night ends, at these solar hours. */
export const PUB_FROM_H = 18;
export const PUB_UNTIL_H = 6;
/** Sun-up and sundown, for work out of doors. */
const LIGHT_FROM_H = 5.5;
const LIGHT_UNTIL_H = 19;

/** Nobody goes out before this hour of its own body clock, except to keep the bar. */
const LEISURE_FROM_H = 15;

/** Too worn out, or too hungry, to think of an evening out. */
const POORLY = 0.35;
const EXHAUSTED = 0.8;
const STARVING = 0.6;

/** Sharks are inshore, and worth going out for, between these solar hours. */
const SHARKS_FROM_H = 20;
const SHARKS_UNTIL_H = 4;

const MEALS_KEPT = 4;
/** Meals an hour's hunting or fishing brings home, and an hour in the garden. */
const FOOD_PER_H = 0.9;
/** Hours of play or service after `LATE_H` on its body clock, and of work before `EARLY_H`, move the clock by this share. */
const LATE_PULL = 0.08;
const EARLY_PULL = 0.05;
const LATE_H = 20;
const EARLY_H = 9;
/** Hours behind the bar after this on its body clock move it later. */
const LATE_SERVICE_H = 18;
/** An evening behind the bar adds this share of what is left, an hour. A day without fades it by this. */
const KEEPING_GROWS = 0.008;
const KEEPING_FADES = 0.996;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const pos = (n: number) => (n > 0 ? n : 0);
const mod24 = (h: number) => { const r = h % 24; return r < 0 ? r + 24 : r; };

/** The village evening an hour of `day` belongs to: the small hours still belong to the night before. */
export const nightOf = (day: number, hour: number): number => (hour < 12 ? day - 1 : day);

const APPEAL: Record<Leisure, (s: PersonalitySeed) => number> = {
  circle: (s) => 0.5 + 0.12 * pos(s.relationalWarmth),
  counter: (s) => 0.52 + 0.14 * pos(s.relationalWarmth),
  table: (s) => 0.5 + 0.2 * pos(s.riskTolerance),
  arcade: (s) => 0.5 + 0.2 * pos(s.curiosity),
  film: (s) => 0.49 + 0.16 * pos(s.empathy),
};

/** A villager as it is when its evolving life starts: rested, fed and at home in bed. */
export function newLife(v: LifeVillager): LifeState {
  return {
    thirst: 0.2, hunger: 0.2, fatigue: 0.5, health: 1, sleepDebt: 0.3, larder: 2, drift: 0,
    keeping: 0.1 + 0.15 * pos(v.seed.relationalWarmth),
    streak: 0, doing: { drive: 'rest' }, held: 1, bouts: 0, tended: false, strolled: false,
  };
}

/** How ready it is to keep the bar on `night`. The readiest founder offers. */
export function readiness(v: LifeVillager, s: LifeState, night: number): number {
  // Hours of its body's day left when the bar opens: a night owl has more.
  const left = clamp01((mod24(BEDTIME_H + s.drift - PUB_FROM_H) + 1) / 12);
  // After enough evenings in a row anybody wants a night off, and a neighbour stands in.
  return s.keeping - 0.13 * s.streak + 0.2 * left + 0.5 * (s.health - 1) - 0.35 * s.sleepDebt + 0.25 * hash01(`${v.name}:${night}:keeper`);
}

/**
 * One solar day of `v`'s life from `start`: what it does, and how it is at the
 * end. `nights` are the evening still going at midnight and the one to come.
 */
export function liveDay(v: LifeVillager, start: LifeState, day: number, nights: readonly [Night, Night]): { segments: NeedSegment[]; end: LifeState } {
  const { name, seed } = v;
  const m = metabolism(name);
  const [fav, other] = workDrives(seed);
  const foodWork = FOOD_WORK.has(fav) ? fav : other;
  const diligence = 0.44 + 0.08 * hash01(`${name}:diligence`);
  const wake = wakeHour(name);
  const gardenTurn = hash01(`${name}:gardener`) < 0.5 ? 0 : 1;
  const gardenHours = 1 + hash01(`${name}:${day}:gardening`);

  const s: LifeState = { ...start };
  const segments: NeedSegment[] = [];
  /** Hours given to each way of spending the evening, which grows stale. */
  let spent: Partial<Record<Leisure, number>> = {};
  let served = 0;
  let sharking = 0;
  const mood = nights.map((n) => new Map(n.options.map((o) => [o, APPEAL[o](seed) + 0.12 * hash01(`${name}:${n.night}:${o}`)])));

  const pickWork = (): NpcDrive => {
    if (!s.tended && s.bouts >= gardenTurn) { s.tended = true; return 'grow'; }
    s.bouts += 1;
    if (s.hunger >= 0.3 || s.larder < 1) return foodWork;
    if (s.bouts > 1 && !s.strolled) { s.strolled = true; s.bouts -= 1; return 'explore'; }
    return ((s.bouts + day) & 1) === 1 ? fav : other;
  };

  const choose = (hour: number, night: Night): Choice => {
    const body = mod24(hour - s.drift);
    const bedtime = body >= BEDTIME_H || body < wake;
    const past = bedtime ? mod24(body - BEDTIME_H) : 0;
    const now = s.doing.drive;
    const asleep = now === 'rest';
    const vigour = 0.5 + 0.5 * s.health;

    // What keeps it alive. With nothing at home to eat, hunger sends it out for food instead.
    const drink = s.thirst * 1.2;
    const eat = s.larder > 0.05 ? s.hunger * 1.15 : 0;
    const forage = s.larder > 0.05 ? 0 : s.hunger * 1.1;
    const rest = s.fatigue * 0.6 + 0.2 * s.sleepDebt + 0.3 * (1 - s.health) + 1.5 * pos(s.fatigue - 0.85)
      + (bedtime ? 0.1 + 0.18 * past : 0);

    // Asleep it stays so until its body clock says morning, or a need wakes it.
    if (asleep && bedtime && s.thirst < 0.85 && s.hunger < 0.85) return s.doing;
    if (asleep && s.fatigue > 0.3 && drink < rest + 0.1 && eat < rest + 0.1) return s.doing;
    if (now === 'drink' && s.thirst > 0.08) return s.doing;
    if (now === 'eat' && s.hunger > 0.08 && s.larder > 0) return s.doing;

    // The village's work, poorer in the dark and past bedtime.
    const light = hour >= LIGHT_FROM_H && hour < LIGHT_UNTIL_H;
    const work = bedtime ? 0 : diligence * vigour * (light && body < PUB_FROM_H ? 1 : 0.7);
    const urgent = Math.max(drink, eat, forage, rest);
    if (WORK.has(now) && work > 0 && s.thirst < 0.62 && s.hunger < 0.62) {
      const longest = now === 'grow' ? gardenHours : 3;
      const hours = s.held * NEED_STEP_H;
      if (hours < longest && (hours < 1.5 || urgent < work)) return s.doing;
    }

    let best: Choice = { drive: 'rest' };
    let score = rest;
    const offer = (c: Choice, worth: number) => { if (worth > score) { best = c; score = worth; } };
    offer({ drive: 'drink' }, drink);
    offer({ drive: 'eat' }, eat);
    offer({ drive: foodWork }, forage);

    // An evening out, if it is up to one.
    const evening = (hour >= PUB_FROM_H || hour < PUB_UNTIL_H) && (night.keeps || body >= LEISURE_FROM_H || body < 5);
    if (evening && s.health > POORLY && s.fatigue < EXHAUSTED && s.hunger < STARVING && s.thirst < STARVING) {
      const spirits = vigour * (1 - 0.6 * pos(s.fatigue - 0.5)) ;
      if (night.keeps) offer({ drive: 'socialise', pub: 'tend' }, (0.7 + 0.15 * s.keeping) * spirits);
      if (night.sharks !== undefined && !night.keeps && (hour >= SHARKS_FROM_H || hour < SHARKS_UNTIL_H)) {
        const draw = 0.68 + 0.1 * pos(seed.riskTolerance) + (s.larder < 1 ? 0.1 : 0) - 0.05 * sharking;
        offer({ drive: 'fish', sharks: true }, (draw + (s.doing.sharks ? 0.06 : 0)) * spirits);
      }
      for (const o of night.options) {
        // Out under the stars only while there is some light left.
        if (o === 'circle' && !(hour >= PUB_FROM_H && hour < BEDTIME_H)) continue;
        const pub = o === 'circle' ? undefined : o;
        const here = now === 'socialise' && s.doing.pub === pub;
        const worth = mood[night === nights[0] ? 0 : 1].get(o)! - 0.14 * (spent[o] ?? 0) + (here ? 0.06 : 0);
        offer(pub ? { drive: 'socialise', pub } : { drive: 'socialise' }, worth * spirits);
      }
    }
    if (work > score) return { drive: pickWork() };
    return best;
  };

  for (let i = 0; i * NEED_STEP_H < 24; i++) {
    const hour = i * NEED_STEP_H;
    const night = hour < 12 ? nights[0] : nights[1];
    if (hour === 12) { spent = {}; sharking = 0; }
    const next = choose(hour, night);
    if (next.drive !== s.doing.drive || next.pub !== s.doing.pub || next.sharks !== s.doing.sharks) {
      // Up from a real sleep: a new day's garden, stroll and work.
      if (s.doing.drive === 'rest' && s.held * NEED_STEP_H >= 3) { s.bouts = 0; s.tended = false; s.strolled = false; }
      s.held = 0;
      s.doing = next;
    }
    if (i === 0 || s.held === 0) {
      segments.push({
        start: hour, drive: next.drive, duty: false, evolved: true,
        needs: { thirst: s.thirst, hunger: s.hunger, fatigue: s.fatigue }, health: s.health,
        ...(next.pub ? { pub: placeOf(next.pub, night) } : {}),
        ...(next.sharks ? { sharks: night.sharks } : {}),
      });
    }
    live(s, m, mod24(hour - s.drift));
    if (next.sharks) sharking += NEED_STEP_H;
    if (next.drive === 'socialise') {
      const o = next.pub ?? 'circle';
      if (o === 'tend') served += NEED_STEP_H;
      else spent[o] = (spent[o] ?? 0) + NEED_STEP_H;
    }
    s.held += 1;
  }
  // Serving grows on a villager, and fades slowly while it doesn't.
  s.keeping = served > 0 ? s.keeping + KEEPING_GROWS * served * (1 - s.keeping) : s.keeping * KEEPING_FADES;
  s.streak = nights[1].keeps ? s.streak + 1 : 0;
  return { segments, end: s };
}

/** One step of the body, whatever it is doing. */
function live(s: LifeState, m: number, body: number): void {
  const dt = NEED_STEP_H;
  const { drive, pub } = s.doing;
  const settled = s.held > 0;
  const hungerBefore = s.hunger;
  const next = stepNeeds(s, drive, settled, m);
  // A meal comes out of the larder, and a small glass at the counter helps a little.
  if (drive === 'eat' && settled) s.larder = pos(s.larder - pos(hungerBefore - next.hunger));
  if (settled && (FOOD_WORK.has(drive) || drive === 'grow')) s.larder = Math.min(MEALS_KEPT, s.larder + FOOD_PER_H * (0.4 + 0.6 * s.health) * dt);
  s.thirst = pub === 'counter' && settled ? clamp01(next.thirst - 0.3 * dt) : next.thirst;
  s.hunger = next.hunger;
  s.fatigue = next.fatigue;
  s.sleepDebt = clamp01(s.sleepDebt + (drive === 'rest' ? -0.07 : 0.032) * dt);

  const harm = 0.05 * pos(s.thirst - 0.55) + 0.04 * pos(s.hunger - 0.55) + 0.04 * pos(s.fatigue - 0.65) + 0.05 * pos(s.sleepDebt - 0.45);
  const well = s.thirst < 0.6 && s.hunger < 0.6 && s.fatigue < 0.7 && s.sleepDebt < 0.6;
  s.health = clamp01(s.health - harm * dt + (well ? 0.015 * (1 - s.health) * dt : 0));

  if (drive === 'socialise' && (pub === 'tend' ? body >= LATE_SERVICE_H || body < 5 : body >= LATE_H || body < 5)) s.drift += LATE_PULL * dt;
  else if (WORK.has(drive) && body >= 5 && body < EARLY_H) s.drift -= EARLY_PULL * dt;
}

/** The founder's or guest's place at the pub, in the words `villagePub.ts` uses. */
function placeOf(pub: NonNullable<Choice['pub']>, { seat, filmSeat }: Night): { role: PubRole; phase: number } {
  switch (pub) {
    case 'tend': return { role: { kind: 'bartender' }, phase: 0 };
    case 'counter': return { role: { kind: 'party', seat }, phase: 0 };
    case 'table': return { role: { kind: 'party', seat }, phase: 1 };
    case 'arcade': return { role: { kind: 'party', seat }, phase: 2 };
    case 'film': return { role: { kind: 'patron', seat: filmSeat }, phase: 0 };
  }
}

// ── Rolling the village forward ──────────────────────────────────────────

/** Seats 0 and 1 of the pub's guests are at its little table, the rest in the lounge upstairs. */
const LOUNGE_FROM = 2;
const LOUNGE_FOUNDERS = 4;
const LOUNGE_REST = 4;
const GROUP = 4;
const DOWNSTAIRS: readonly Leisure[] = ['circle', 'counter', 'table'];
const UPSTAIRS: readonly Leisure[] = ['circle', 'arcade', 'film'];
const GUESTS: readonly Leisure[] = ['circle', 'film'];

/**
 * A founder's place on `night`. Four have seats downstairs and four upstairs,
 * and it changes every night, so no two are ever given the same seat.
 */
function founderNight(index: number, night: number, keeper: number, sharks: boolean): Night {
  const n = (((index + night * 3) % 8) + 8) % 8;
  const down = n < GROUP;
  const seat = n % GROUP;
  // The last of each four has a place on the beach as well.
  const beach = sharks && seat === GROUP - 1 ? { sharks: down ? 0 : 1 } : {};
  return { night, seat, filmSeat: seat + LOUNGE_FROM, options: down ? DOWNSTAIRS : UPSTAIRS, keeps: index === keeper, ...beach };
}

/** A village-born villager's place: a seat for the night, clear of the founders'. */
function guestNight(name: string, night: number): Night {
  const k = Math.floor(hash01(`${name}:${night}:pub-seat`) * (LOUNGE_FROM + LOUNGE_REST));
  return { night, seat: 0, filmSeat: k < LOUNGE_FROM ? k : k + LOUNGE_FOUNDERS, options: GUESTS, keeps: false };
}

interface Day {
  /** How everybody was as the day began. */
  states: LifeState[];
  segments: NeedSegment[][];
  /** Index of the founder who offers to keep the bar this evening. */
  keeper: number;
}
/** How everybody was at the end of a day, and who kept the bar that night. */
type End = Pick<Day, 'states' | 'keeper'>;

/** Days kept whole, and how far apart the states kept for going back are. */
const DAYS_KEPT = 24;
const MARK_DAYS = 64;

/** Villagers whose days are lived together from solar day `from`: the founders, or one born later. */
export class LifeRoll {
  private days = new Map<number, Day>();
  private ends = new Map<number, End>();
  private marks = new Map<number, End>();

  constructor(private readonly who: readonly LifeVillager[], readonly from: number, private readonly founders: boolean, private readonly sharksFrom = Infinity) {
    this.marks.set(from, { states: who.map(newLife), keeper: -1 });
  }

  day(d: number): Day {
    const hit = this.days.get(d);
    if (hit) return hit;
    // From the last day kept, or the last mark, before it.
    let at = this.from;
    for (const k of this.marks.keys()) if (k <= d && k > at) at = k;
    let { states, keeper } = this.marks.get(at)!;
    for (const [k, end] of this.ends) if (k < d && k >= at) { at = k + 1; ({ states, keeper } = end); }
    let out: Day | null = null;
    for (let day = at; day <= d; day++) {
      if (day % MARK_DAYS === 0) this.marks.set(day, { states, keeper });
      const last = keeper;
      keeper = this.founders ? this.offers(states, day) : -1;
      const tonight = keeper;
      const lived = this.who.map((v, i) => liveDay(v, states[i], day, [this.night(v, i, day - 1, last), this.night(v, i, day, tonight)]));
      out = { states, keeper, segments: lived.map((l) => l.segments) };
      states = lived.map((l) => l.end);
      this.days.set(day, out);
      this.ends.set(day, { states, keeper });
      if (this.days.size > DAYS_KEPT) {
        const oldest = this.days.keys().next().value as number;
        this.days.delete(oldest);
        this.ends.delete(oldest);
      }
    }
    return out!;
  }

  private night(v: LifeVillager, i: number, night: number, keeper: number): Night {
    return this.founders ? founderNight(i, night, keeper, night >= this.sharksFrom) : guestNight(v.name, night);
  }

  private offers(states: readonly LifeState[], night: number): number {
    let best = 0;
    let most = -Infinity;
    states.forEach((s, i) => {
      const r = readiness(this.who[i], s, night);
      if (r > most) { most = r; best = i; }
    });
    return best;
  }
}
