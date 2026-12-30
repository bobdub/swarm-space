/**
 * pubArcade — the games arcade on the pub's second floor, west of the viewing
 * lounge: its shape, where its cabinets stand, and which game is in which.
 * `PubArcade` draws it and `pubLounge.ts` makes it solid.
 *
 * Metres in the bar's site frame: r = right (east), f = forward (north).
 */
import { useSyncExternalStore } from 'react';
import { BAR_HALF_D_M, BAR_HALF_W_M } from '@/lib/brain/barSite';
import { HOUSE_GAMES, type HouseGame } from '@/lib/arcade/house';
import type { SolidBox } from '@/lib/world/structureShape';

const WALL_T = 0.5;
/** Inside faces. The wall to the lounge stands on the middle of the bar. */
export const ARCADE = {
  west: -BAR_HALF_W_M + WALL_T / 2,
  east: -WALL_T / 2,
  south: -BAR_HALF_D_M + WALL_T / 2,
  north: BAR_HALF_D_M - WALL_T / 2,
} as const;

/** The way through from the lounge, in line with the walk past the stair rail. */
export const DOORWAY = { south: -6.6, north: -4, height: 2.8 } as const;

/** Whether a straight line from one point to the other goes through the doorway, or never meets its wall. */
export function throughDoorway(a: { r: number; f: number }, b: { r: number; f: number }): boolean {
  if ((a.r < 0) === (b.r < 0)) return false;
  const f = a.f + (b.f - a.f) * (a.r / (a.r - b.r));
  return f > DOORWAY.south && f < DOORWAY.north;
}

export interface ArcadeSpot {
  r: number;
  f: number;
  /** Turns its front (local +z, north) about the vertical: 0 faces north, π south, −π/2 east, as drawn. */
  yaw: number;
}

export const CABINET = { width: 0.95, depth: 0.9, height: 2.05 } as const;
/** A pinball table is longer than a cabinet. It stands with its back in the same place and reaches further out. */
export const PINBALL = { width: 0.8, depth: 1.25, height: 1.95 } as const;
export const DESK = { width: 3, depth: 0.8, height: 1.05 } as const;

const row = (count: number, from: number, to: number) => Array.from({ length: count }, (_, i) => from + ((to - from) * i) / (count - 1));
const back = CABINET.depth / 2 + 0.1;

/** Round the walls, the ones you face as you come in first. */
export const ARCADE_CABINETS: readonly ArcadeSpot[] = [
  ...row(5, -5, 5).map((f) => ({ r: ARCADE.west + back, f, yaw: -Math.PI / 2 })),
  ...row(4, -8.6, -2.6).map((r) => ({ r, f: ARCADE.north - back, yaw: Math.PI })),
  ...row(3, -8.6, -3.6).map((r) => ({ r, f: ARCADE.south + back, yaw: 0 })),
];

/** Where games are added, against the lounge's wall. Its front faces west. */
export const ARCADE_DESK: ArcadeSpot = { r: ARCADE.east - DESK.depth / 2 - 0.1, f: 2, yaw: Math.PI / 2 };

export const boxOf = ({ r, f, yaw }: ArcadeSpot, size: { width: number; depth: number; height: number }): SolidBox => {
  const alongF = Math.abs(Math.sin(yaw)) > 0.5;
  const halfR = (alongF ? size.depth : size.width) / 2;
  const halfF = (alongF ? size.width : size.depth) / 2;
  return { r0: r - halfR, r1: r + halfR, f0: f - halfF, f1: f + halfF, top: size.height };
};

const machineBox = (spot: ArcadeSpot, slot: number): SolidBox => {
  if (houseInSlot(slot)?.machine !== 'pinball') return boxOf(spot, CABINET);
  const out = (PINBALL.depth - CABINET.depth) / 2;
  return boxOf({ ...spot, r: spot.r - Math.sin(spot.yaw) * out, f: spot.f + Math.cos(spot.yaw) * out }, PINBALL);
};

/** What a walker can't pass, heights over the floor upstairs. */
export const ARCADE_SOLIDS: readonly SolidBox[] = [...ARCADE_CABINETS.map(machineBox), boxOf(ARCADE_DESK, DESK)];

// ── Walking up to one ────────────────────────────────────────────────────

export const ARCADE_TAG = 'arcade-spot';
const PREFIX = 'pub:arcade:';
/** The id behind a cabinet's prompt, or the desk's when `slot` is null. */
export const arcadeTableId = (slot: number | null): string => `${PREFIX}${slot ?? 'desk'}`;
/** The cabinet, null for the desk, or undefined for anything that isn't in the arcade. */
export function arcadeSlot(tableId: string | null | undefined): number | null | undefined {
  if (!tableId?.startsWith(PREFIX)) return undefined;
  const slot = tableId.slice(PREFIX.length);
  return slot === 'desk' ? null : Number(slot);
}

/** The game in a cabinet: the house's own in the first ones, then the members' changed last. */
export function houseInSlot(slot: number): HouseGame | undefined { return HOUSE_GAMES[slot]; }
export const memberInSlot = <T,>(games: readonly T[] | null, slot: number): T | undefined => games?.[slot - HOUSE_GAMES.length];

// ── Whether you are up there ─────────────────────────────────────────────

let upstairs = false;
const listeners = new Set<() => void>();
/** True while your avatar is in the lounge or the arcade. */
export const isUpstairs = (): boolean => upstairs;
export function setUpstairs(next: boolean): void {
  if (upstairs === next) return;
  upstairs = next;
  for (const fn of [...listeners]) fn();
}
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const useUpstairs = (): boolean => useSyncExternalStore(subscribe, isUpstairs, isUpstairs);
