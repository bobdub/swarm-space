/**
 * boundaryMarker — claim land one grid block at a time.
 *
 * The Boundary marker is a held tool (`BOUNDARY_MARKER_ID`). With it in
 * hand the player presses and holds on a grid block; when the hold
 * completes (`CLAIM_HOLD_MS`) that one block is claimed for what it is
 * worth just then (`realEstateAppraisal.ts`), in SWARM:
 *
 *   1. the block must be free (no block claim, no legacy plot, no commons);
 *   2. the claim is signed with the identity key (so it can sync);
 *   3. the SWARM fee is burned;
 *   4. the claim is recorded and gossiped (`landClaimsStore`).
 *
 * Signing happens before the burn, so a locked key never costs SWARM.
 *
 * The small hold store here is shared by the in-world layer (which picks
 * the block under the pointer) and the HUD (which offers the same hold
 * on a button for the block in front of the player).
 */
import { accountDeviceId } from '@/lib/account/deviceId';
import { burnSwarm, getSwarmBalance } from '@/lib/blockchain/token';
import { sampleSurfaceClass } from '@/lib/brain/surfaceClass';
import type { Vec3 } from '@/lib/brain/earth';
import { blockExists, blockIsWhole, landWorldOfBlock, tangentToSurfaceLocal } from '@/lib/world/landGrid';
import { getCachedPrivateKey, getCurrentUser } from '@/lib/auth';
import {
  PLOT_CELL,
  getPlotAtCell,
  loadLegacyLandPlots,
  plotKind,
  replaceLegacyLandPlots,
  type LandPlot,
} from '@/lib/world/landPlots';
import { blockTouchesPond } from '@/lib/world/pondLand';
import { isVillagePlot } from '@/lib/world/villageLand';
import {
  LAND_CLAIM_TYPE,
  recordLocalLandClaims,
  setLandClaimValidator,
  signLandClaim,
  verifyLandClaim,
  type LandClaim,
} from '@/lib/world/landClaimsStore';
import { roadLaidAt } from '@/lib/world/landRoads';
import { holdingAt, landTitle, listHoldings, saleSpot, saleTitle, soldBy } from '@/lib/world/landSales';
import { appraiseBlock } from '@/lib/world/realEstateAppraisal';

export const BOUNDARY_MARKER_ID = 'tool_boundary_marker';
/** How long the press must be held to claim a block. */
export const CLAIM_HOLD_MS = 1200;

export function isBoundaryMarker(prefabId: string | null | undefined): boolean {
  return prefabId === BOUNDARY_MARKER_ID;
}

export type BlockStatus = 'free' | 'own' | 'foreign' | 'commons' | 'water';

function surfaceIsWet(tx: number, tz: number): boolean {
  const p = tangentToSurfaceLocal(tx, tz);
  const len = Math.hypot(p[0], p[1], p[2]) || 1;
  const n: Vec3 = [p[0] / len, p[1] / len, p[2] / len];
  const cls = sampleSurfaceClass(n);
  // Shore is the beach / shallows band; it counts as water too.
  return cls === 'ocean' || cls === 'shore';
}

/**
 * True when any part of the block is water: the village pond touches it,
 * or its centre or any of its four corners is ocean or shore (beach). A
 * number no ground has (`blockExists`) counts as water: nobody can own it.
 * The Moon and the planets have no water, so all their ground can be owned.
 * Terrain and pond are pure functions, so every peer gives the same answer.
 */
export function isWaterBlock(cx: number, cz: number): boolean {
  if (!blockExists(cx, cz) || blockTouchesPond(cx, cz)) return true;
  if (landWorldOfBlock(cx) !== 'earth') return false;
  try {
    const x0 = cx * PLOT_CELL, z0 = cz * PLOT_CELL;
    const pts: Array<[number, number]> = [
      [x0 + PLOT_CELL / 2, z0 + PLOT_CELL / 2],
      [x0, z0], [x0 + PLOT_CELL, z0], [x0, z0 + PLOT_CELL], [x0 + PLOT_CELL, z0 + PLOT_CELL],
    ];
    return pts.some(([tx, tz]) => surfaceIsWet(tx, tz));
  } catch {
    return false;
  }
}

/** Apply the shared land rules to every claim, local or from peers. */
export function installLandClaimRules(isWater: (cx: number, cz: number) => boolean = isWaterBlock): void {
  setLandClaimValidator((c) => !isWater(c.cx, c.cz));
}

/** Who holds a block, from `actorId`'s point of view. */
export function blockStatus(
  cx: number,
  cz: number,
  actorId: string,
  isWater: (cx: number, cz: number) => boolean = isWaterBlock,
): { status: BlockStatus; plot: LandPlot | null } {
  const plot = getPlotAtCell(cx, cz);
  if (!plot) return isWater(cx, cz) ? { status: 'water', plot: null } : { status: 'free', plot: null };
  if (plotKind(plot) === 'commons') return { status: 'commons', plot };
  return { status: plot.ownerId === actorId ? 'own' : 'foreign', plot };
}

export type ClaimResult =
  | { ok: true; claim: LandClaim }
  | { ok: false; reason: string };

export interface ClaimDeps {
  getUser: () => { id: string; publicKey?: string } | null;
  getPrivateKey: () => Promise<string | null>;
  getBalance: (id: string) => Promise<number>;
  burn: (p: { from: string; amount: number; reason: string }) => Promise<unknown>;
  now: () => number;
  /** Is this block water? Defaults to the real terrain (`isWaterBlock`). */
  isWater?: (cx: number, cz: number) => boolean;
  /** What a free block costs (SWARM). Defaults to its appraisal. */
  priceOf?: (cx: number, cz: number) => number;
}

export const defaultClaimDeps: ClaimDeps = {
  getUser: () => getCurrentUser(),
  getPrivateKey: () => getCachedPrivateKey().catch(() => null),
  getBalance: (id) => getSwarmBalance(id),
  burn: (p) => burnSwarm(p),
  now: () => Date.now(),
};

/** Sign claims as `ownerId`, or null while their key is locked. */
export async function signAs(
  deps: ClaimDeps,
  ownerId: string,
  unsigned: Omit<Parameters<typeof signLandClaim>[0], 'ownerId' | 'type'>[],
): Promise<LandClaim[] | null> {
  const user = deps.getUser();
  if (!user?.publicKey || user.id !== ownerId) return null;
  const key = await deps.getPrivateKey();
  if (!key) return null;
  const out: LandClaim[] = [];
  for (const u of unsigned) {
    const signed = await signLandClaim({ ...u, type: LAND_CLAIM_TYPE, ownerId }, key, user.publicKey);
    if (!(await verifyLandClaim(signed))) return null;
    out.push(signed);
  }
  return out;
}

/**
 * Claim one grid block for `ownerId` at its price now. With `agreedPrice`
 * (the one the player saw), a block that has since become dearer is left alone.
 */
export async function claimBlockWithMarker(
  input: { cx: number; cz: number; ownerId: string; agreedPrice?: number },
  deps: ClaimDeps = defaultClaimDeps,
): Promise<ClaimResult> {
  const { cx, cz, ownerId } = input;
  if (!ownerId) return { ok: false, reason: 'Sign in to claim land.' };
  const { status, plot } = blockStatus(cx, cz, ownerId, deps.isWater ?? isWaterBlock);
  if (status === 'water') return { ok: false, reason: "Water can't be claimed." };
  if (status === 'own') return { ok: false, reason: 'You already own this block.' };
  if (status === 'foreign') return { ok: false, reason: 'This block belongs to another player.' };
  if (isVillagePlot(plot)) return { ok: false, reason: 'This land belongs to the NPC village.' };
  if (status === 'commons') return { ok: false, reason: 'This is communal land.' };

  const price = deps.priceOf ? deps.priceOf(cx, cz) : appraiseBlock(cx, cz).price;
  if (input.agreedPrice !== undefined && price > input.agreedPrice) {
    return { ok: false, reason: `The price just went up to ${price} SWARM. Nothing was charged.` };
  }
  const balance = await deps.getBalance(ownerId).catch(() => 0);
  if (balance < price) {
    return { ok: false, reason: `Claiming this block costs ${price} SWARM.` };
  }

  const signed = await signAs(deps, ownerId, [{
    cx, cz, claimedAt: deps.now(), priceSwarm: price,
  }]);
  if (!signed) return { ok: false, reason: 'Unlock your account to claim land.' };
  const claim = signed[0];

  // Re-check: a peer's claim may have arrived while signing.
  if (getPlotAtCell(cx, cz)) return { ok: false, reason: 'Someone just claimed this block.' };

  try {
    await deps.burn({ from: ownerId, amount: price, reason: 'land-block-claim' });
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'Could not charge SWARM.' };
  }
  // Paid for: remember the deed, so if an earlier owner surfaces later
  // the block is moved to the next free land block instead of lost.
  addDeeds(ownerId, [{
    id: `marker:${cx}:${cz}:${claim.claimedAt}`,
    cx, cz, claimedAt: claim.claimedAt, priceSwarm: price,
  }]);
  const kept = recordLocalLandClaims([claim], deps.now());
  if (kept.length === 0) {
    // Lost a race after paying: the deed relocates it on the next pass.
    void reconcileDeeds(ownerId, deps);
    return { ok: false, reason: 'Someone just claimed this block. Yours will be placed on the nearest free block.' };
  }
  return { ok: true, claim: kept[0] };
}

// ── Deeds: blocks this owner has paid for ──────────────────────

/**
 * A deed is a paid-for block that this owner must end up holding
 * somewhere. The owner's devices share them (`account/recordKinds.ts`). Claims can be displaced: an owner who was offline (or whose
 * old walk-claimed plot only now syncs) may hold an earlier claim on the
 * same block, and the earliest claim wins on every peer. When that
 * happens the loser's device moves the deed to the nearest free,
 * non-water block and signs a fresh claim there, at no extra cost.
 */
export interface LandDeed {
  id: string;
  /** Where the deed currently sits. */
  cx: number;
  cz: number;
  /** Claim time for this spot (original time, or the time it was moved). */
  claimedAt: number;
  priceSwarm: number;
  /** Legacy plot this deed came from, if any. */
  legacyPlotId?: string;
  /** Times this deed has been moved. */
  moves?: number;
  /** The device that claimed or moved it last. The owner's others leave a move to it for a while. */
  device?: string;
  /** Bought from another player: the signature of the payment (`landSales.ts`). */
  payment?: string;
}

const DEEDS_KEY = 'brain-land-deeds-v1';
/** How far (in blocks) to look for a free block when moving a deed. */
export const MAX_RELOCATE_RING = 48;

function deedsKey(ownerId: string): string { return `${DEEDS_KEY}:${ownerId}`; }

export function loadDeeds(ownerId: string): LandDeed[] {
  try {
    const raw = globalThis.localStorage?.getItem(deedsKey(ownerId));
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? (list as LandDeed[]).filter((d) => d && Number.isInteger(d.cx) && Number.isInteger(d.cz)) : [];
  } catch {
    return [];
  }
}

function saveDeeds(ownerId: string, deeds: LandDeed[]): void {
  try { globalThis.localStorage?.setItem(deedsKey(ownerId), JSON.stringify(deeds)); } catch { /* storage blocked */ }
}

/** Deeds for blocks just bought from another player. */
export function addPurchaseDeeds(
  ownerId: string, blocks: readonly { cx: number; cz: number }[], sale: { payment: string; paidAt: number; priceSwarm: number },
): void {
  addDeeds(ownerId, blocks.map(({ cx, cz }) => ({
    id: `sale:${sale.payment}:${cx}:${cz}`,
    cx, cz, claimedAt: sale.paidAt, priceSwarm: sale.priceSwarm / blocks.length, payment: sale.payment,
  })));
}

/** Write one deed back by id against current storage (never a stale snapshot). */
function updateDeed(ownerId: string, deed: LandDeed): void {
  const deeds = loadDeeds(ownerId);
  const i = deeds.findIndex((d) => d.id === deed.id);
  if (i >= 0) deeds[i] = deed; else deeds.push(deed);
  saveDeeds(ownerId, deeds);
}

const deedOf = (ownerId: string, id: string) => loadDeeds(ownerId).find((d) => d.id === id);

/** A deed changed on another of the owner's devices. */
export const DEEDS_EVENT = 'land-deeds-updated';

/** This owner's deeds, for their other devices; null when none were ever stored here, or they can't be read. */
export function deedsToShare(ownerId: string): LandDeed[] | null {
  try { if (!Array.isArray(JSON.parse(globalThis.localStorage?.getItem(deedsKey(ownerId)) ?? 'null'))) return null; } catch { return null; }
  const deeds = loadDeeds(ownerId);
  if (deeds.some((d) => !d.device)) {
    for (const d of deeds) d.device ??= accountDeviceId();
    saveDeeds(ownerId, deeds);
  }
  return deeds;
}

/** The deed as two devices have it: where it was moved to last. Moved on both, the earlier claim stands. */
export function joinDeeds(a: LandDeed, b: LandDeed): LandDeed {
  const [am, bm] = [a.moves ?? 0, b.moves ?? 0];
  if (am !== bm) return am > bm ? a : b;
  return a.claimedAt < b.claimedAt || (a.claimedAt === b.claimedAt && (a.cx < b.cx || (a.cx === b.cx && a.cz <= b.cz))) ? a : b;
}

/** Take over a deed from another of the owner's devices; null when it is no longer theirs. */
export function takeDeed(ownerId: string, id: string, deed: LandDeed | null): void {
  if (!deed) { dropDeed(ownerId, id); return; }
  const here = deedOf(ownerId, id);
  updateDeed(ownerId, here ? joinDeeds(deed, here) : deed);
}

function dropDeed(ownerId: string, id: string): void {
  saveDeeds(ownerId, loadDeeds(ownerId).filter((d) => d.id !== id));
}

function addDeeds(ownerId: string, add: LandDeed[]): void {
  const deeds = loadDeeds(ownerId);
  const ids = new Set(deeds.map((d) => d.id));
  for (const d of add) if (!ids.has(d.id)) { deeds.push({ ...d, device: accountDeviceId() }); ids.add(d.id); }
  saveDeeds(ownerId, deeds);
}

function heldBy(cx: number, cz: number, ownerId: string): boolean {
  return holdingAt(cx, cz)?.ownerId === ownerId;
}

/**
 * Nearest block to (cx, cz), ring by ring, that nobody holds and is not
 * water. Fixed visiting order, so the same inputs pick the same block.
 */
export function nearestFreeLandBlock(
  cx: number,
  cz: number,
  isWater: (cx: number, cz: number) => boolean,
  taken: Set<string> = new Set(),
): { cx: number; cz: number } | null {
  for (let r = 1; r <= MAX_RELOCATE_RING; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const x = cx + dx, z = cz + dz;
        if (taken.has(`${x}:${z}`)) continue;
        if (!blockIsWhole(x, z) || getPlotAtCell(x, z)) continue;
        if (isWater(x, z)) continue;
        return { cx: x, cz: z };
      }
    }
  }
  return null;
}

let reconciling = false;
/** When a deed that another device of the owner's claimed or moved was first seen to have lost its block. */
const lostSince = new Map<string, number>();
/** That device has this long to move it. Both moving it at once could claim two blocks. */
export const MOVE_FOR_OTHER_MS = 60_000;

/**
 * Make sure every deed is held. For each deed not held by its owner:
 *   1. claim its own block again with its claim time (wins if no earlier
 *      claim exists there and it is not water), else
 *   2. move it to the nearest free land block and claim that, now.
 * Land the owner paved is everyone's (`landRoads.ts`), so its deed goes.
 * Land the owner sold is no longer theirs to keep, so its deed goes. Land
 * they bought is moved only once their payment is in a block and the land
 * still isn't theirs: someone else's payment came first.
 * Returns how many deeds were moved, and how many another of the owner's
 * devices is left to move first. A locked key just waits.
 */
export async function reconcileDeeds(
  ownerId: string,
  deps: ClaimDeps = defaultClaimDeps,
): Promise<{ moved: number; restored: number; waiting: number }> {
  const out = { moved: 0, restored: 0, waiting: 0 };
  if (!ownerId || reconciling) return out;
  reconciling = true;
  try {
    const isWater = deps.isWater ?? isWaterBlock;
    const taken = new Set<string>();
    for (const { id } of loadDeeds(ownerId)) {
      // Read again each time: another device's news may have come in meanwhile.
      const deed = deedOf(ownerId, id);
      if (!deed) continue;
      const unchanged = () => {
        const now = deedOf(ownerId, id);
        return now?.cx === deed.cx && now.cz === deed.cz && now.claimedAt === deed.claimedAt;
      };
      // Paved, on this device or another of theirs: given away, so nothing keeps or replaces it.
      const title = deed.payment ? saleTitle({ signature: deed.payment }) : landTitle(deed);
      if (roadLaidAt(deed.cx, deed.cz, ownerId, title) !== null) {
        dropDeed(ownerId, deed.id);
        continue;
      }
      if (heldBy(deed.cx, deed.cz, ownerId) && !isWater(deed.cx, deed.cz)) { lostSince.delete(id); continue; }
      const sold = soldBy(deed.cx, deed.cz, ownerId);
      if (sold) {
        if (sold === 'settled') dropDeed(ownerId, deed.id);
        continue;
      }
      if (deed.payment) {
        const spot = saleSpot(deed.payment);
        if (!spot || spot === 'pending') continue;
      }
      // 1. Our own spot, at our own claim time.
      if (!deed.payment && !isWater(deed.cx, deed.cz)) {
        const signed = await signAs(deps, ownerId, [{
          cx: deed.cx, cz: deed.cz, claimedAt: deed.claimedAt, priceSwarm: deed.priceSwarm,
        }]);
        if (!signed) return out; // key locked
        if (!unchanged()) continue;
        recordLocalLandClaims(signed, deps.now());
        if (heldBy(deed.cx, deed.cz, ownerId)) { out.restored += 1; continue; }
      }
      // 2. Displaced (or water): the next free land block.
      if (deed.device && deed.device !== accountDeviceId()) {
        if (!lostSince.has(id)) lostSince.set(id, performance.now());
        if (performance.now() - lostSince.get(id)! < MOVE_FOR_OTHER_MS) { out.waiting += 1; continue; }
      }
      const spot = nearestFreeLandBlock(deed.cx, deed.cz, isWater, taken);
      if (!spot) continue;
      const at = deps.now();
      const signed = await signAs(deps, ownerId, [{ cx: spot.cx, cz: spot.cz, claimedAt: at, priceSwarm: deed.priceSwarm }]);
      if (!signed) return out;
      if (!unchanged()) continue;
      recordLocalLandClaims(signed, at);
      if (heldBy(spot.cx, spot.cz, ownerId)) {
        deed.cx = spot.cx;
        deed.cz = spot.cz;
        deed.claimedAt = at;
        delete deed.payment;
        deed.moves = (deed.moves ?? 0) + 1;
        deed.device = accountDeviceId();
        lostSince.delete(id);
        // Persist each move at once, so an early exit (locked key) or a
        // purchase made meanwhile can never be overwritten or replayed.
        updateDeed(ownerId, deed);
        taken.add(`${spot.cx}:${spot.cz}`);
        out.moved += 1;
      }
    }
    return out;
  } finally {
    reconciling = false;
  }
}

/** Largest legacy plot carried into block claims in one go. */
const MAX_MIGRATE_CELLS_PER_PLOT = 4096;

/**
 * Carry this member's own private walk-claimed plots into signed block
 * claims so they sync to peers like any new claim. Already paid for, so
 * each block becomes a deed with its share of the original price and the
 * plot's original claim time; nothing is charged. Blocks that are water,
 * or that an earlier claim already holds, are moved to the nearest free
 * land block (`reconcileDeeds`). A legacy plot leaves the legacy list
 * (a backup copy stays in localStorage) once every one of its deeds is
 * held. Commons and other owners' plots are left alone. Safe to call
 * repeatedly; a locked key just means "try again later".
 */
export async function migrateLegacyPlots(
  ownerId: string,
  deps: ClaimDeps = defaultClaimDeps,
): Promise<number> {
  if (!ownerId) return 0;
  const legacy = loadLegacyLandPlots();
  const mine = legacy.filter((p) => p.ownerId === ownerId && plotKind(p) === 'private');
  if (mine.length === 0) return 0;

  const before = listLandClaimsCount(ownerId);
  for (const plot of mine) {
    const { cx0, cz0, cx1, cz1 } = plot.cellRect;
    const count = Math.max(0, cx1 - cx0) * Math.max(0, cz1 - cz0);
    if (count === 0 || count > MAX_MIGRATE_CELLS_PER_PLOT) continue;
    const share = (plot.priceSwarm || 0) / count;
    const add: LandDeed[] = [];
    for (let cz = cz0; cz < cz1; cz++) {
      for (let cx = cx0; cx < cx1; cx++) {
        add.push({
          id: `legacy:${plot.id}:${cx}:${cz}`,
          cx, cz,
          claimedAt: plot.claimedAt || deps.now(),
          priceSwarm: share,
          legacyPlotId: plot.id,
        });
      }
    }
    addDeeds(ownerId, add);
  }
  await reconcileDeeds(ownerId, deps);

  // A legacy plot is done once each of its deeds is held somewhere.
  const deeds = loadDeeds(ownerId);
  const migrated = new Set<string>();
  for (const plot of mine) {
    const own = deeds.filter((d) => d.legacyPlotId === plot.id);
    if (own.length > 0 && own.every((d) => heldBy(d.cx, d.cz, ownerId))) migrated.add(plot.id);
  }
  if (migrated.size > 0) {
    try {
      const backupKey = 'brain-land-plots-v1:migrated-backup';
      const prev = JSON.parse(globalThis.localStorage?.getItem(backupKey) ?? '[]') as LandPlot[];
      const moved = legacy.filter((p) => migrated.has(p.id));
      globalThis.localStorage?.setItem(backupKey, JSON.stringify([...prev, ...moved]));
    } catch { /* storage blocked */ }
    replaceLegacyLandPlots(legacy.filter((p) => !migrated.has(p.id)));
  }
  return listLandClaimsCount(ownerId) - before;
}

function listLandClaimsCount(ownerId: string): number {
  let n = 0;
  for (const c of listHoldings()) if (c.ownerId === ownerId) n += 1;
  return n;
}

// ── Hold state (shared by the world layer and the HUD) ──────────────────

export interface MarkerHoldState {
  /** Block the marker is pointing at, if any. */
  target: { cx: number; cz: number } | null;
  /** Hold progress 0..1 (0 when not holding). */
  progress: number;
  /** True while the claim is being signed / paid. */
  busy: boolean;
  /** What the marker lays: private land, or a road for everyone. */
  mode: 'land' | 'road';
  /** The HUD's hold button is pressed (claims the block in front of you). */
  hudPressed: boolean;
}

let hold: MarkerHoldState = { target: null, progress: 0, busy: false, hudPressed: false, mode: 'land' };
const holdListeners = new Set<(s: MarkerHoldState) => void>();

export function getMarkerHold(): MarkerHoldState { return hold; }

export function setMarkerHold(patch: Partial<MarkerHoldState>): void {
  const next = { ...hold, ...patch };
  if (
    next.progress === hold.progress
    && next.busy === hold.busy
    && next.hudPressed === hold.hudPressed
    && next.mode === hold.mode
    && next.target?.cx === hold.target?.cx
    && next.target?.cz === hold.target?.cz
  ) return;
  hold = next;
  for (const fn of holdListeners) {
    try { fn(hold); } catch { /* noop */ }
  }
}

/** Clear everything (marker put away). The land / road choice is kept. */
export function resetMarkerHold(): void {
  setMarkerHold({ target: null, progress: 0, busy: false, hudPressed: false });
}

export function subscribeMarkerHold(fn: (s: MarkerHoldState) => void): () => void {
  holdListeners.add(fn);
  try { fn(hold); } catch { /* noop */ }
  return () => { holdListeners.delete(fn); };
}
