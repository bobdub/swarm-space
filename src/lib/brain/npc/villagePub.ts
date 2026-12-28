/**
 * villagePub — the villagers' evenings out at the pub, from the shared clock
 * alone.
 *
 * Every evening one of the eight founding villagers keeps the bar, four sit
 * together, and the other three stay by the village circle. The list moves on
 * by one villager a day, so everybody takes a turn behind the counter once in
 * eight days. The four start with a drink at the counter, move to the gaming
 * table for a round, and end the evening in the arcade upstairs. A villager
 * born here comes every other evening and sits at the pub table or upstairs:
 * they come and go, so the bar never waits for one of them.
 *
 * Who, where and when is a pure function of (name, solar day, hour). What the
 * community chest pays for is on the ledger (`villageTab.ts`).
 *
 * Places are in the bar's site frame (r east, f north of its middle, metres).
 */
import { BAR_FORWARD_M, BAR_HALF_D_M, BAR_HALF_W_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import { barStoolOffsets } from '@/lib/pub/barStools';
import { ARCADE_CABINETS, houseInSlot } from '@/lib/pub/pubArcade';
import { LOUNGE_FLOOR, LOUNGE_SEATS, SEAT_H, STAIRS } from '@/lib/pub/pubLounge';
import { hash01 } from './npcIdentity';
import { INITIAL_NPCS } from './seedCommunity';
import { isVillageBorn } from './villageArrival';
import type { PathPoint } from './villagePaths';

/** `siteId` of a villager at the pub. */
export const PUB_SITE_ID = 'pub';
/** Solar hour (villager's clock) from which everyone is on the way home. */
export const PUB_CLOSES_H = 21.25;
/** Solar hours the party moves on: to the counter, the gaming table, the arcade, and home. */
export const PUB_PHASES = [18, 18.5, 20, PUB_CLOSES_H] as const;
/** How many sit together. */
export const PARTY = 4;

export type PubRole =
  | { kind: 'bartender' }
  /** `seat` 0 to 3, the same all evening. */
  | { kind: 'party'; seat: number }
  /** Village-born: `seat` is one of `PATRON_SEATS`. */
  | { kind: 'patron'; seat: number };

export interface PubSpot extends PathPoint {
  up: number;
  /** The way in from outside the bar. */
  path: PathPoint[];
}

const FOUNDERS = INITIAL_NPCS.map((n) => n.name);
/** The founder `turn` places down the list on `day`: 0 keeps the bar, 1 to 4 are the party. */
export const founderOnTurn = (day: number, turn: number): string => FOUNDERS[(((day + turn) % FOUNDERS.length) + FOUNDERS.length) % FOUNDERS.length];

export const bartenderOn = (day: number): string => founderOnTurn(day, 0);
export const partyOn = (day: number): string[] => Array.from({ length: PARTY }, (_, seat) => founderOnTurn(day, seat + 1));

/** What the villager does at the pub on the evening of `day`, or null when it stays in the village. */
export function pubRole(name: string, day: number): PubRole | null {
  if (bartenderOn(day) === name) return { kind: 'bartender' };
  const seat = partyOn(day).indexOf(name);
  if (seat >= 0) return { kind: 'party', seat };
  if (!isVillageBorn(name) || ((day + (hash01(`${name}:pub`) < 0.5 ? 0 : 1)) & 1) === 1) return null;
  return { kind: 'patron', seat: Math.floor(hash01(`${name}:${day}:pub-seat`) * PATRON_SEATS.length) };
}

/** Which part of the evening `hour` is in: 0 the counter, 1 the gaming table, 2 the arcade, 3 closed. */
export function pubPhase(hour: number): number {
  let phase = 0;
  for (let i = 0; i < PUB_PHASES.length; i++) if (hour >= PUB_PHASES[i]) phase = i;
  return phase;
}

// ── Places ───────────────────────────────────────────────────────────────

interface At { r: number; f: number; up: number }
const at = (r: number, f: number, up = 0): At => ({ r, f, up });
const onSite = ({ r, f, up }: At): PathPoint & { up: number } => ({ tx: BAR_RIGHT_M + r, tz: BAR_FORWARD_M + f, up });

/** Counter, stools and gaming table, as `BarFurniture` builds them. */
export const COUNTER = { length: 10, forward: BAR_HALF_D_M - 2.5, stoolForward: BAR_HALF_D_M - 3.7 } as const;
export const GAMING_TABLE = { r: -BAR_HALF_W_M + 3.5, f: 3, stoolsOut: 1.6 } as const;
const PUB_TABLE = at(2, -2);
const PUB_TABLE_STOOLS = [at(0.6, -2), at(3.4, -2)];

/** How far a seated villager is lifted: its hips come to the top of a bar stool. */
const STOOL_LIFT = 0.62;
/** Top of a stool's cushion (m), as `BarFurniture` builds them. */
const STOOL_TOP = 0.85;
/** How far a villager in a lounge sofa is lifted over the lounge floor. */
const SOFA_LIFT = SEAT_H - 0.12;
/** Villagers are a metre tall, so they stand on a crate to serve over the counter or reach a game. */
export const CRATE_LIFT = { bar: 0.8, arcade: 0.45 } as const;

/** Top of the seat under a villager `up` metres over the bar's floor, from its own feet (m), or null when it stands. */
export function pubSeat(up: number): number | null {
  if (up === STOOL_LIFT) return STOOL_TOP - STOOL_LIFT;
  if (up === LOUNGE_FLOOR + SOFA_LIFT) return SEAT_H - SOFA_LIFT;
  return null;
}

/** Well clear of the front wall, on the way to the door. */
const APPROACH = at(0, -BAR_HALF_D_M - 7);
const DOOR = [APPROACH, at(0, -BAR_HALF_D_M - 1), at(0, -8.7)];
const FLOOR = [...DOOR, at(-1.5, -5)];
const STAIR_F = (STAIRS.south + STAIRS.north) / 2;
const LANDING_R = STAIRS.east + 0.75;
/** Up the stairs, off at the top, and back along the stair rail. */
const UPSTAIRS = [
  ...DOOR,
  at(STAIRS.west - 0.3, STAIR_F),
  at(STAIRS.east, STAIR_F, LOUNGE_FLOOR),
  at(LANDING_R, STAIR_F, LOUNGE_FLOOR),
  at(LANDING_R, STAIRS.north + 0.95, LOUNGE_FLOOR),
];
const ARCADE_IN = [...UPSTAIRS, at(1.2, STAIRS.north + 0.95, LOUNGE_FLOOR), at(1.2, -5.4, LOUNGE_FLOOR), at(-1.2, -5.4, LOUNGE_FLOOR)];

/** Standing spot on the floor beside a raised one, so a villager climbs up only on arriving. */
const spot = (path: readonly At[], step: At, end: At): PubSpot => ({ ...onSite(end), path: [...path, step].map(onSite) });

const BARTENDER = spot(
  [...FLOOR, at(-6.2, 5), at(-6.2, COUNTER.forward + 1.1)],
  at(-1.9, COUNTER.forward + 1.1),
  at(-1.2, COUNTER.forward + 1.1, CRATE_LIFT.bar),
);

/** The four counter stools nearest the gaming table; the rest stay free for players. */
const COUNTER_SEATS = barStoolOffsets(COUNTER.length).slice(0, PARTY)
  .map((r) => spot(FLOOR, at(r, COUNTER.stoolForward - 0.8), at(r, COUNTER.stoolForward, STOOL_LIFT)));

/** The gaming table's stools, the far ones reached round the table. */
const TABLE_SEATS = Array.from({ length: PARTY }, (_, i) => {
  const a = Math.PI / 4 + (i * Math.PI) / 2;
  const { r, f, stoolsOut } = GAMING_TABLE;
  const stool = at(r + Math.cos(a) * stoolsOut, f + Math.sin(a) * stoolsOut, STOOL_LIFT);
  const out = at(r + Math.cos(a) * (stoolsOut + 0.8), f + Math.sin(a) * (stoolsOut + 0.8));
  const far = stool.r < r;
  const side = Math.sign(stool.f - f);
  return spot([...FLOOR, at(-5.2, f), ...(far ? [at(-6.6, f + side * 2.7), at(r, f + side * 2.9)] : [])], out, stool);
});

/** One at each house machine, and one looking on. */
const ARCADE_SPOTS = Array.from({ length: PARTY }, (_, i) => {
  const cabinet = ARCADE_CABINETS[i];
  const plays = houseInSlot(i);
  const f = plays ? cabinet.f : (ARCADE_CABINETS[1].f + ARCADE_CABINETS[2].f) / 2;
  const r = cabinet.r + (plays?.machine === 'pinball' ? 1.3 : plays ? 0.95 : 1.6);
  const up = LOUNGE_FLOOR + (plays ? CRATE_LIFT.arcade : 0);
  return spot([...ARCADE_IN, at(-6, -3.7, LOUNGE_FLOOR)], at(r + 0.8, f, LOUNGE_FLOOR), at(r, f, up));
});

const PATRON_SEATS: readonly PubSpot[] = [
  spot(FLOOR, at(0.6, -3), { ...PUB_TABLE_STOOLS[0], up: STOOL_LIFT }),
  spot(FLOOR, at(3.4, -3), { ...PUB_TABLE_STOOLS[1], up: STOOL_LIFT }),
  ...LOUNGE_SEATS.map(({ r, f }) => spot(
    [...UPSTAIRS, at(r + 1.3, STAIRS.north + 0.95, LOUNGE_FLOOR)],
    at(r + 1.3, f, LOUNGE_FLOOR),
    at(r + 0.15, f, LOUNGE_FLOOR + SOFA_LIFT),
  )),
];

/** Where that part of the evening, up to closing, has the villager. */
export function pubSpot(role: PubRole, phase: number): PubSpot {
  if (role.kind === 'bartender') return BARTENDER;
  if (role.kind === 'patron') return PATRON_SEATS[role.seat];
  return [COUNTER_SEATS, TABLE_SEATS, ARCADE_SPOTS][phase][role.seat];
}

/** What a villager in its place turns to: the counter, the middle of a table, its machine, or the lounge's screen. */
export function pubFacing(role: PubRole, phase: number): PathPoint {
  const here = pubSpot(role, phase);
  const r = here.tx - BAR_RIGHT_M;
  const f = here.tz - BAR_FORWARD_M;
  const towards = (tr: number, tf: number): PathPoint => ({ tx: BAR_RIGHT_M + tr, tz: BAR_FORWARD_M + tf });
  if (role.kind === 'bartender') return towards(r, f - 1);
  if (role.kind === 'patron') return role.seat < PUB_TABLE_STOOLS.length ? towards(PUB_TABLE.r, PUB_TABLE.f) : towards(r + 1, f);
  if (phase === 0) return towards(r, f + 1);
  return phase === 1 ? towards(GAMING_TABLE.r, GAMING_TABLE.f) : towards(r - 1, f);
}
