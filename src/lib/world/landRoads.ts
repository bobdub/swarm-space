/**
 * landRoads — land its owner has paved and so given to everyone.
 *
 * A road is built on land the player already owns. Building it signs a
 * `land_road` record: this block, held under this title, is a road now. The
 * claim underneath is never touched, because the earliest claim must go on
 * winning on every peer; `landSales.holdingAt` reads the record on top of it,
 * as it reads sales, and gives the block back as `kind: 'road'`. From then on
 * it is public ground for good: there is no record that undoes that.
 *
 * The paving itself can come and go. Anyone may break it with an axe or a pick,
 * or lay it again on public ground (`roads.ts`), and each time signs a
 * `land_paving` record for the block. The latest one says whether it is paved;
 * without any, it is. Such a record never makes land public by itself.
 *
 * The record names the title the owner held, so it says nothing about a block
 * its signer doesn't own, or no longer owns. Roads laid before land had to be
 * bought first are claims with `kind: 'road'` and stay as they are.
 */
import { networkNow } from '@/lib/time/networkClock';
import { canonicalJsonBytes } from '@/lib/utils/canonicalJson';
import {
  MAX_LAND_CLAIMS, bumpLandClaims, landCellKey, signWithIdentity, signedByOwner,
} from '@/lib/world/landClaimsStore';
import type { SigningIdentity } from '@/lib/world/landListings';

export const LAND_ROAD_TYPE = 'land_road';
const STORAGE_KEY = 'brain-land-roads-v1';
const FUTURE_SLACK_MS = 5 * 60_000;
const MAX_CELL_INDEX = 100_000;

export interface UnsignedLandRoad {
  type: typeof LAND_ROAD_TYPE;
  cx: number;
  cz: number;
  ownerId: string;
  /** The title the block was held under (`landSales.titleAt`). */
  title: string;
  laidAt: number;
}

export interface LandRoad extends UnsignedLandRoad { signerPublicKey: string; signature: string }

export const LAND_PAVING_TYPE = 'land_paving';

export interface UnsignedPaving {
  type: typeof LAND_PAVING_TYPE;
  cx: number;
  cz: number;
  /** Who laid or broke it. */
  actorId: string;
  /** True when the paving was laid, false when it was broken. */
  laid: boolean;
  at: number;
}

export interface LandPaving extends UnsignedPaving { signerPublicKey: string; signature: string }
export type LandRoadRecord = LandRoad | LandPaving;

const roads = new Map<string, LandRoad>();
/** The latest record per block. */
const pavings = new Map<string, LandPaving>();
let gossip: ((r: LandRoadRecord) => void) | null = null;
let hydrated = false;

const keyOf = (r: Pick<LandRoad, 'cx' | 'cz' | 'ownerId' | 'title'>) => `${landCellKey(r.cx, r.cz)}|${r.title}|${r.ownerId}`;
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

function unsignedRoad(r: UnsignedLandRoad): UnsignedLandRoad {
  return { type: LAND_ROAD_TYPE, cx: r.cx, cz: r.cz, ownerId: r.ownerId, title: r.title, laidAt: r.laidAt };
}

function isRoadShape(v: unknown): v is LandRoad {
  const r = v as LandRoad | null;
  return !!r && r.type === LAND_ROAD_TYPE
    && Number.isInteger(r.cx) && Math.abs(r.cx) <= MAX_CELL_INDEX
    && Number.isInteger(r.cz) && Math.abs(r.cz) <= MAX_CELL_INDEX
    && text(r.ownerId, 200) && text(r.title, 80)
    && Number.isFinite(r.laidAt) && r.laidAt > 0
    && text(r.signerPublicKey, 1024) && text(r.signature, 1024);
}

export async function signLandRoad(r: Omit<UnsignedLandRoad, 'type' | 'ownerId'>, who: SigningIdentity): Promise<LandRoad> {
  const unsigned = unsignedRoad({ ...r, type: LAND_ROAD_TYPE, ownerId: who.id });
  return {
    ...unsigned,
    signerPublicKey: who.publicKey,
    signature: await signWithIdentity(canonicalJsonBytes(unsigned), who.privateKey),
  };
}

export async function verifyLandRoad(v: unknown): Promise<boolean> {
  return isRoadShape(v) && signedByOwner(canonicalJsonBytes(unsignedRoad(v)), v.signature, v.signerPublicKey, v.ownerId);
}

function unsignedPaving(p: UnsignedPaving): UnsignedPaving {
  return { type: LAND_PAVING_TYPE, cx: p.cx, cz: p.cz, actorId: p.actorId, laid: p.laid, at: p.at };
}

function isPavingShape(v: unknown): v is LandPaving {
  const p = v as LandPaving | null;
  return !!p && p.type === LAND_PAVING_TYPE
    && Number.isInteger(p.cx) && Math.abs(p.cx) <= MAX_CELL_INDEX
    && Number.isInteger(p.cz) && Math.abs(p.cz) <= MAX_CELL_INDEX
    && text(p.actorId, 200) && typeof p.laid === 'boolean'
    && Number.isFinite(p.at) && p.at > 0
    && text(p.signerPublicKey, 1024) && text(p.signature, 1024);
}

export async function signPaving(p: Omit<UnsignedPaving, 'type' | 'actorId'>, who: SigningIdentity): Promise<LandPaving> {
  const unsigned = unsignedPaving({ ...p, type: LAND_PAVING_TYPE, actorId: who.id });
  return {
    ...unsigned,
    signerPublicKey: who.publicKey,
    signature: await signWithIdentity(canonicalJsonBytes(unsigned), who.privateKey),
  };
}

export async function verifyPaving(v: unknown): Promise<boolean> {
  return isPavingShape(v) && signedByOwner(canonicalJsonBytes(unsignedPaving(v)), v.signature, v.signerPublicKey, v.actorId);
}

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? '[]') as unknown;
    // Stored roads were verified when they arrived; shape-check only.
    if (!Array.isArray(list)) return;
    for (const r of list) {
      if (isRoadShape(r)) roads.set(keyOf(r), r);
      else if (isPavingShape(r)) pavings.set(landCellKey(r.cx, r.cz), r);
    }
  } catch { /* storage blocked or corrupt */ }
}

/** Not held yet, or signed earlier than the one held, so every peer keeps the same one. */
function wanted(r: LandRoad): boolean {
  if (r.laidAt - networkNow() > FUTURE_SLACK_MS) return false;
  const held = roads.get(keyOf(r));
  if (!held) return roads.size < MAX_LAND_CLAIMS;
  return r.laidAt !== held.laidAt ? r.laidAt < held.laidAt : r.signature < held.signature;
}

/** Later than the one held, so every peer ends with the same one. */
function newer(p: LandPaving): boolean {
  if (p.at - networkNow() > FUTURE_SLACK_MS) return false;
  const held = pavings.get(landCellKey(p.cx, p.cz));
  if (!held) return pavings.size < MAX_LAND_CLAIMS;
  return p.at !== held.at ? p.at > held.at : p.signature > held.signature;
}

/** Take in roads and pavings, made here or sent by a peer. Returns how many were new and kept. */
export async function acceptLandRoads(payload: unknown): Promise<number> {
  hydrate();
  const fresh: LandRoadRecord[] = [];
  for (const raw of (Array.isArray(payload) ? payload : [payload]).slice(0, 2 * MAX_LAND_CLAIMS)) {
    if (isPavingShape(raw)) {
      if (!newer(raw) || !(await verifyPaving(raw)) || !newer(raw)) continue;
      const p: LandPaving = { ...unsignedPaving(raw), signerPublicKey: raw.signerPublicKey, signature: raw.signature };
      pavings.set(landCellKey(p.cx, p.cz), p);
      fresh.push(p);
      continue;
    }
    if (!isRoadShape(raw) || !wanted(raw) || !(await verifyLandRoad(raw)) || !wanted(raw)) continue;
    const r: LandRoad = { ...unsignedRoad(raw), signerPublicKey: raw.signerPublicKey, signature: raw.signature };
    roads.set(keyOf(r), r);
    fresh.push(r);
  }
  if (fresh.length > 0) {
    try { globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify([...roads.values(), ...pavings.values()])); } catch { /* storage blocked or full */ }
    // What a block is changed for everything that reads the claims.
    bumpLandClaims();
    for (const r of fresh) {
      try { gossip?.(r); } catch { /* noop */ }
    }
  }
  return fresh.length;
}

/** When `ownerId`, holding the block under `title`, paved it; or null. */
export function roadLaidAt(cx: number, cz: number, ownerId: string, title: string): number | null {
  hydrate();
  return roads.get(keyOf({ cx, cz, ownerId, title }))?.laidAt ?? null;
}

/** The latest word on a block's paving, or null when nobody has broken it. */
export function latestPaving(cx: number, cz: number): LandPaving | null {
  hydrate();
  return pavings.get(landCellKey(cx, cz)) ?? null;
}

/** Is a block that became public at `publicSince` bare ground now? */
export function pavingBroken(cx: number, cz: number, publicSince: number): boolean {
  const p = latestPaving(cx, cz);
  return !!p && !p.laid && p.at >= publicSince;
}

export function anyLandRoads(): boolean {
  hydrate();
  return roads.size > 0 || pavings.size > 0;
}

/** Everything held, for a newcomer. */
export function listLandRoads(): LandRoadRecord[] {
  hydrate();
  return [...roads.values(), ...pavings.values()];
}

export function attachLandRoadGossip(fn: (r: LandRoadRecord) => void): void {
  gossip = fn;
}

export function _resetLandRoadsForTest(): void {
  roads.clear();
  pavings.clear();
  gossip = null;
  hydrated = false;
}
