/**
 * sharedPits — everyone sees everyone's holes.
 *
 * `carvedCellsStore` holds the holes this device draws and walks in. This
 * shares the player's own ones and takes in the others'. There is one hole
 * to a land block, and only the block's owner may dig it, so a hole travels
 * as one record per block, signed with the owner's identity key. A peer
 * keeps it only when the signature is the owner's and the signed land claim
 * on that block (`landClaimsStore`) is theirs too, so nobody can dig up
 * someone else's land. The newest record wins; a hole filled level is a
 * record of depth 0, and one grassing over closes by the clock everywhere
 * with nothing sent. A hole stays when the land is sold: what a former owner
 * dug before the sale counts until the new owner digs or fills there.
 *
 * A record can arrive before the claim it rests on. It waits in memory, is
 * not passed on, and is judged again whenever the claims change.
 */
import { getCachedPrivateKey, getCurrentUser } from '@/lib/auth';
import { canonicalJsonBytes } from '@/lib/utils/canonicalJson';
import {
  CLOSED_EPS_M, DIG_MAX_DEPTH_M,
  applySharedCells, getCarvedCell, hydrateCarvedCells, isGrassingOver, listCarvedCells, liveDepth, subscribeCarvedCells,
  type CarvedCell,
} from '@/lib/world/carvedCellsStore';
import { blockPitNormal } from '@/lib/world/digPit';
import { landWorldOfBlock } from '@/lib/world/landGrid';
import {
  landRecordsReadable, signWithIdentity, signedByOwner, subscribeLandClaims,
} from '@/lib/world/landClaimsStore';
import { holdingAt, salesOf } from '@/lib/world/landSales';

const TYPE = 'land_pit';
const STORAGE_KEY = 'brain-shared-pits-v1';
/** Hard cap on stored records (one per claimed block that was ever dug). */
export const MAX_SHARED_PITS = 4000;
/** Records waiting for the claim they rest on. */
const MAX_WAITING = 1000;
const FUTURE_SLACK_MS = 5 * 60_000;
const SHARE_DELAY_MS = 300;
/** An owner whose key was locked is tried again this often. */
const RETRY_MS = 30_000;

export interface UnsignedPit {
  cx: number;
  cz: number;
  ownerId: string;
  /** Depth (m) at `updatedAt`; 0 is level ground. */
  depth: number;
  updatedAt: number;
  filledDirt?: number;
  grassFrom?: number;
  grassDepth?: number;
  grassRate?: number;
}

export interface SharedPit extends UnsignedPit {
  signerPublicKey: string;
  signature: string;
}

type Gossip = (pit: SharedPit) => void;

const pits = new Map<string, SharedPit>();
const waiting = new Map<string, SharedPit>();
let gossip: Gossip | null = null;
let hydrated = false;

const keyOf = (p: { cx: number; cz: number }) => `block:${p.cx}:${p.cz}`;

function unsignedOf(p: UnsignedPit): UnsignedPit {
  return {
    cx: p.cx, cz: p.cz, ownerId: p.ownerId, depth: p.depth, updatedAt: p.updatedAt,
    ...(p.filledDirt !== undefined ? { filledDirt: p.filledDirt } : null),
    ...(p.grassFrom !== undefined ? { grassFrom: p.grassFrom, grassDepth: p.grassDepth, grassRate: p.grassRate } : null),
  };
}

const payloadOf = (p: UnsignedPit): Uint8Array => canonicalJsonBytes({ type: TYPE, ...unsignedOf(p) });

const isDepth = (v: unknown): boolean => Number.isFinite(v) && (v as number) >= 0 && (v as number) <= DIG_MAX_DEPTH_M;
const isText = (v: unknown, max: number): boolean => typeof v === 'string' && v.length > 0 && v.length <= max;

function isPitShape(v: unknown): v is SharedPit {
  const p = v as SharedPit | null;
  return !!p
    && Number.isInteger(p.cx) && Number.isInteger(p.cz)
    && isText(p.ownerId, 200)
    && isDepth(p.depth)
    && Number.isFinite(p.updatedAt) && p.updatedAt > 0
    && (p.filledDirt === undefined || (Number.isInteger(p.filledDirt) && p.filledDirt >= 0))
    && (p.grassFrom === undefined
      || (Number.isFinite(p.grassFrom) && isDepth(p.grassDepth) && Number.isFinite(p.grassRate) && (p.grassRate as number) > 0))
    && isText(p.signerPublicKey, 1024)
    && isText(p.signature, 1024);
}

/** Was the block theirs when they dug: whoever signed this hole holds it now, or sold it afterwards? */
function onOwnLand(p: UnsignedPit): boolean {
  if (landWorldOfBlock(p.cx) !== 'earth') return false; // holes are kept by their place on the Earth
  const held = holdingAt(p.cx, p.cz);
  if (!held || held.kind === 'road') return false;
  return held.ownerId === p.ownerId || salesOf(p.cx, p.cz).some((s) => s.from === p.ownerId && p.updatedAt <= s.paidAt);
}

function newer(a: SharedPit, b: SharedPit | undefined): boolean {
  if (!b || (a.ownerId !== b.ownerId && !onOwnLand(b))) return true;
  return a.updatedAt !== b.updatedAt ? a.updatedAt > b.updatedAt : a.signature > b.signature;
}

function cellOf(p: SharedPit): CarvedCell {
  return {
    cellKey: keyOf(p),
    normal: getCarvedCell(keyOf(p))?.normal ?? blockPitNormal(p.cx, p.cz),
    depth: p.depth,
    shellId: '', // named by the store, from the depth
    updatedAt: p.updatedAt,
    ownerId: p.ownerId,
    filledDirt: p.filledDirt,
    grassFrom: p.grassFrom,
    grassDepth: p.grassDepth,
    grassRate: p.grassRate,
  };
}

/** Bring the drawn holes into line with these records. */
function draw(list: Iterable<SharedPit>): void {
  const put: CarvedCell[] = [];
  const drop: string[] = [];
  for (const p of list) {
    const key = keyOf(p);
    const have = getCarvedCell(key);
    // This device's own newer digging, not shared yet, stands.
    if (have && have.updatedAt >= p.updatedAt && (have.ownerId ?? p.ownerId) === p.ownerId) continue;
    const cell = cellOf(p);
    if (liveDepth(cell) > CLOSED_EPS_M) put.push(cell);
    else if (have) drop.push(key);
  }
  applySharedCells(put, drop);
}

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  hydrateCarvedCells();
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? '[]') as unknown;
    // Stored records were verified when they arrived; shape-check only.
    if (Array.isArray(list)) for (const p of list) if (isPitShape(p)) pits.set(keyOf(p), p);
  } catch { /* storage blocked or corrupt */ }
  judgeByClaims();
  draw(pits.values());
}

function persist(): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify([...pits.values()]));
  } catch { /* storage blocked or full */ }
}

/** Forget holes on blocks that now belong to someone else. */
function judgeByClaims(): void {
  if (!landRecordsReadable()) return;
  const drop: string[] = [];
  for (const [key, p] of pits) {
    if (onOwnLand(p)) continue;
    pits.delete(key);
    const cell = getCarvedCell(key);
    if (cell && (cell.ownerId ?? p.ownerId) === p.ownerId) drop.push(key);
  }
  if (drop.length > 0) applySharedCells([], drop);
}

/** Take in records from a peer. Returns how many were new and kept. */
export async function acceptPeerPits(payload: unknown, now = Date.now()): Promise<number> {
  hydrate();
  const list = (Array.isArray(payload) ? payload : [payload]).slice(0, MAX_SHARED_PITS);
  const fresh: SharedPit[] = [];
  const wanted = (p: SharedPit) => newer(p, pits.get(keyOf(p))) && (pits.has(keyOf(p)) || pits.size < MAX_SHARED_PITS);
  for (const raw of list) {
    if (!isPitShape(raw) || raw.updatedAt - now > FUTURE_SLACK_MS) continue;
    const p: SharedPit = { ...unsignedOf(raw), signerPublicKey: raw.signerPublicKey, signature: raw.signature };
    if (!onOwnLand(p)) {
      const slot = `${keyOf(p)}:${p.ownerId}`;
      if (newer(p, waiting.get(slot)) && (waiting.has(slot) || waiting.size < MAX_WAITING)) waiting.set(slot, p);
      continue;
    }
    if (!wanted(p)) continue;
    if (!(await signedByOwner(payloadOf(p), p.signature, p.signerPublicKey, p.ownerId))) continue;
    // Look again: another record or claim may have landed while verifying.
    if (!onOwnLand(p) || !wanted(p)) continue;
    pits.set(keyOf(p), p);
    fresh.push(p);
  }
  if (fresh.length > 0) {
    persist();
    draw(fresh);
    for (const p of fresh) tell(p);
  }
  return fresh.length;
}

function tell(p: SharedPit): void {
  try { gossip?.(p); } catch { /* noop */ }
}

let sharing = false;
let shareAgain = false;

/**
 * Sign and send whatever this player has dug or filled since it was last
 * shared. A locked key leaves it for the next try. Returns how many went out.
 */
export async function shareOwnPits(): Promise<number> {
  hydrate();
  if (sharing) { shareAgain = true; return 0; }
  sharing = true;
  let sent = 0;
  try {
    const user = getCurrentUser();
    if (!user?.publicKey) return 0;
    const due: UnsignedPit[] = [];
    for (const c of listCarvedCells()) {
      const m = /^block:(-?\d+):(-?\d+)$/.exec(c.cellKey);
      if (!m) continue;
      const at = { cx: Number(m[1]), cz: Number(m[2]), ownerId: user.id };
      const last = pits.get(c.cellKey);
      if (last && last.updatedAt >= c.updatedAt) continue;
      const grass = isGrassingOver(c) ? { grassFrom: c.grassFrom, grassDepth: c.grassDepth, grassRate: c.grassRate } : null;
      const pit = { ...at, depth: Math.min(c.depth, DIG_MAX_DEPTH_M), updatedAt: c.updatedAt, filledDirt: c.filledDirt, ...grass };
      if (onOwnLand(pit)) due.push(pit);
    }
    // Shared as open, but filled level here since.
    for (const [key, p] of pits) {
      if (holdingAt(p.cx, p.cz)?.ownerId !== user.id || getCarvedCell(key) || liveDepth(cellOf(p)) <= CLOSED_EPS_M) continue;
      due.push({ cx: p.cx, cz: p.cz, ownerId: user.id, depth: 0, updatedAt: Math.max(Date.now(), p.updatedAt + 1) });
    }
    if (due.length === 0) return 0;
    const key = await getCachedPrivateKey().catch(() => null);
    if (!key) return 0;
    for (const pit of due) {
      const signature = await signWithIdentity(payloadOf(pit), key);
      const p: SharedPit = { ...unsignedOf(pit), signerPublicKey: user.publicKey, signature };
      if (!onOwnLand(p) || !newer(p, pits.get(keyOf(p)))) continue;
      if (!pits.has(keyOf(p)) && pits.size >= MAX_SHARED_PITS) continue;
      pits.set(keyOf(p), p);
      tell(p);
      sent += 1;
    }
    if (sent > 0) persist();
  } finally {
    sharing = false;
    if (shareAgain) { shareAgain = false; void shareOwnPits().catch(() => 0); }
  }
  return sent;
}

export function listSharedPits(): SharedPit[] {
  hydrate();
  return [...pits.values()];
}

/** The land claims changed: judge the kept and the waiting records again. */
export async function recheckSharedPits(): Promise<void> {
  hydrate();
  const before = pits.size;
  judgeByClaims();
  if (pits.size !== before) persist();
  const ready: SharedPit[] = [];
  for (const [slot, p] of waiting) {
    if (!onOwnLand(p)) continue;
    waiting.delete(slot);
    ready.push(p);
  }
  if (ready.length > 0) await acceptPeerPits(ready);
}

/** Start sharing: `send` hands one record to every connected peer. */
export function startSharingPits(send: Gossip): void {
  gossip = send;
  hydrate();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const soon = () => {
    if (timer) return;
    timer = setTimeout(() => { timer = null; void shareOwnPits().catch(() => 0); }, SHARE_DELAY_MS);
  };
  subscribeCarvedCells(soon);
  subscribeLandClaims(() => { void recheckSharedPits().catch(() => undefined); soon(); });
  window.addEventListener('user-login', soon);
  setInterval(soon, RETRY_MS);
  soon();
}

export function _resetSharedPitsForTest(send: Gossip | null = null): void {
  pits.clear();
  waiting.clear();
  hydrated = false;
  gossip = send;
}
