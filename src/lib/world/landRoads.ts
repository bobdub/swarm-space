/**
 * landRoads — land its owner has paved and so given to everyone.
 *
 * A road is built on land the player already owns. Building it signs a
 * `land_road` record: this block, held under this title, is a road now. The
 * claim underneath is never touched, because the earliest claim must go on
 * winning on every peer; `landSales.holdingAt` reads the record on top of it,
 * as it reads sales, and gives the block back as `kind: 'road'`. From then on
 * it is public ground for good: there is no record that undoes one.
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

const roads = new Map<string, LandRoad>();
let gossip: ((r: LandRoad) => void) | null = null;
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

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? '[]') as unknown;
    // Stored roads were verified when they arrived; shape-check only.
    if (Array.isArray(list)) for (const r of list) if (isRoadShape(r)) roads.set(keyOf(r), r);
  } catch { /* storage blocked or corrupt */ }
}

/** Not held yet, or signed earlier than the one held, so every peer keeps the same one. */
function wanted(r: LandRoad): boolean {
  if (r.laidAt - networkNow() > FUTURE_SLACK_MS) return false;
  const held = roads.get(keyOf(r));
  if (!held) return roads.size < MAX_LAND_CLAIMS;
  return r.laidAt !== held.laidAt ? r.laidAt < held.laidAt : r.signature < held.signature;
}

/** Take in roads, laid here or sent by a peer. Returns how many were new and kept. */
export async function acceptLandRoads(payload: unknown): Promise<number> {
  hydrate();
  const fresh: LandRoad[] = [];
  for (const raw of (Array.isArray(payload) ? payload : [payload]).slice(0, MAX_LAND_CLAIMS)) {
    if (!isRoadShape(raw) || !wanted(raw) || !(await verifyLandRoad(raw)) || !wanted(raw)) continue;
    const r: LandRoad = { ...unsignedRoad(raw), signerPublicKey: raw.signerPublicKey, signature: raw.signature };
    roads.set(keyOf(r), r);
    fresh.push(r);
  }
  if (fresh.length > 0) {
    try { globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify([...roads.values()])); } catch { /* storage blocked or full */ }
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

/** Everything held, for a newcomer. */
export function listLandRoads(): LandRoad[] {
  hydrate();
  return [...roads.values()];
}

export function attachLandRoadGossip(fn: (r: LandRoad) => void): void {
  gossip = fn;
}

export function _resetLandRoadsForTest(): void {
  roads.clear();
  gossip = null;
  hydrated = false;
}
