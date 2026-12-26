/**
 * assetCaster — shared "pending cast" registry used by the in-Canvas
 * AssetCaster surface. Lets feature modules (portal drop, prefab place,
 * future tools) request a raycast click on Earth without each one
 * shipping its own invisible interaction sphere.
 *
 * Determinism: cast payload is whatever the requester provides; the
 * raycast surface only resolves the world-space hit point and forwards
 * it back via onHit. No randomness, no schedule, no side effects.
 */
import type { Vec3 } from '@/lib/brain/earth';
import type { LandWorldId } from '@/lib/brain/worldGround';

export type CastKind = 'portal' | 'prefab' | 'generic';

export interface GhostBox { kind: 'box'; w: number; h: number; d: number; color: string }
export interface GhostRing { kind: 'ring'; color: string }
export type Ghost = GhostBox | GhostRing;

export interface PendingCast {
  kind: CastKind;
  /** Human-readable hint shown while casting. */
  label?: string;
  /** Opaque payload returned to the handler. */
  payload?: unknown;
  /** Visual ghost rendered at hitPoint while positioning. */
  ghost: Ghost;
  /** Live ghost world-space position. For new placements this stays null
   *  until the user explicitly clicks/taps the grid; edits may seed it from
   *  the existing placement position. */
  hitPoint: Vec3 | null;
  /** Direction to seed the ghost at (edits), in the frame of `world`. Unlike
   *  `hitPoint` it stays true while that world moves. */
  localDir?: Vec3;
  /** The world of `localDir`; the Earth when left out. */
  world?: LandWorldId;
  /** True only after the user has explicitly dropped/positioned the ghost. */
  isPositioned: boolean;
  /** Yaw rotation (radians) around the surface normal. */
  yaw: number;
  /** Vertical stack offset (m) above the local surface. */
  upOffset: number;
  /** The player set `upOffset` by hand, so it no longer follows what lies under the ghost. */
  heightByHand?: boolean;
  /**
   * While true the ghost rides a couple of steps in front of the avatar,
   * recomputed each frame from the body's facing, instead of tracking the
   * pointer. Clicking "place" clears it and the ghost waits on the ground.
   */
  follow: boolean;
  /** Commit handler — runs when the user presses Confirm. */
  onConfirm: (hitPoint: Vec3, yaw: number, payload: unknown, upOffset: number) => void;
  /** Optional discard handler — runs when the user presses Cancel. */
  onCancel?: () => void;
}


type Listener = (cast: PendingCast | null) => void;

let pending: PendingCast | null = null;
const listeners = new Set<Listener>();

export function getPendingCast(): PendingCast | null {
  return pending;
}

export function setPendingCast(
  cast:
    | (Omit<PendingCast, 'yaw' | 'isPositioned' | 'upOffset' | 'follow'> & {
        yaw?: number;
        isPositioned?: boolean;
        upOffset?: number;
        follow?: boolean;
      })
    | null,
): void {
  pending = cast
    ? {
        yaw: 0,
        upOffset: 0,
        follow: false,
        ...cast,
        isPositioned: cast.isPositioned ?? !!cast.hitPoint,
      }
    : null;
  for (const l of listeners) {
    try { l(pending); } catch { /* listener crash isolated */ }
  }
}

/** Stop (or resume) the ghost following the avatar. */
export function setCastFollow(follow: boolean): void {
  if (!pending || pending.follow === follow) return;
  pending = { ...pending, follow };
  for (const l of listeners) {
    try { l(pending); } catch { /* noop */ }
  }
}


export function clearPendingCast(): void {
  const cur = pending;
  pending = null;
  for (const l of listeners) {
    try { l(null); } catch { /* noop */ }
  }
  if (cur?.onCancel) {
    try { cur.onCancel(); } catch { /* noop */ }
  }
}

/** Update the live ghost position without committing. */
export function updateCastHit(hit: Vec3, isPositioned = true): void {
  if (!pending) return;
  pending = { ...pending, hitPoint: hit, isPositioned };
  for (const l of listeners) {
    try { l(pending); } catch { /* noop */ }
  }
}

/**
 * Update the live ghost position WITHOUT notifying listeners. Used by the
 * frame loop to keep `hitPoint` synced to Earth's spin (so a committed
 * placement uses the world point under the ghost *right now*) while
 * avoiding per-frame React re-renders.
 */
export function setCastHitSilent(hit: Vec3, isPositioned = pending?.isPositioned ?? false): void {
  if (!pending) return;
  pending.hitPoint = hit;
  pending.isPositioned = isPositioned;
}

/** Adjust ghost yaw (radians). Notifies listeners so HUD reflects state. */
export function rotateCast(delta: number): void {
  if (!pending) return;
  pending = { ...pending, yaw: (pending.yaw ?? 0) + delta };
  for (const l of listeners) {
    try { l(pending); } catch { /* noop */ }
  }
}

/** Set the yaw the next confirm hands over, without a React notify. */
export function setCastYawSilent(yaw: number): void {
  if (pending) pending.yaw = yaw;
}

/** Set the ghost's vertical stack offset (m). Notifies listeners. */
export function setCastUpOffset(up: number): void {
  if (!pending) return;
  const next = Math.max(0, up);
  if (Math.abs((pending.upOffset ?? 0) - next) < 1e-4) return;
  pending = { ...pending, upOffset: next };
  for (const l of listeners) {
    try { l(pending); } catch { /* noop */ }
  }
}

/** The player raises or lowers the ghost by hand (m). Back on the ground, it stacks by itself again. */
export function nudgeCastHeight(delta: number): void {
  if (!pending) return;
  const up = Math.max(0, (pending.upOffset ?? 0) + delta);
  pending = { ...pending, upOffset: up, heightByHand: up > 0 };
  for (const l of listeners) {
    try { l(pending); } catch { /* noop */ }
  }
}

/** The placement being moved, when the ghost in hand is one that already stands. */
export function castMovingId(cast: PendingCast | null): string | undefined {
  return (cast?.payload as { placementId?: string } | undefined)?.placementId;
}

/** Same as `setCastUpOffset` but without a React notify (frame loop use). */
export function setCastUpOffsetSilent(up: number): void {
  if (!pending) return;
  pending.upOffset = Math.max(0, up);
}

/** Commit the placement at the current dropped hitPoint. No-op if not positioned. */
export function confirmCast(): void {
  const cur = pending;
  if (!cur || !cur.hitPoint || !cur.isPositioned) return;
  const hit = cur.hitPoint;
  const yaw = cur.yaw ?? 0;
  const upOffset = cur.upOffset ?? 0;
  pending = null;
  for (const l of listeners) {
    try { l(null); } catch { /* noop */ }
  }
  try { cur.onConfirm(hit, yaw, cur.payload, upOffset); } catch (err) { console.warn('[cast] onConfirm threw', err); }
}

let committer: (() => void) | null = null;

/** The ghost's own Place, which checks the spot first. Returns a cleanup. */
export function setCastCommitter(fn: () => void): () => void {
  committer = fn;
  return () => { if (committer === fn) committer = null; };
}

/**
 * Place from a button outside the canvas. Goes the same way as the ghost's
 * own tick, so a spot that won't do is refused and the ghost stays in hand.
 */
export function requestCastCommit(): void {
  if (committer) committer(); else confirmCast();
}

export function subscribeCast(listener: Listener): () => void {
  listeners.add(listener);
  // prime with current state for late subscribers
  try { listener(pending); } catch { /* noop */ }
  return () => { listeners.delete(listener); };
}
