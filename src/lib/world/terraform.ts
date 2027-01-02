/**
 * terraform — the ground settlers reshaped on the Moon and the planets.
 *
 * A land block can be lowered, raised or made level. Its record is one number,
 * the height (m over the world's radius) of the flat in its middle, and from
 * there the ground runs to the block's edges. Where a block meets ground nobody
 * reshaped, or somebody else's land, its edge stays the natural ground: nobody's
 * digging can move a neighbour's land. Where reshaped blocks of one owner meet
 * they join up, so equal ones make one level field. The worlds' own meshes take
 * the shape (`Globe.reshape`), so what is drawn is what you walk on.
 *
 * Dug on past `SHAPE_REACH_M` a block is a mine, down through the Earth's own
 * layers (`planetMinerals.ts`).
 *
 * It is shared as dug holes are (`sharedPits.ts`): one record a block, signed
 * with the owner's identity key and kept by a peer only when the block's signed
 * claim is theirs. The newest wins, `height: null` gives the natural ground back,
 * and a record ahead of its claim waits in memory. The shape stays when land is
 * sold. A road has none.
 *
 * On the Earth you dig holes instead (`carvedCellsStore.ts`).
 */
import { getCachedPrivateKey, getCurrentUser } from '@/lib/auth';
import type { Vec3 } from '@/lib/brain/earth';
import { FINE_REACH_M, type Globe } from '@/lib/brain/globe';
import { MOON_GLOBE } from '@/lib/brain/moon';
import { PLANET_POOLS, POOL_WATER_M } from '@/lib/brain/planetPools';
import { PLANETS, isPlanet } from '@/lib/brain/planets';
import { canonicalJsonBytes } from '@/lib/utils/canonicalJson';
import {
  blockExists, blockIsWhole, chordMetres, landFaceAt, landFaceOfTangent, landWorldOfBlock, normalToTangent, tangentDirection,
  type LandWorldId,
} from '@/lib/world/landGrid';
import { landRecordsReadable, signWithIdentity, signedByOwner, subscribeLandClaims } from '@/lib/world/landClaimsStore';
import { PLOT_CELL, tangentToCell } from '@/lib/world/landPlots';
import { DIG_MAX_DEPTH_M } from '@/lib/world/digStrata';
import { heldWhen, holdingAt } from '@/lib/world/landSales';
import { SHAPING_M } from '@/lib/world/planetMinerals';

const TYPE = 'land_shape';
const STORAGE_KEY = 'brain-land-shapes-v1';
const DEEPEST_KEY = 'brain-land-deepest-v1';
/** One swing or shovelful moves the ground this far (m), and is one Dirt. */
export const SHAPE_STEP_M = 0.5;
/** The furthest a block is raised over its natural ground, and made level under it (m). Dug further down it is a mine. */
export const SHAPE_REACH_M = SHAPING_M;
/** This share of a block, from its middle, is flat; the rest runs to its edges. In a mine more, so that its floor is wider than the fine triangles. */
const FLAT = 0.4;
const MINE_FLAT = 0.6;
/** Beside ground that must not move, the slope down or up is this wide (m). */
const RIM_M = 0.3;
/** So near a pole (m) the ground's mesh is slivers, too thin to cut. */
const POLE_M = 60;
/** Half a block's diagonal on the ground, where the grid stretches it most (m). */
const BLOCK_REACH_M = 2.4;
export const MAX_SHAPES = 3000;
const MAX_WAITING = 1000;
const FUTURE_SLACK_MS = 5 * 60_000;
const SHARE_DELAY_MS = 300;
/** An owner whose key was locked is tried again this often. */
const RETRY_MS = 30_000;

type Cell = { cx: number; cz: number };
export interface LandShape extends Cell {
  ownerId: string;
  /** Height (m over the world's radius) of the block's middle, or null for its natural ground. */
  height: number | null;
  /** The deepest (m) it was ever dug under its natural ground. What was above that is taken, and only Dirt when put back. */
  dug: number;
  updatedAt: number;
  /** Missing while this device has yet to sign its own. */
  signerPublicKey?: string;
  signature?: string;
}

const keyOf = (c: Cell) => `${c.cx}:${c.cz}`;
const shapes = new Map<string, LandShape>();
const waiting = new Map<string, LandShape>();
/** By block, the deepest (m) any valid record of it has said, whichever record's height won: two devices can work one block before they meet. */
const deepest = new Map<string, number>();
let hydrated = false;
let gossip: ((s: LandShape) => void) | null = null;
let shareSoon: (() => void) | null = null;

// ── Where ground can be reshaped ────────────────────────────────────

const globeOf = (world: LandWorldId): Globe | null => (world === 'moon' ? MOON_GLOBE : isPlanet(world) ? PLANETS[world].globe : null);
const wayTo = (x: number, z: number): Vec3 => tangentDirection(x * PLOT_CELL, z * PLOT_CELL);
const cornersOf = ({ cx, cz }: Cell): Vec3[] => [wayTo(cx, cz), wayTo(cx + 1, cz), wayTo(cx + 1, cz + 1), wayTo(cx, cz + 1)];

/** The natural height (m over the world's radius) of a block's middle. */
export function naturalHeight({ cx, cz }: Cell): number {
  return globeOf(landWorldOfBlock(cx))?.naturalAt(wayTo(cx + 0.5, cz + 0.5)) ?? 0;
}

/** How far (m) the ground in this direction lies under what it was made as. Less than nothing where it was raised. */
export function groundLowered(world: LandWorldId, n: Vec3): number {
  const globe = globeOf(world);
  return globe ? globe.naturalAt(n) - globe.groundAt(n) : 0;
}

/** Why this block's ground can never be reshaped, whoever owns it. Null when it can. */
export function fixedGround({ cx, cz }: Cell): string | null {
  const world = landWorldOfBlock(cx);
  const globe = globeOf(world);
  if (!globe || !blockExists(cx, cz) || !blockIsWhole(cx, cz)) return 'The ground here can’t be reshaped.';
  const mid = wayTo(cx + 0.5, cz + 0.5);
  if (Math.abs(mid[1]) > Math.cos(POLE_M / globe.radius)) return 'The ground this close to the pole is too hard to reshape.';
  if (isPlanet(world) && PLANET_POOLS[world].some((p) => chordMetres(p.n, mid, world) < POOL_WATER_M + BLOCK_REACH_M)) {
    return 'This is the bank of a life pool. It stays as it is, for what lives there.';
  }
  const face = landFaceOfTangent((cx + 0.5) * PLOT_CELL);
  if (cornersOf({ cx, cz }).some((n) => landFaceAt(n, world) !== face)) return 'Two parts of the land grid meet here, so this block keeps its shape.';
  return null;
}

// ── The ground it makes ─────────────────────────────────────────────

/** The heights of eight points round a block where it meets its holder's others, and the blocks round it whose ground must not move. */
interface Edges { outline: number[]; still: (readonly [number, number])[] }
/** Reshaped blocks as they are laid: whose land each is on now, the mesh cells it lies in, and its edges once worked out. */
const laid = new Map<string, { height: number; flat: number; holder: string; cells: number[]; edges: Edges | null }>();
/** By world, how many reshaped blocks lie in each cell of its mesh. */
const counts = new Map<LandWorldId, Map<number, number>>();

/** Eight points round a block, a corner and then the middle of a side in turn, by where they are in it and the blocks that meet there. */
const OUTLINE = ([[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]] as const).map(([x, z]) => ({
  x, z,
  meet: [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((k) => [i, k] as const))
    .filter(([i, k]) => x >= i && x <= i + 1 && z >= k && z <= k + 1),
}));

const ROUND = [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((k) => [i, k] as const)).filter(([i, k]) => i !== 0 || k !== 0);

function edgesOf({ cx, cz }: Cell): Edges {
  const holder = laid.get(`${cx}:${cz}`)!.holder;
  const mine = ([i, k]: readonly [number, number]) => { const b = laid.get(`${cx + i}:${cz + k}`); return b?.holder === holder ? b : null; };
  const outline = OUTLINE.map(({ meet }) => {
    const heights = meet.flatMap((at) => mine(at)?.height ?? []);
    // Half way between them, but a mine does not pull down the land beside it.
    return Math.max(heights.reduce((sum, h) => sum + h, 0) / heights.length, Math.max(...heights) - SHAPE_REACH_M);
  });
  return { outline, still: ROUND.filter((at) => !mine(at)) };
}

/** The height of reshaped ground at `n`, whose natural height is `natural`. */
function heightAt(world: LandWorldId, n: Vec3, natural: number): number {
  const { tx, tz } = normalToTangent(n, world);
  const { cx, cz } = tangentToCell(tx, tz);
  const b = laid.get(`${cx}:${cz}`);
  if (!b) return natural;
  const { outline, still } = b.edges ??= edgesOf({ cx, cz });
  const [px, pz] = [tx / PLOT_CELL - cx, tz / PLOT_CELL - cz];
  // Beside ground that must not move it starts a fine triangle further in: one corner of
  // a triangle over there would otherwise be drawn down by the two in here.
  let clear = Infinity;
  for (const [i, k] of still) clear = Math.min(clear, Math.hypot(i && (i < 0 ? px : 1 - px), k && (k < 0 ? pz : 1 - pz)) * PLOT_CELL);
  const share = Math.max(0, Math.min(1, (clear - FINE_REACH_M) / RIM_M));
  if (share === 0) return natural;
  // -1 to 1 across the block. Past the flat it runs to where it meets the next.
  const [x, z] = [px * 2 - 1, pz * 2 - 1];
  const far = Math.max(Math.abs(x), Math.abs(z));
  let to = b.height;
  if (far > b.flat) {
    // Where the way out from the middle meets the outline: between which two of its points, and how far along.
    const [u, v] = [x / far, z / far];
    const round = Math.abs(z) >= Math.abs(x) ? (z < 0 ? 1 + u : 5 - u) : (x > 0 ? 3 + v : 7 - v);
    const from = Math.floor(round);
    const [p, q] = [outline[from % 8], outline[(from + 1) % 8]];
    to += (p + (q - p) * (round - from) - b.height) * Math.min(1, (far - b.flat) / (1 - b.flat));
  }
  return natural + (to - natural) * share;
}

/** Bring the ground into line with the records of these blocks. */
function lay(cells: Iterable<Cell>): void {
  const touched = new Map<LandWorldId, Set<number>>();
  for (const c of cells) {
    const world = landWorldOfBlock(c.cx);
    const globe = globeOf(world);
    if (!globe) continue;
    let marks = touched.get(world);
    if (!marks) touched.set(world, marks = new Set());
    let count = counts.get(world);
    if (!count) counts.set(world, count = new Map());
    const key = keyOf(c);
    for (const m of laid.get(key)?.cells ?? []) { marks.add(m); count.set(m, count.get(m)! - 1); }
    laid.delete(key);
    const s = shapes.get(key);
    if (s && s.height !== null) {
      const over = globe.cellsOver([...cornersOf(c), wayTo(c.cx + 0.5, c.cz + 0.5)]);
      laid.set(key, { height: s.height, flat: naturalHeight(c) - s.height > SHAPE_REACH_M + 0.01 ? MINE_FLAT : FLAT, holder: holdingAt(c.cx, c.cz)?.ownerId ?? s.ownerId, cells: over, edges: null });
      for (const m of over) { marks.add(m); count.set(m, (count.get(m) ?? 0) + 1); }
    }
    // The blocks round it share its outline.
    for (let x = -1; x <= 1; x++) {
      for (let z = -1; z <= 1; z++) {
        const next = laid.get(`${c.cx + x}:${c.cz + z}`);
        if (!next) continue;
        next.edges = null;
        for (const m of next.cells) marks.add(m);
      }
    }
  }
  for (const [world, marks] of touched) {
    if (marks.size === 0) continue;
    const globe = globeOf(world)!;
    const count = counts.get(world)!;
    const [open, bare]: [number[], number[]] = [[], []];
    for (const m of marks) (count.get(m) ? open : bare).push(m);
    if (bare.length > 0) globe.reshape(bare, null);
    if (open.length > 0) globe.reshape(open, (n, natural) => heightAt(world, n, natural));
  }
}

// ── The records ─────────────────────────────────────────────────────

const onOwnLand = (s: LandShape) => heldWhen(s.cx, s.cz, s.ownerId, s.updatedAt);
const payloadOf = ({ cx, cz, ownerId, height, dug, updatedAt }: LandShape): Uint8Array => canonicalJsonBytes({ type: TYPE, cx, cz, ownerId, height, dug, updatedAt });
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

/** Read a record field by field, or null when it is not one. */
function readShape(v: unknown): LandShape | null {
  const s = v as LandShape | null;
  if (!s || !Number.isInteger(s.cx) || !Number.isInteger(s.cz) || !isText(s.ownerId, 200)) return null;
  if (!Number.isFinite(s.updatedAt) || s.updatedAt <= 0 || (s.height !== null && !Number.isFinite(s.height))) return null;
  if (!Number.isFinite(s.dug) || s.dug < 0) return null;
  const signed = isText(s.signerPublicKey, 1024) && isText(s.signature, 1024);
  return {
    cx: s.cx, cz: s.cz, ownerId: s.ownerId, height: s.height, dug: s.dug, updatedAt: s.updatedAt,
    ...(signed ? { signerPublicKey: s.signerPublicKey, signature: s.signature } : null),
  };
}
function withinReach(s: LandShape): boolean {
  const down = s.height === null ? 0 : naturalHeight(s) - s.height;
  return down >= -SHAPE_REACH_M - 0.01 && down <= s.dug + 0.01 && s.dug <= DIG_MAX_DEPTH_M + 0.01;
}

function newer(a: LandShape, b: LandShape | undefined): boolean {
  if (!b || (a.ownerId !== b.ownerId && !onOwnLand(b))) return true;
  return a.updatedAt !== b.updatedAt ? a.updatedAt > b.updatedAt : (a.signature ?? '') > (b.signature ?? '');
}

/** Remember how deep this record says the block was dug. */
function sink(s: LandShape): void {
  const key = keyOf(s);
  const known = deepest.get(key) ?? 0;
  if (s.dug > known && (known > 0 || deepest.size < MAX_SHAPES * 2)) deepest.set(key, s.dug);
}
/** Has this player's own record of a block forgotten how deep it was dug? Say it again with the depth, so that everybody learns it. */
function mendOwn(c: Cell, now: number): void {
  const s = shapes.get(keyOf(c));
  const dug = deepest.get(keyOf(c)) ?? 0;
  if (!s || s.dug >= dug || s.ownerId !== getCurrentUser()?.id || !onOwnLand(s)) return;
  shapes.set(keyOf(c), { cx: s.cx, cz: s.cz, ownerId: s.ownerId, height: s.height, dug, updatedAt: Math.max(now, s.updatedAt + 1) });
  shareSoon?.();
}

export function hydrateShapes(): void {
  if (hydrated) return;
  hydrated = true;
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? '[]') as unknown;
    // Stored records were verified when they arrived.
    if (Array.isArray(list)) for (const v of list) { const s = readShape(v); if (s) shapes.set(keyOf(s), s); }
  } catch { /* storage blocked or corrupt */ }
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(DEEPEST_KEY) ?? '[]') as [string, number][];
    if (Array.isArray(list)) for (const [key, dug] of list) if (typeof key === 'string' && Number.isFinite(dug)) deepest.set(key, dug);
  } catch { /* storage blocked or corrupt */ }
  for (const s of shapes.values()) sink(s);
  judgeByClaims();
  lay([...shapes.values()]);
}

function persist(): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify([...shapes.values()]));
    globalThis.localStorage?.setItem(DEEPEST_KEY, JSON.stringify([...deepest]));
  } catch { /* storage blocked or full */ }
}

/** Forget shapes on blocks that now belong to someone else or are a road, and lay again those whose holder changed. */
function judgeByClaims(): void {
  if (!landRecordsReadable()) return;
  const changed: LandShape[] = [];
  let lost = false;
  for (const [key, s] of shapes) {
    if (!onOwnLand(s)) { shapes.delete(key); changed.push(s); lost = true; }
    else if (laid.has(key) && laid.get(key)!.holder !== holdingAt(s.cx, s.cz)?.ownerId) changed.push(s);
  }
  if (changed.length > 0) lay(changed);
  if (lost) persist();
}

/** The height (m over the world's radius) of a block's middle as it is now. */
export function shapedHeight(c: Cell): number {
  hydrateShapes();
  return shapes.get(keyOf(c))?.height ?? naturalHeight(c);
}
/** The deepest (m) a block was ever dug under its natural ground. */
export function deepestDug(c: Cell): number {
  hydrateShapes();
  return Math.max(deepest.get(keyOf(c)) ?? 0, shapes.get(keyOf(c))?.dug ?? 0);
}
export const isReshaped = (c: Cell): boolean => (shapes.get(keyOf(c))?.height ?? null) !== null;

/** Give one of your own blocks a new height, or its natural ground back. The caller asked `mayReshape`. False when there is no room for another record. */
export function reshapeBlock(c: Cell, ownerId: string, height: number | null, now = Date.now()): boolean {
  hydrateShapes();
  const old = shapes.get(keyOf(c));
  if (!old && shapes.size >= MAX_SHAPES) return false;
  shapes.set(keyOf(c), {
    cx: c.cx, cz: c.cz, ownerId, height: height === null ? null : Math.round(height * 1000) / 1000,
    dug: Math.max(deepestDug(c), height === null ? 0 : Math.round((naturalHeight(c) - height) * 1000) / 1000),
    updatedAt: Math.max(now, (old?.updatedAt ?? 0) + 1),
  });
  sink(shapes.get(keyOf(c))!);
  lay([c]);
  persist();
  shareSoon?.();
  return true;
}

export function listShapes(): LandShape[] {
  hydrateShapes();
  return [...shapes.values()];
}

// ── Sharing them ────────────────────────────────────────────────────

function tell(s: LandShape): void {
  try { gossip?.(s); } catch { /* noop */ }
}

/** Take in records from a peer. Returns how many were new and kept. */
export async function acceptPeerShapes(payload: unknown, now = Date.now()): Promise<number> {
  hydrateShapes();
  const list = (Array.isArray(payload) ? payload : [payload]).slice(0, MAX_SHAPES);
  const wanted = (s: LandShape) => newer(s, shapes.get(keyOf(s))) && (shapes.has(keyOf(s)) || shapes.size < MAX_SHAPES);
  const deeper = (s: LandShape) => s.dug > deepestDug(s);
  const fresh: LandShape[] = [];
  let sunk = false;
  for (const raw of list) {
    const s = readShape(raw);
    if (!s?.signature || !s.signerPublicKey || s.updatedAt - now > FUTURE_SLACK_MS) continue;
    if (fixedGround(s) || !withinReach(s)) continue;
    if (!onOwnLand(s)) {
      const slot = `${keyOf(s)}:${s.ownerId}`;
      const old = waiting.get(slot);
      if ((old ? s.updatedAt > old.updatedAt : waiting.size < MAX_WAITING)) waiting.set(slot, s);
      continue;
    }
    // An older one may still know of deeper digging.
    if (!wanted(s) && !deeper(s)) continue;
    if (!(await signedByOwner(payloadOf(s), s.signature, s.signerPublicKey, s.ownerId))) continue;
    // Look again: another record or claim may have landed while verifying.
    if (!onOwnLand(s)) continue;
    if (deeper(s)) { sink(s); sunk = true; }
    if (wanted(s)) { shapes.set(keyOf(s), s); fresh.push(s); }
    mendOwn(s, now);
  }
  if (sunk && fresh.length === 0) persist();
  if (fresh.length > 0) {
    lay(fresh);
    persist();
    for (const s of fresh) tell(s);
  }
  return fresh.length;
}

let sharing = false;
/** Sign and send what this player reshaped since. A locked key leaves it for the next try. Returns how many went out. */
export async function shareOwnShapes(): Promise<number> {
  hydrateShapes();
  const user = getCurrentUser();
  if (sharing || !user?.publicKey) return 0;
  const due = [...shapes.values()].filter((s) => !s.signature && s.ownerId === user.id && onOwnLand(s));
  if (due.length === 0) return 0;
  sharing = true;
  let sent = 0;
  try {
    const key = await getCachedPrivateKey().catch(() => null);
    if (!key) return 0;
    for (const s of due) {
      const signed = { ...s, signerPublicKey: user.publicKey, signature: await signWithIdentity(payloadOf(s), key) };
      // Dug again while it was being signed: that one goes out next.
      if (shapes.get(keyOf(s)) !== s) { shareSoon?.(); continue; }
      shapes.set(keyOf(s), signed);
      tell(signed);
      sent += 1;
    }
    if (sent > 0) persist();
  } finally {
    sharing = false;
  }
  return sent;
}

/** The land claims changed: judge the kept and the waiting records again. */
export async function recheckShapes(): Promise<void> {
  hydrateShapes();
  judgeByClaims();
  const ready = [...waiting].filter(([, s]) => onOwnLand(s));
  for (const [slot] of ready) waiting.delete(slot);
  if (ready.length > 0) await acceptPeerShapes(ready.map(([, s]) => s));
}

/** Start sharing: `send` hands one record to every connected peer. */
export function startSharingShapes(send: (s: LandShape) => void): void {
  gossip = send;
  let timer: ReturnType<typeof setTimeout> | null = null;
  shareSoon = () => {
    timer ??= setTimeout(() => { timer = null; void shareOwnShapes().catch(() => 0); }, SHARE_DELAY_MS);
  };
  hydrateShapes();
  subscribeLandClaims(() => { void recheckShapes().catch(() => undefined); shareSoon?.(); });
  window.addEventListener('user-login', shareSoon);
  setInterval(shareSoon, RETRY_MS);
  shareSoon();
}

export function _resetShapesForTest(send: ((s: LandShape) => void) | null = null): void {
  const all = [...shapes.values()];
  shapes.clear();
  lay(all);
  waiting.clear();
  deepest.clear();
  hydrated = false;
  gossip = send;
}
