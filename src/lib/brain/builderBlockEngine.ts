/**
 * BuilderBlockEngine — Phase 1 of `docs/BRAIN_NATURE_PHASES.md`.
 *
 * Single entry point for placing / removing / upgrading "blocks" in the
 * brain world. Lifts the SurfaceTree / SurfaceApartment pattern (UQRC body
 * + curvature pin + Earth-local site frame) into one reusable API.
 *
 * INVARIANT — the only writer of pin templates and the only place that
 * calls `physics.addBody` / `removeBody` / `pinPiece` / `unpin` for
 * builder content. Biology and renderers MUST go through this engine.
 * They never touch `field.axes`, `body.pos`, or pin templates directly.
 */
import {
  FEET_SHELL_RADIUS,
  EARTH_RADIUS,
  getEarthPose,
  getEarthLocalSiteFrame,
  earthLocalToWorld,
  type SiteFrame,
  type Vec3,
} from '@/lib/brain/earth';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { craterArcAt } from '@/lib/brain/craterCarve';
import { groundVersion } from '@/lib/brain/globe';
import { drawnGroundRadius, pointToScene, type LandWorldId } from '@/lib/brain/worldGround';

/**
 * Ground lift under a block, remembered per block object. The baked
 * terrain is fixed, so a block that has not moved stands on the same
 * height; re-casting it into the terrain mesh for every block on every
 * physics tick and every drawn frame was most of the engine's cost.
 * Inside the crater rim the ground follows the magma, so it is never
 * remembered there.
 */
const liftCache = new WeakMap<object, { x: number; y: number; z: number; lift: number }>();

function cachedGroundLift(spec: object, localUnit: [number, number, number]): number {
  const hit = liftCache.get(spec);
  if (hit && hit.x === localUnit[0] && hit.y === localUnit[1] && hit.z === localUnit[2]) return hit.lift;
  const lift = groundElevationAt(localUnit);
  if (craterArcAt(localUnit) === Infinity) {
    liftCache.set(spec, { x: localUnit[0], y: localUnit[1], z: localUnit[2], lift });
  } else {
    liftCache.delete(spec);
  }
  return lift;
}

export interface BuilderBlockSpec {
  /** Stable id (engine prefixes with kind for the underlying body id). */
  id: string;
  /** Species / structure tag — e.g. 'tree', 'apartment', 'flower'. */
  kind: string;
  /** Earth-local anchor (peer/site) the block is glued to. */
  anchorPeerId: string;
  /** Tangent-plane offset from the anchor, in metres. */
  rightOffset?: number;
  forwardOffset?: number;
  /** Vertical offset above the local surface, in metres. */
  upOffset?: number;
  /** Yaw around local-up, radians. Renderers may use it; engine stores it. */
  yaw?: number;
  /** UQRC body mass. */
  mass?: number;
  /** Curvature basin radius passed to `physics.pinPiece`. */
  basin?: number;
  /** Free-form metadata (species rules, stage, ttl, etc.). */
  meta?: Record<string, unknown>;
}

export interface BuilderBlock extends Required<Pick<BuilderBlockSpec,
  'id' | 'kind' | 'anchorPeerId' | 'rightOffset' | 'forwardOffset' | 'upOffset' | 'yaw' | 'mass' | 'basin'
>> {
  /** Underlying UQRC body id (`${kind}:${id}`). */
  bodyId: string;
  /** Mutable meta — biology may swap stage/ttl through `upgradeBlock`. */
  meta: Record<string, unknown>;
  /** Volumetric support-basin handle, owned by the engine and re-issued
   *  every tick at the live world transform. Replaces the old single-cell
   *  `physics.pinPiece` defect. */
  support: { id: number; cells: number[] };
  /** Engine tick counter at last placement / upgrade. */
  placedAt: number;
}

type Listener = (event: { type: 'place' | 'remove' | 'upgrade'; block: BuilderBlock }) => void;

/**
 * World transform of a block for the CURRENT Earth pose.
 *
 * Pure function of the block's cached Earth-local site frame and the
 * pose, so it can be evaluated either by the tick (to stamp the body and
 * its support basin) or by a renderer (to draw the block at exactly the
 * pose the ground is drawn at this frame). Renderers must prefer the
 * render-time evaluation: the tick stamp can be up to one frame old, and
 * Earth's centre slides ~2.6 m/s along its orbit, which showed up as
 * objects jittering sideways against a smoothly interpolated camera.
 */
export function blockWorldPos(spec: Required<Pick<BuilderBlockSpec,
  'anchorPeerId' | 'rightOffset' | 'forwardOffset' | 'upOffset'>>): [number, number, number] {
  return computeWorldPos(spec);
}

type Placed = Required<Pick<BuilderBlockSpec, 'anchorPeerId' | 'rightOffset' | 'forwardOffset' | 'upOffset'>>;

/** Where a block off the Earth stands in its world's frame, remembered while it does not move. */
const awayCache = new WeakMap<object, { lf: SiteFrame; key: string; at: Vec3 }>();

/** The world a block stands on, and its place in that world's frame; null on the Earth. */
export function blockAway(spec: Placed): { world: LandWorldId; at: Vec3 } | null {
  const lf = getEarthLocalSiteFrame(spec.anchorPeerId);
  const { world, normal: n, forward: f, right: x } = lf;
  if (!world) return null;
  const key = `${spec.rightOffset}|${spec.forwardOffset}|${spec.upOffset}|${groundVersion()}`;
  const hit = awayCache.get(spec);
  if (hit && hit.lf === lf && hit.key === key) return { world, at: hit.at };
  const base = drawnGroundRadius(n, world);
  const p = [0, 1, 2].map((i) => n[i] * base + f[i] * spec.forwardOffset + x[i] * spec.rightOffset);
  const l = Math.hypot(...p);
  const u: Vec3 = [p[0] / l, p[1] / l, p[2] / l];
  const r = drawnGroundRadius(u, world) + spec.upOffset;
  const at: Vec3 = [u[0] * r, u[1] * r, u[2] * r];
  awayCache.set(spec, { lf, key, at });
  return { world, at };
}

function computeWorldPos(spec: Placed): [number, number, number] {
  const away = blockAway(spec);
  if (away) return pointToScene(away.at, away.world);
  const pose = getEarthPose();
  const lf = getEarthLocalSiteFrame(spec.anchorPeerId);
  const localPos: [number, number, number] = [
    lf.normal[0] * EARTH_RADIUS + lf.forward[0] * spec.forwardOffset + lf.right[0] * spec.rightOffset,
    lf.normal[1] * EARTH_RADIUS + lf.forward[1] * spec.forwardOffset + lf.right[1] * spec.rightOffset,
    lf.normal[2] * EARTH_RADIUS + lf.forward[2] * spec.forwardOffset + lf.right[2] * spec.rightOffset,
  ];
  const worldRaw = earthLocalToWorld(localPos, pose);
  const dx = worldRaw[0] - pose.center[0];
  const dy = worldRaw[1] - pose.center[1];
  const dz = worldRaw[2] - pose.center[2];
  const r = Math.hypot(dx, dy, dz) || 1;
  // Lift the block to the LOCAL ground — land sits above the spherical
  // baseline. Without this, trees placed over land sink their trunks
  // into the displaced terrain (the user saw "tree tops with no
  // trunks" because the canopy stuck up while the trunk was buried).
  const localUnit: [number, number, number] = [
    localPos[0] / EARTH_RADIUS,
    localPos[1] / EARTH_RADIUS,
    localPos[2] / EARTH_RADIUS,
  ];
  const lift = cachedGroundLift(spec, localUnit);
  const k = (FEET_SHELL_RADIUS + lift + spec.upOffset) / r;
  return [
    pose.center[0] + dx * k,
    pose.center[1] + dy * k,
    pose.center[2] + dz * k,
  ];
}

class BuilderBlockEngine {
  private blocks = new Map<string, BuilderBlock>();
  /** Bare id → first block placed with it, so bare-id lookups (every NPC
   *  slot, every heartbeat tick) don't scan the whole world. */
  private byBareId = new Map<string, BuilderBlock>();
  private listeners = new Set<Listener>();
  private tickCounter = 0;
  private tickUnsub: (() => void) | null = null;

  /** Subscribe to physics ticks once the first block is placed so support
   *  basins are continuously re-issued at the live Earth-derived world
   *  position. Lazy because tests/SSR may construct the engine without a
   *  running physics loop. */
  private ensureTickHook(): void {
    if (this.tickUnsub) return;
    const physics = getBrainPhysics();
    this.tickUnsub = physics.subscribe(() => this.restampAll());
  }

  private restampAll(): void {
    if (this.blocks.size === 0) return;
    const physics = getBrainPhysics();
    for (const block of this.blocks.values()) {
      const newPos = computeWorldPos(block);
      const body = physics.getBody(block.bodyId);
      if (body) {
        // Keep bodies co-moving every tick, but only rewrite field cells
        // when the rounded lattice centre actually changes. The field is the
        // Earth's: a block on another world leaves no mark in it.
        if (!body.footing) block.support = physics.moveSupportBasin(block.support, body.pos, newPos, block.basin);
        body.pos[0] = newPos[0];
        body.pos[1] = newPos[1];
        body.pos[2] = newPos[2];
        body.vel[0] = 0; body.vel[1] = 0; body.vel[2] = 0;
      }
    }
  }

  placeBlock(spec: BuilderBlockSpec): BuilderBlock {
    const filled = {
      id: spec.id,
      kind: spec.kind,
      anchorPeerId: spec.anchorPeerId,
      rightOffset: spec.rightOffset ?? 0,
      forwardOffset: spec.forwardOffset ?? 0,
      upOffset: spec.upOffset ?? 0,
      yaw: spec.yaw ?? 0,
      mass: spec.mass ?? 8,
      basin: spec.basin ?? 0.25,
      meta: { ...(spec.meta ?? {}) },
    };
    const bodyId = `${filled.kind}:${filled.id}`;
    const existing = this.blocks.get(bodyId);
    if (existing) {
      // Idempotent re-place — return existing handle without touching physics.
      return existing;
    }
    const physics = getBrainPhysics();
    const worldPos = computeWorldPos(filled);
    const away = blockAway(filled);
    physics.addBody({
      id: bodyId,
      kind: 'piece',
      pos: [...worldPos] as [number, number, number],
      vel: [0, 0, 0],
      mass: filled.mass,
      trust: 1,
      meta: {
        attachedTo: 'earth-surface',
        structure: filled.kind,
        anchorPeerId: filled.anchorPeerId,
        ...filled.meta,
      },
      // Off the Earth it is solid to whoever walks there, in that world's frame.
      ...(away ? { footing: { id: away.world, prev: away.at, now: away.at } } : null),
    });
    // Volumetric basin written into the field — the support comes from
    // the local geometric region, not a single-cell pin.
    const support = away ? { id: -1, cells: [] } : physics.pinSupportBasin(worldPos, filled.basin, 0.6);
    const block: BuilderBlock = {
      bodyId,
      ...filled,
      support,
      placedAt: ++this.tickCounter,
    };
    this.blocks.set(bodyId, block);
    if (!this.byBareId.has(block.id)) this.byBareId.set(block.id, block);
    this.ensureTickHook();
    this.emit({ type: 'place', block });
    return block;
  }

  removeBlock(id: string, kind?: string): void {
    const bodyId = kind ? `${kind}:${id}` : id;
    // Allow callers to pass either the bare id (when kind known) or the bodyId.
    const block = this.blocks.get(bodyId) ?? this.findByBareId(id);
    if (!block) return;
    const physics = getBrainPhysics();
    try { physics.unpinSupportBasin(block.support); } catch { /* ignore */ }
    physics.removeBody(block.bodyId);
    this.blocks.delete(block.bodyId);
    if (this.byBareId.get(block.id) === block) {
      this.byBareId.delete(block.id);
      for (const b of this.blocks.values()) {
        if (b.id === block.id) { this.byBareId.set(b.id, b); break; }
      }
    }
    this.emit({ type: 'remove', block });
  }

  /**
   * Re-pin a block with a new basin / mass / kind. Used by biology for
   * lifecycle transitions (seed → sapling → tree). Position can also be
   * updated via `rightOffset` / `forwardOffset` for slow movement.
   */
  upgradeBlock(id: string, patch: Partial<Pick<BuilderBlockSpec,
    'kind' | 'anchorPeerId' | 'mass' | 'basin' | 'yaw' | 'rightOffset' | 'forwardOffset' | 'upOffset' | 'meta'>>): BuilderBlock | null {
    const block = this.blocks.get(id) ?? this.findByBareId(id);
    if (!block) return null;
    const physics = getBrainPhysics();
    if (patch.kind !== undefined) block.kind = patch.kind;
    if (patch.anchorPeerId !== undefined) block.anchorPeerId = patch.anchorPeerId;
    if (patch.mass !== undefined) block.mass = patch.mass;
    if (patch.yaw !== undefined) block.yaw = patch.yaw;
    if (patch.rightOffset !== undefined) block.rightOffset = patch.rightOffset;
    if (patch.forwardOffset !== undefined) block.forwardOffset = patch.forwardOffset;
    if (patch.upOffset !== undefined) block.upOffset = patch.upOffset;
    if (patch.meta) block.meta = { ...block.meta, ...patch.meta };

    const needsRepin = patch.basin !== undefined
      || patch.anchorPeerId !== undefined
      || patch.rightOffset !== undefined
      || patch.forwardOffset !== undefined
      || patch.upOffset !== undefined;
    if (needsRepin) {
      const newBasin = patch.basin ?? block.basin;
      const newPos = computeWorldPos(block);
      const body = physics.getBody(block.bodyId);
      const away = blockAway(block);
      if (away) {
        try { physics.unpinSupportBasin(block.support); } catch { /* ignore */ }
        block.support = { id: -1, cells: [] };
      } else if (body && newBasin === block.basin && !body.footing) {
        // Pure moves (NPC footsteps, drifting hives) only re-stamp the field
        // when the rounded lattice centre changes; a sub-cell step keeps the
        // existing basin instead of a full unpin/repin recomposition.
        try {
          block.support = physics.moveSupportBasin(block.support, body.pos, newPos, newBasin);
        } catch { /* ignore */ }
      } else {
        try { physics.unpinSupportBasin(block.support); } catch { /* ignore */ }
        block.support = physics.pinSupportBasin(newPos, newBasin, 0.6);
      }
      if (body) {
        body.pos[0] = newPos[0];
        body.pos[1] = newPos[1];
        body.pos[2] = newPos[2];
        body.footing = away ? { id: away.world, prev: away.at, now: away.at } : undefined;
        if (patch.mass !== undefined) body.mass = patch.mass;
        if (patch.kind !== undefined && body.meta) {
          (body.meta as Record<string, unknown>).structure = patch.kind;
        }
        if (patch.anchorPeerId !== undefined && body.meta) {
          (body.meta as Record<string, unknown>).anchorPeerId = patch.anchorPeerId;
        }
      }
      block.basin = newBasin;
    }
    block.placedAt = ++this.tickCounter;
    this.emit({ type: 'upgrade', block });
    return block;
  }

  getBlock(idOrBodyId: string): BuilderBlock | undefined {
    return this.blocks.get(idOrBodyId) ?? this.findByBareId(idOrBodyId) ?? undefined;
  }

  listBlocks(filter?: (b: BuilderBlock) => boolean): BuilderBlock[] {
    const all = Array.from(this.blocks.values());
    return filter ? all.filter(filter) : all;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private emit(event: Parameters<Listener>[0]): void {
    this.listeners.forEach((fn) => {
      try { fn(event); } catch (err) { console.warn('[builderBlockEngine] listener error', err); }
    });
  }

  private findByBareId(id: string): BuilderBlock | undefined {
    return this.byBareId.get(id);
  }
}

let singleton: BuilderBlockEngine | null = null;

export function getBuilderBlockEngine(): BuilderBlockEngine {
  if (!singleton) singleton = new BuilderBlockEngine();
  return singleton;
}

export type { BuilderBlockEngine };