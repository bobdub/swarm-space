/**
 * ═══════════════════════════════════════════════════════════════════════
 * UQRC PHYSICS — bodies as point samples of the 3-D field
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Movement is integrated from the field's gradient (drift force) minus the
 * gradient of curvature magnitude (curvature pressure → "collision").
 * Bodies inject Gaussian bumps back into the field each tick, scaled by mass.
 *
 *   F_drift(b)   = − Σ_a sample ∇u_a at b.position    (down-hill flow)
 *   F_collide(b) = − ∇‖[D_μ, D_ν]‖ at b.position
 *   v += dt · (F_drift + F_collide + intent − γ·v)
 *   x += dt · v
 *
 * Symplectic-like Verlet, with strong damping γ to keep the system bounded.
 * Runs on the main thread, throttled to physicsHz; render frame reads the
 * latest body transforms via getBodies().
 */

import {
  createField3D,
  step3D,
  inject3D,
  pin3D,
  unpin3D,
  gradient3D,
  curvatureGradient,
  curvatureAt,
  qScore3D,
  commutatorNorm3D,
  entropyHessianNorm3D,
  serializeField3D,
  deserializeField3D,
  writePinTemplate,
  schedulePinRelaxation,
  idx3,
  FIELD3D_N,
  FIELD3D_AXES,
  FIELD3D_NU,
  FIELD3D_LAMBDA,
  type Field3D,
  type Field3DSnapshot,
} from '../uqrc/field3D';
import {
  ATMOSPHERE_RADIUS,
  EARTH_RADIUS,
  EARTH_SPIN_PERIOD,
  getEarthPose,
  quatRotate,
  BODY_SHELL_RADIUS,
  type EarthPose,
  worldPosToLocalNormal,
} from './earth';
import { causalCollide } from './collide';
import { standsInCindraLava } from './cindraLava';
import {
  initLavaMantle,
  lavaMantleReassertDue,
  sampleMantleRadialAcceleration,
  updateLavaMantlePin,
} from './lavaMantle';
import {
  getVolcanoOrgan,
  SHARED_VOLCANO_ANCHOR_ID,
} from './volcanoOrgan';
import {
  sunEarthRoundTrip,
  speedLimitFromMph,
  classifyCausalState,
  type CausalProbe,
  type CausalState,
  type ProbeHistorySample,
} from './lightspeed';
import { EARTH_CORE_RADIUS } from './earthCore';
import { FOOT_CUSHION, getEarthPoseTime } from './earth';
import { groundElevationAt, groundWalkScaleAt, isSwimmingAt, supportElevationAt } from './groundHeight';
import { climbOutSpot, holdInPit, pitStandAt, type PitSource } from './pitHold';
import { confineToDecks, hasDeckWalls } from './sea/deckSupport';
import { containInVent, inMagmaAt } from './craterCarve';
import {
  BODY_LIFT_M, dirFromFrame, dirToFrame, earthLocalPointToWorld, footingAt, footingById, fromFrame, toFrame, walkOn, worldToEarthLocal,
  type Footing, type Walker,
} from './footing';
import type { ShapedWalls, WallsRound } from './shapedWalls';
import { isLandWorld, worldRadius } from './worldGround';
import { HOLD_SPEED, ROLL_DRAG, alongGround, balanceLean, newWheel, slopePull, steerWheel, type Wheel } from './unicycle';
import './moon'; // the Moon is ground too

/** Why a body was rescued back to the village. */
export type RescueReason = 'core' | 'lava' | 'cindra';

/** Radial launch speed of a jump (m/s): v = √(2·g·h) for a 1 m rise under
 *  real gravity, ≈ 0.9 s in the air, enough to clear a 0.6 m boat rail. */
export const JUMP_SPEED = Math.sqrt(2 * 9.81 * 1.0);
/** Longest a jump can stay airborne before the settle band takes over (s). */
const JUMP_MAX_AIR_S = 3;
/** Gravitational acceleration at the surface (m/s²). Airborne walkers fall
 *  under it, like a real body; resting on the ground the mantle collider
 *  holds them instead. */
export const GRAVITY = 9.81;
/** A human's terminal velocity in air (m/s); quadratic drag sets it. */
export const TERMINAL_VELOCITY = 53;
/** Feet more than this above their support are airborne (m). */
const AIR_GAP_M = 0.3;
/** Speed cap while falling: above the terminal velocity, so drag sets it. */
const FALL_MAX_SPEED = 60;
/** Body radius used against deck walls (rails, hulls) (m). */
const DECK_BODY_RADIUS = 0.35;

export type BodyKind = 'avatar' | 'infinity' | 'portal' | 'piece' | 'self';

export interface Body {
  id: string;
  kind: BodyKind;
  // World position — kept in lattice units (0..N) internally, exposed
  // as world units (0..WORLD_SIZE) via getBodies().
  pos: [number, number, number];
  vel: [number, number, number];
  mass: number;        // injection amplitude scaler
  trust: number;       // 0..1, used for visual + injection scale
  meta?: Record<string, unknown>;
  /** Position at the START of the current fixed step. Written by the
   *  integrator, read only by `getBodyRenderPos` for visual smoothing —
   *  never by collision, tools or world mutation. */
  prevPos?: [number, number, number];
  /** Earth-local (co-rotating) position at the START and END of the
   *  current fixed step. Renderers interpolate in THIS frame and remap
   *  through the frame's Earth pose, so the body can never fall out of
   *  register with the ground while Earth translates along its orbit. */
  prevLocal?: [number, number, number];
  local?: [number, number, number];
  /**
   * Render-only body that follows a transform it is given (a remote
   * peer's avatar: that peer's own device solves its physics). The tick
   * carries it with Earth's spin and nothing else: no field drift,
   * collision, terrain settle or obstacle push-out.
   */
  kinematic?: boolean;
  /**
   * Standing on something other than the Earth (`footing.ts`): which, and the
   * body's centre in that footing's own frame at the START and END of the step.
   * Written by the tick; renderers interpolate in it, as in `local`.
   */
  footing?: { id: string; prev: [number, number, number]; now: [number, number, number] };
}


export interface Intent {
  fwd: number;
  right: number;
  yaw: number;        // rotation, used by client to choose forward vector
  /** Optional surface tangent basis. When present, fwd/right are pushed
   *  along this local plane instead of world XZ. Required for the hollow
   *  Earth interior so movement follows the inner shell, not world axes. */
  basis?: {
    up: [number, number, number];
    forward: [number, number, number];
    right: [number, number, number];
  };
}

// WORLD_SIZE scales with WORLD_SCALE (×212.5) so the relative geometry
// (Earth/sun/galaxy occupy the same fraction of the lattice as before)
// is preserved. Old: 60 m. New: 60 × 212.5 = 12 750 m. Field lattice
// stays 24³ → 531 m / cell. Earth (1700 m radius) spans ≈ 3.2 cells —
// identical to the pre-scale stamp resolution.
export const WORLD_SIZE = 60 * 212.5;    // 12 750 m
export const PHYSICS_HZ = 60;
/**
 * The UQRC operator runs on its own clock (docs/PROJECT_SOURCE_OF_TRUTH.md:
 * field ticks at 4 Hz, bodies at 60 Hz). One full 24³×3 lattice sweep costs
 * ~2.4 ms, so stepping it every physics tick blew the 16.6 ms frame budget.
 * Bodies keep sampling u between field steps — the operator is the only
 * writer of `field.axes`, exactly as before, it simply advances at its
 * documented rate.
 */
export const FIELD_HZ = 4;
/** @deprecated superseded by FIELD_HZ — kept for callers/tests. */
export const FIELD_TICKS_PER_PHYSICS = 1;

/** Max fixed steps run in one drive() pass — bounds catch-up after a stall. */
export const MAX_CATCHUP_STEPS = 4;


const dt = 1 / PHYSICS_HZ;
/** ν Δu coupling on the body integrator (informational viscosity). */
const NU_BODY = FIELD3D_NU;
/** Σ_μ 𝒟_μ u coupling — strength of the gradient drift on the body. */
const DRIFT_COUPLING = 8.0;
/** Player intent is a tangential push along the field's tangent plane.
 *  Bumped 3× alongside AVATAR_WALK_SPEED_MPH so terminal velocity
 *  (≈ INTENT_COUPLING / (GAMMA_BASE · √m)) actually reaches the new cap.
 *  Previous 6.0 produced terminal ≈ 3.7 m/s (~8 mph), well under the
 *  60-mph clamp — raising the clamp alone left the avatar feeling slow. */
const INTENT_COUPLING = 18.0;
/** Mild self-damping prevents body energy from accumulating to NaN over hours. */
const GAMMA_BASE = 1.2;
const MAX_SPEED_BASE = 6.0;
const SURFACE_RECOVERY_SPEED_BASE = 32.0;
/**
 * Avatar walk-speed cap, derived through the 𝒞_light closure relation.
 *   v_walk = 5 mph · 0.44704 m·s⁻¹/mph  ≈ 2.2352 m/s
 * Per-tick step v·Δt ≈ 0.0373 m, well under one lattice cell (~531 m),
 * so causality holds. This cap applies ONLY to the tangential (walk-plane)
 * velocity of surface humanoids — radial recovery from the mantle pin is
 * unaffected so bodies sunk into the basin can still be pushed back out.
 */
/**
 * Lobby base walk cap, 3× the original 20 mph baseline. 60 mph ≈ 26.82
 * m/s; per-tick step ≈ 0.447 m vs lattice cell ≈ 531 m — ~0.08% of the
 * 𝒞_light closure budget (c_sim ≈ 71 300 mph), so causality is intact
 * and `speedLimitFromMph` stays well below its throw threshold.
 */
export const AVATAR_WALK_SPEED_MPH = 60;
export const AVATAR_WALK_SPEED_MPS = speedLimitFromMph(AVATAR_WALK_SPEED_MPH);
const SURFACE_WALK_SPEED = AVATAR_WALK_SPEED_MPS;
/** Non-surface bodies enter the Earth-local frame inside the same atmosphere
 * radius used by the Earth model. Surface-attached humanoids remain in that
 * frame unconditionally: attachment is a physical relationship, not a
 * transient altitude test. */
function getAtmosphereShell(): number { return ATMOSPHERE_RADIUS; }

type SupportBasinHandle = {
  id: number;
  cells: number[];
};

type SupportContribution = {
  cells: number[];
  axes: Map<number, [number, number, number]>;
};

function worldToLattice(p: number, N: number): number {
  // Centre world (0..WORLD_SIZE) in the torus middle; allow negative wrap.
  return ((((p / WORLD_SIZE + 0.5) * N) % N) + N) % N;
}

function latticeToWorld(p: number, N: number): number {
  return (p / N - 0.5) * WORLD_SIZE;
}

export function integrateCoRotatingBody(params: {
  pos: [number, number, number];
  vel: [number, number, number];
  acc: [number, number, number];
  gamma: number;
  maxSpeed: number;
  prevPose: EarthPose;
  nextPose: EarthPose;
}): { pos: [number, number, number]; vel: [number, number, number] } {
  const { pos, vel, acc, gamma, maxSpeed, prevPose, nextPose } = params;
  const prevRelative: [number, number, number] = [
    pos[0] - prevPose.center[0],
    pos[1] - prevPose.center[1],
    pos[2] - prevPose.center[2],
  ];
  const localPos = quatRotate(prevPose.invSpinQuat, prevRelative);
  const localVel = quatRotate(prevPose.invSpinQuat, vel);
  const localAcc = quatRotate(prevPose.invSpinQuat, acc);
  localVel[0] += dt * (localAcc[0] - gamma * localVel[0]);
  localVel[1] += dt * (localAcc[1] - gamma * localVel[1]);
  localVel[2] += dt * (localAcc[2] - gamma * localVel[2]);
  const sp = Math.hypot(localVel[0], localVel[1], localVel[2]);
  if (sp > maxSpeed) {
    const k = maxSpeed / sp;
    localVel[0] *= k; localVel[1] *= k; localVel[2] *= k;
  }
  localPos[0] += dt * localVel[0];
  localPos[1] += dt * localVel[1];
  localPos[2] += dt * localVel[2];
  const worldPos = quatRotate(nextPose.spinQuat, localPos);
  const worldVel = quatRotate(nextPose.spinQuat, localVel);
  return {
    pos: [
      nextPose.center[0] + worldPos[0],
      nextPose.center[1] + worldPos[1],
      nextPose.center[2] + worldPos[2],
    ],
    vel: [worldVel[0], worldVel[1], worldVel[2]],
  };
}

export class UqrcPhysics {
  private field: Field3D;
  private bodies = new Map<string, Body>();
  private intent = new Map<string, Intent>();
  /** Who has a wheel under them (`unicycle.ts`). */
  private wheels = new Map<string, Wheel>();
  private timer: ReturnType<typeof setInterval> | null = null;
  /** rAF handle for the display-locked step pump. */
  private raf: number | null = null;
  /** Leftover real time (seconds) not yet consumed by a fixed step. */
  private accumulator = 0;
  /** Wall-clock ms of the last drive() call. */
  private lastDriveMs = 0;
  /** Wall-clock ms attributed to the most recent fixed step (interpolation origin). */
  private lastStepAtMs = 0;

  private listeners = new Set<() => void>();
  private lastQ = 0;
  private restored = false;
  private lastCausalProbe: CausalProbe | null = null;
  private prevCausalSample: ProbeHistorySample | null = null;
  private lastCausalState: CausalState = 'dead';
  /** Edge-trigger guards: body ticks outnumber field ticks 15:1. */
  private lastQFieldTick = -1;
  private lastCausalProbeFieldTick = -1;
  private causalProbeRuns = 0;
  private causalRelaxations = 0;
  private lastPose: EarthPose | null = null;
  /** Walkers on other worlds: the pose their `pos` is true at, and that `pos`, to tell when somebody put them elsewhere. */
  private carried = new Map<string, { pose: EarthPose; at: [number, number, number] }>();
  /** Seconds of body-time owed to the field operator (FIELD_HZ clock). */
  private fieldAccum = 0;

  /** Per-body dwell timer (seconds) inside the inner core. Triggers a
   *  respawn-to-village rescue once a body has been below
   *  EARTH_CORE_RADIUS for more than CORE_ESCAPE_DWELL_S. */
  private coreDwell = new Map<string, number>();
  /** Optional rescue hook — set by the scene to teleport a body that has
   *  fallen through the volcano back to the shared village. Pure callback;
   *  physics only invokes it, the scene supplies the spawn point. */
  private coreRescue: ((id: string, reason: RescueReason) => void) | null = null;
  /** Builder support is an overlay, never an owner of the shared mantle
   * template. Keeping it separate prevents one moving pub prop from erasing
   * Earth or a neighbouring prop when its old stamp is removed. */
  private supportBasins = new Map<number, SupportContribution>();
  /** Running Σ of every live support contribution per lattice cell, plus
   * how many basins own it. Composing a cell is base + sum, O(1), so a
   * village of N builds crossing a lattice cell together costs O(N), not
   * O(N²) (each rebuild used to walk every other basin for every cell). */
  private supportSum = new Map<number, { v: [number, number, number]; owners: number }>();
  private supportBase = new Map<number, [number, number, number]>();
  private nextSupportBasinId = 1;
  /** Last finite Earth-local state for surface bodies. Used only if a bad
   * sample produces NaN/Infinity; normal finite motion never reads it. */
  private stableSurfaceLocal = new Map<string, [number, number, number]>();
  /** The dug holes on this device, once the world hands them in. */
  private pits: PitSource | null = null;
  /** The dug hole whose walls hold a body, by body id. */
  private pitHeld = new Map<string, string>();
  /** The sides of holes in the ground of other worlds, once the world hands them in. */
  private shapedWalls: ShapedWalls | null = null;
  /** Who is down such a hole, by body id. */
  private walledIn = new Map<string, WallsRound>();
  /** Seconds in the air for bodies mid-jump. */
  private airborne = new Map<string, number>();

  /** The hardest the local player came down on another world since it was last asked: on which, and how fast (m/s). */
  private landings = new Map<string, { on: string; speed: number }>();

  /** Register the rescue hook (scene-owned: it knows the village anchor). */
  setCoreRescue(fn: ((id: string, reason: RescueReason) => void) | null): void {
    this.coreRescue = fn;
  }

  constructor() {
    this.field = createField3D(FIELD3D_N);
    initLavaMantle(this.field);
  }

  /**
   * Fixed-step simulation, phase-locked to the display.
   *
   * A naked `setInterval(tick, 16.7)` is not aligned with the compositor:
   * some animation frames saw two ticks, others none, and because the
   * camera reads body positions straight from the sim that beat showed up
   * as the ground bouncing. We now accumulate real elapsed time and run
   * whole `dt` steps from `requestAnimationFrame`, capping the catch-up so
   * a stalled tab can't spiral. Hidden tabs (no rAF) fall back to the
   * interval so the world keeps evolving in the background.
   */
  start(): void {
    if (typeof window === 'undefined') return;
    if (this.raf !== null || this.timer) return;
    this.accumulator = 0;
    this.lastDriveMs = performance.now();
    const pump = (nowMs: number) => {
      this.raf = requestAnimationFrame(pump);
      this.drive(nowMs);
    };
    this.raf = requestAnimationFrame(pump);
    // Background safety net: when the tab is hidden rAF stops firing, so
    // a slow interval keeps the accumulator draining.
    this.timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') return;
      this.drive(performance.now());
    }, 100);
  }

  stop(): void {
    if (this.raf !== null) { cancelAnimationFrame(this.raf); this.raf = null; }
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  /** Drain real elapsed time into whole fixed steps. */
  private drive(nowMs: number): void {
    const elapsed = Math.max(0, (nowMs - this.lastDriveMs) / 1000);
    this.lastDriveMs = nowMs;
    // Ignore absurd gaps (tab restore, debugger pause) instead of
    // replaying minutes of simulation in one frame.
    this.accumulator = Math.min(this.accumulator + elapsed, dt * MAX_CATCHUP_STEPS);
    let steps = 0;
    while (this.accumulator >= dt && steps < MAX_CATCHUP_STEPS) {
      this.accumulator -= dt;
      this.lastStepAtMs = nowMs - this.accumulator * 1000;
      this.tick();
      steps++;
    }
  }

  /** The clock of the frame being drawn, so everything in it is blended alike. */
  private frameMs = 0;

  /**
   * Pin the clock for the frame about to be drawn. Reading the time again for
   * each body put the ones drawn later a few centimetres further on whenever
   * they all moved fast together, as everyone aboard a flying ship does.
   */
  beginFrame(nowMs: number): void {
    this.frameMs = nowMs;
    this.carryAlong(getEarthPose());
  }

  /**
   * The pose a body's `pos` is true at: the last step's, or this frame's for a
   * walker on another world. Read where somebody is on a moving world with this
   * one, never with whatever pose it is by now.
   */
  placedAt(id: string): EarthPose {
    const b = this.bodies.get(id);
    return (b && this.carriedPose(b)) ?? this.lastPose ?? getEarthPose();
  }

  private carriedPose(b: Body): EarthPose | null {
    const c = this.carried.get(b.id);
    return c && c.at.every((v, i) => v === b.pos[i]) ? c.pose : null;
  }

  /**
   * Take whoever walks on the Moon or a planet along to this frame. Those worlds
   * cross the scene by many metres between a step and the frame after it, so
   * a place read from the step would be one somewhere else on the ground, or off it.
   */
  private carryAlong(pose: EarthPose): void {
    for (const b of this.bodies.values()) {
      const f = b.footing && footingById(b.footing.id);
      const from = this.carriedPose(b);
      if (!f?.world || !from || from === pose) continue;
      const end = f.frame(pose);
      b.vel = quatRotate(pose.spinQuat, dirFromFrame(end, dirToFrame(f.frame(from), quatRotate(from.invSpinQuat, b.vel))));
      const w = earthLocalPointToWorld(fromFrame(end, b.footing!.now), pose);
      b.pos[0] = w[0]; b.pos[1] = w[1]; b.pos[2] = w[2];
      this.carried.set(b.id, { pose, at: w });
    }
  }

  /** How far (0..1) the frame at `nowMs` lies between the last two steps. */
  renderBlend(nowMs: number): number {
    const at = Math.abs(nowMs - this.frameMs) < 50 ? this.frameMs : nowMs;
    const a = (at - this.lastStepAtMs) / (dt * 1000);
    return a < 0 ? 0 : a > 1 ? 1 : a;
  }

  /**
   * Visually smoothed body position for renderers.
   *
   * The sim advances in fixed steps; frames land between them. Lerping
   * `prevPos → pos` by the fractional step alpha removes the sampling
   * stutter without touching the integrator. Physics-authoritative
   * consumers (collision, tools, world mutation) must keep using
   * `getBody().pos`.
   */
  getBodyRenderPos(
    id: string,
    nowMs: number = typeof performance !== 'undefined' ? performance.now() : 0,
    out?: [number, number, number],
  ): [number, number, number] | undefined {
    const b = this.bodies.get(id);
    if (!b) return undefined;
    const target = out ?? ([0, 0, 0] as [number, number, number]);
    const prev = b.prevPos;
    if (!prev) {
      target[0] = b.pos[0]; target[1] = b.pos[1]; target[2] = b.pos[2];
      return target;
    }
    const a = this.renderBlend(nowMs);
    const held = b.footing && footingById(b.footing.id);
    if (held) {
      const { prev: p, now: q } = b.footing!;
      const pose = getEarthPose();
      const w = earthLocalPointToWorld(fromFrame(held.drawn(pose), [
        p[0] + (q[0] - p[0]) * a, p[1] + (q[1] - p[1]) * a, p[2] + (q[2] - p[2]) * a,
      ]), pose);
      target[0] = w[0]; target[1] = w[1]; target[2] = w[2];
      return target;
    }
    // Prefer the Earth-local track. Interpolating in world space would
    // leave the body at the Earth pose of the last TICK while the ground
    // is drawn at the pose of THIS FRAME; Earth's centre translates along
    // its orbit at ~2.6 m/s, so that offset re-appeared every frame as a
    // few centimetres of vertical shake. Remapping the local track through
    // the frame pose keeps body and ground in permanent register.
    if (b.local && b.prevLocal) {
      const pose = getEarthPose();
      const lx = b.prevLocal[0] + (b.local[0] - b.prevLocal[0]) * a;
      const ly = b.prevLocal[1] + (b.local[1] - b.prevLocal[1]) * a;
      const lz = b.prevLocal[2] + (b.local[2] - b.prevLocal[2]) * a;
      const w = quatRotate(pose.spinQuat, [lx, ly, lz]);
      target[0] = pose.center[0] + w[0];
      target[1] = pose.center[1] + w[1];
      target[2] = pose.center[2] + w[2];
      return target;
    }
    target[0] = prev[0] + (b.pos[0] - prev[0]) * a;
    target[1] = prev[1] + (b.pos[1] - prev[1]) * a;
    target[2] = prev[2] + (b.pos[2] - prev[2]) * a;
    return target;
  }



  addBody(b: Body): void {
    this.bodies.set(b.id, b);
    if (
      (b.kind === 'self' || b.kind === 'avatar') &&
      b.meta?.attachedTo === 'earth-surface' &&
      b.pos.every(Number.isFinite)
    ) {
      const pose = getEarthPose();
      this.stableSurfaceLocal.set(b.id, quatRotate(pose.invSpinQuat, [
        b.pos[0] - pose.center[0],
        b.pos[1] - pose.center[1],
        b.pos[2] - pose.center[2],
      ]));
    }
  }

  removeBody(id: string): void {
    this.bodies.delete(id);
    this.carried.delete(id);
    this.airborne.delete(id);
    this.landings.delete(id);
    this.intent.delete(id);
    this.wheels.delete(id);
    this.stableSurfaceLocal.delete(id);
    this.pitHeld.delete(id);
    this.walledIn.delete(id);
  }

  /** Hard placement begins on a new floor, not in the middle of an old jump. */
  resetAirborne(id: string): void { this.airborne.delete(id); this.landings.delete(id); }

  /** The hardest landing of the local player on another world since the last call, or null. */
  takeLanding(id: string): { on: string; speed: number } | null {
    const landing = this.landings.get(id) ?? null;
    this.landings.delete(id);
    return landing;
  }

  setIntent(id: string, i: Intent): void {
    this.intent.set(id, i);
  }

  /** Put a wheel under a body, or take it away. Safe to call every frame. */
  setWheel(id: string, on: boolean): void {
    if (!on) this.wheels.delete(id);
    else if (!this.wheels.has(id)) this.wheels.set(id, newWheel());
  }

  getWheel(id: string): Wheel | undefined {
    return this.wheels.get(id);
  }

  /**
   * The wheel a body rolls on this tick, steered, with its push, the slope
   * under it and whether it touches the ground. Null for someone on foot, and
   * wherever a wheel is no use: afloat or down a dug hole.
   */
  private rollFor(b: Body, pose: EarthPose, intent: Intent | undefined): {
    wheel: Wheel; ahead: [number, number, number]; pedal: number; turn: number; slope: number; grounded: boolean;
  } | null {
    const wheel = this.wheels.get(b.id);
    if (!wheel) return null;
    const rel: [number, number, number] = [b.pos[0] - pose.center[0], b.pos[1] - pose.center[1], b.pos[2] - pose.center[2]];
    const r = Math.hypot(...rel) || 1;
    const up: [number, number, number] = [rel[0] / r, rel[1] / r, rel[2] / r];
    const n = worldPosToLocalNormal(b.pos, pose);
    const feet = r - BODY_SHELL_RADIUS - FOOT_CUSHION;
    if (!intent?.basis || this.pitHeld.has(b.id) || isSwimmingAt(n, feet)) {
      Object.assign(wheel, newWheel());
      return null;
    }
    const cy = Math.cos(intent.yaw), sy = Math.sin(intent.yaw);
    const { forward: f, right: s } = intent.basis;
    const looking = [0, 1, 2].map((i) => cy * f[i] - sy * s[i]) as [number, number, number];
    const wish = [0, 1, 2].map((i) =>
      looking[i] * intent.fwd + (cy * s[i] + sy * f[i]) * intent.right) as [number, number, number];
    const ahead = (wheel.heading && alongGround(quatRotate(pose.spinQuat, wheel.heading), up)) ?? alongGround(looking, up);
    if (!ahead) return null;
    const grounded = !this.airborne.has(b.id) && feet - this.supportFor(b, n, feet) <= AIR_GAP_M;
    const back = intent.fwd < 0 && Math.abs(intent.right) <= -intent.fwd;
    // In the air the wheel turns freely: it neither steers nor drives.
    const steer = grounded ? steerWheel(ahead, up, wish, back, wheel.speed, dt) : { heading: ahead, pedal: 0, turn: 0 };
    const local = quatRotate(pose.invSpinQuat, steer.heading);
    wheel.heading = local;
    wheel.rolling = true;
    let slope = 0;
    // On the bare ground, not a floor, a deck or a road over it.
    if (grounded && Math.abs(feet - groundElevationAt(n)) < AIR_GAP_M) {
      const half = 0.5 / EARTH_RADIUS;
      const at = (k: number) => {
        const p: [number, number, number] = [n[0] + local[0] * k, n[1] + local[1] * k, n[2] + local[2] * k];
        const l = Math.hypot(...p);
        return groundElevationAt([p[0] / l, p[1] / l, p[2] / l]);
      };
      slope = slopePull(at(half) - at(-half));
    }
    return { wheel, ahead: steer.heading, pedal: steer.pedal, turn: steer.turn, slope, grounded };
  }

  /**
   * Jump: a radial impulse for a surface walker standing on something
   * (ground, a deck, the shallows). While airborne the settle band, which
   * otherwise damps radial motion to keep feet still, steps aside, so the
   * mantle's own radial pull brings the body back down. Swimmers cannot
   * jump. Returns true when the jump happened.
   */
  jump(id: string, speed: number = JUMP_SPEED): boolean {
    const b = this.bodies.get(id);
    if (!b || (b.kind !== 'self' && b.kind !== 'avatar')) return false;
    if (b.meta?.attachedTo !== 'earth-surface') return false;
    if (this.airborne.has(id)) return false;
    const pose = getEarthPose();
    const held = footingAt(worldToEarthLocal(b.pos, pose), pose);
    if (held) {
      const f = held.frame(pose);
      const c = toFrame(f, worldToEarthLocal(b.pos, pose));
      if (held.clearance(c) > 0.2) return false;
      const up = quatRotate(pose.spinQuat, dirFromFrame(f, held.up(c)));
      for (let i = 0; i < 3; i++) b.vel[i] += up[i] * speed;
      this.airborne.set(id, 0);
      return true;
    }
    const rx = b.pos[0] - pose.center[0];
    const ry = b.pos[1] - pose.center[1];
    const rz = b.pos[2] - pose.center[2];
    const r = Math.hypot(rx, ry, rz);
    if (!(r > 1e-6)) return false;
    const n = worldPosToLocalNormal(b.pos, pose);
    const feet = r - BODY_SHELL_RADIUS - FOOT_CUSHION;
    if (isSwimmingAt(n, feet)) return false;
    const support = this.supportFor(b, n, feet);
    if (feet - support > 0.2) return false; // already in the air
    const ux = rx / r, uy = ry / r, uz = rz / r;
    const vRad = b.vel[0] * ux + b.vel[1] * uy + b.vel[2] * uz;
    const add = speed - Math.max(0, vRad);
    b.vel[0] += add * ux; b.vel[1] += add * uy; b.vel[2] += add * uz;
    this.airborne.set(id, 0);
    return true;
  }

  /** What holds a walker's feet: the ground, water or a deck, or the floor of a dug hole. */
  private supportFor(b: Body, n: [number, number, number], feet: number): number {
    // Everyone else is placed by their own device, so only the local player is held here.
    if (b.kind !== 'self' || !this.pits) return supportElevationAt(n, feet);
    const pit = pitStandAt(this.pits, n, feet, this.pitHeld.get(b.id) ?? null);
    if (pit?.held) this.pitHeld.set(b.id, pit.cellKey);
    else this.pitHeld.delete(b.id);
    return pit ? pit.floor : supportElevationAt(n, feet);
  }

  setPits(pits: PitSource | null): void {
    this.pits = pits;
  }

  setShapedWalls(walls: ShapedWalls | null): void {
    this.shapedWalls = walls;
  }

  /** The walls of a hole round a body on any world, or null on open ground. */
  wallsRound(id: string): WallsRound | null {
    return this.pitHeld.has(id) ? 'narrow' : this.walledIn.get(id) ?? null;
  }

  /** The hole dug on the Earth that a body is down, or null. */
  pitOf(id: string): string | null {
    return this.pitHeld.get(id) ?? null;
  }

  /** Put a body back on the ground beside the hole it is down, on the `prefer` side (world direction). */
  climbOut(id: string, prefer: [number, number, number]): boolean {
    const b = this.bodies.get(id);
    if (b?.footing && this.walledIn.has(id)) return this.climbOffEarth(b, prefer);
    const key = this.pitHeld.get(id);
    if (!b || !key || !this.pits) return false;
    const pose = getEarthPose();
    const spot = climbOutSpot(this.pits, key, quatRotate(pose.invSpinQuat, prefer));
    if (!spot) return false;
    const r = BODY_SHELL_RADIUS + groundElevationAt(spot) + FOOT_CUSHION;
    const local: [number, number, number] = [spot[0] * r, spot[1] * r, spot[2] * r];
    const w = quatRotate(pose.spinQuat, local);
    b.pos = [pose.center[0] + w[0], pose.center[1] + w[1], pose.center[2] + w[2]];
    b.vel = [0, 0, 0];
    b.prevPos = [...b.pos];
    b.local = [...local];
    b.prevLocal = [...local];
    this.pitHeld.delete(id);
    this.walledIn.delete(id);
    this.airborne.delete(id);
    this.stableSurfaceLocal.set(id, local);
    return true;
  }

  /** The same on another world, in its own frame. */
  private climbOffEarth(b: Body, prefer: [number, number, number]): boolean {
    const f = footingById(b.footing!.id);
    if (!f || !isLandWorld(f.id)) return false;
    const pose = this.placedAt(b.id);
    const frame = f.frame(pose);
    const c = toFrame(frame, worldToEarthLocal(b.pos, pose));
    const spot = this.shapedWalls?.outOf(f.id, f.up(c), dirToFrame(frame, quatRotate(pose.invSpinQuat, prefer)));
    if (!spot) return false;
    const r = Math.hypot(...c);
    const over: [number, number, number] = [spot[0] * r, spot[1] * r, spot[2] * r];
    const out = r - f.clearance(over);
    const now: [number, number, number] = [spot[0] * out, spot[1] * out, spot[2] * out];
    const w = earthLocalPointToWorld(fromFrame(frame, now), pose);
    b.pos = [...w];
    b.prevPos = [...w];
    b.vel = [0, 0, 0];
    b.footing = { id: f.id, prev: now, now };
    if (f.world) this.carried.set(b.id, { pose, at: [...w] });
    this.walledIn.delete(b.id);
    this.airborne.delete(b.id);
    return true;
  }

  /** True while a body is in the air from a jump. */
  isAirborne(id: string): boolean {
    return this.airborne.has(id);
  }

  getIntent(id: string): Intent | undefined {
    return this.intent.get(id);
  }

  getBody(id: string): Body | undefined {
    return this.bodies.get(id);
  }

  getBodies(): Body[] {
    return Array.from(this.bodies.values());
  }

  getQScore(): number {
    return this.lastQ;
  }

  /** Last Sun↔Earth causal-light probe (diagnostic, never a force). */
  getLastCausalProbe(): CausalProbe | null {
    return this.lastCausalProbe;
  }

  /**
   * 𝒞_light state classification for the most recent probe.
   * `live` | `creep` | `saturated` | `dead`. Consumers use this to gate
   * downstream behaviour (e.g. reply pipeline shrinks budget when the
   * surface basin is saturated — no information flow at the boundary).
   */
  getCausalState(): CausalState {
    return this.lastCausalState;
  }

  /** Read-only cadence trace for diagnostics and regression tests. */
  getCausalDiagnostics(): {
    probeFieldTick: number;
    probeRuns: number;
    relaxations: number;
  } {
    return {
      probeFieldTick: this.lastCausalProbeFieldTick,
      probeRuns: this.causalProbeRuns,
      relaxations: this.causalRelaxations,
    };
  }

  getTicks(): number {
    return this.field.ticks;
  }

  /** Read-only access to the underlying field (used by FieldFloor sampling). */
  getField(): Field3D {
    return this.field;
  }

  /** Inject text-driven content (chat) at a lattice position. */
  injectAt(world: [number, number, number], amplitude: number, axis: number = 0): void {
    const N = this.field.N;
    inject3D(
      this.field,
      axis,
      worldToLattice(world[0], N),
      worldToLattice(world[1], N),
      worldToLattice(world[2], N),
      amplitude,
      1.5,
    );
  }

  /**
   * Tool-swing probe — pushes a small Gaussian bump into the field at the
   * swing point (the tool depositing kinetic curvature into u), then reads
   * the resulting causal-collide gradient magnitude at the same lattice
   * cell. That magnitude IS the physics outcome of the swing: bigger
   * (heavier, sharper) tools displace more field → produce a stronger
   * |𝒞_collide| response.  Pure UQRC; no scripted damage formula.
   *
   * Returns the |∇Π| magnitude in lattice units (≈ 0 for empty air, rises
   * as the swing point overlaps pinned bodies, terrain, water, etc.).
   */
  swingAt(world: [number, number, number], amplitude: number): number {
    return this.sampleSwingAt(world, amplitude).intensity;
  }

  sampleSwingAt(world: [number, number, number], amplitude: number): {
    intensity: number;
    curvatureLoad: number;
  } {
    const N = this.field.N;
    const lx = worldToLattice(world[0], N);
    const ly = worldToLattice(world[1], N);
    const lz = worldToLattice(world[2], N);
    inject3D(this.field, 0, lx, ly, lz, amplitude, 1.0);
    const [ax, ay, az] = causalCollide(this.field, lx, ly, lz);
    return {
      intensity: Math.hypot(ax, ay, az),
      curvatureLoad: curvatureAt(this.field, lx, ly, lz),
    };
  }

  /** Pin a build piece (static defect). Returns the lattice key for later removal. */
  pinPiece(world: [number, number, number], target: number = 1.0): { axis: number; i: number; j: number; k: number } {
    const N = this.field.N;
    const i = Math.round(worldToLattice(world[0], N));
    const j = Math.round(worldToLattice(world[1], N));
    const k = Math.round(worldToLattice(world[2], N));
    pin3D(this.field, 0, i, j, k, target);
    pin3D(this.field, 1, i, j, k, target * 0.5);
    return { axis: 0, i, j, k };
  }

  /**
   * Volumetric support basin — stamps a small inward-bowl into the field
   * over a sphere of `radiusM` metres around `world`. Replaces the
   * single-cell `pinPiece` defect for builder content: the resulting
   * basin co-moves with the live world position because the engine
   * re-issues this call every tick at the Earth-derived pose. Returns a
   * handle holding every cell that was written so it can be cleared
   * before the next stamp.
   */
  pinSupportBasin(
    world: [number, number, number],
    radiusM: number,
    depth: number = 0.6,
  ): SupportBasinHandle {
    const N = this.field.N;
    const cellsPerUnit = N / WORLD_SIZE;
    // A lattice cell is ~531 m across. Writing a full-depth bowl for a
    // 1 m stool therefore carved a half-kilometre defect that snapped a
    // whole cell sideways whenever Earth's orbit crossed a cell border —
    // which is exactly the "ground jerks every few paces" the player
    // feels. Scale the defect by how much of a cell the object really
    // occupies, and write nothing at all when that is negligible.
    const coverage = Math.min(1, Math.max(0, radiusM) * cellsPerUnit);
    const effDepth = depth * coverage;
    const id = this.nextSupportBasinId++;
    if (effDepth < 1e-3) return { id, cells: [] };
    const stampCells = Math.max(1, Math.ceil(radiusM * cellsPerUnit));
    const ci = Math.round(worldToLattice(world[0], N));
    const cj = Math.round(worldToLattice(world[1], N));
    const ck = Math.round(worldToLattice(world[2], N));
    const written: number[] = [];
    const axes = new Map<number, [number, number, number]>();

    for (let dk = -stampCells; dk <= stampCells; dk++) {
      for (let dj = -stampCells; dj <= stampCells; dj++) {
        for (let di = -stampCells; di <= stampCells; di++) {
          const dCells = Math.sqrt(di * di + dj * dj + dk * dk);
          if (dCells > stampCells + 0.5) continue;
          const u = Math.min(1, dCells / Math.max(1e-6, stampCells));
          // Hermite bowl — deepest at the centre, flush at the rim.
          const fall = 1 - u * u * (3 - 2 * u);
          const cellDepth = -effDepth * fall;
          const flat = idx3(ci + di, cj + dj, ck + dk, N);
          if (!this.supportBase.has(flat)) {
            this.supportBase.set(flat, [
              this.field.pinTemplate[0][flat],
              this.field.pinTemplate[1][flat],
              this.field.pinTemplate[2][flat],
            ]);
          }
          const contribution: [number, number, number] = [0, 0, 0];
          for (let a = 0; a < FIELD3D_AXES; a++) {
            // Bias along the radial axis component for axis 0/1/2.
            const axisVec = a === 0 ? di : a === 1 ? dj : dk;
            const bias = cellDepth * (dCells > 0 ? axisVec / dCells : 0);
            contribution[a] = bias;
          }
          axes.set(flat, contribution);
          written.push(flat);
        }
      }
    }
    this.supportBasins.set(id, { cells: written, axes });
    for (const [flat, value] of axes) this.addSupportSum(flat, value, 1);
    this.composeSupportCells(written);
    return { id, cells: written };
  }

  /** Remove one support layer and recompose its cells from the mantle/base
   * plus every remaining overlapping support. */
  unpinSupportBasin(handle: SupportBasinHandle | null | undefined): void {
    if (!handle) return;
    const support = this.supportBasins.get(handle.id);
    if (support) {
      for (const [flat, value] of support.axes) this.addSupportSum(flat, value, -1);
    }
    this.supportBasins.delete(handle.id);
    this.composeSupportCells(handle.cells);
    handle.cells.length = 0;
  }

  /** A support stamp depends on its rounded lattice centre, not sub-cell motion. */
  moveSupportBasin(handle: SupportBasinHandle, previous: [number, number, number], next: [number, number, number], radiusM: number): SupportBasinHandle {
    if (previous.every((value, axis) =>
      Math.round(worldToLattice(value, this.field.N)) === Math.round(worldToLattice(next[axis], this.field.N)))) return handle;
    this.unpinSupportBasin(handle);
    return this.pinSupportBasin(next, radiusM, 0.6);
  }

  private addSupportSum(flat: number, value: [number, number, number], sign: 1 | -1): void {
    let entry = this.supportSum.get(flat);
    if (!entry) {
      if (sign < 0) return;
      entry = { v: [0, 0, 0], owners: 0 };
      this.supportSum.set(flat, entry);
    }
    entry.owners += sign;
    if (entry.owners <= 0) {
      // Last owner gone: drop the sum outright so float residue from
      // repeated add/subtract never lingers in an empty cell.
      this.supportSum.delete(flat);
      return;
    }
    for (let a = 0; a < FIELD3D_AXES; a++) entry.v[a] += sign * value[a];
  }

  private composeSupportCells(cells: Iterable<number>): void {
    const unique = new Set(cells);
    for (const flat of unique) {
      const base = this.supportBase.get(flat) ?? [0, 0, 0];
      const composed: [number, number, number] = [base[0], base[1], base[2]];
      const sum = this.supportSum.get(flat);
      const owners = sum?.owners ?? 0;
      if (sum) {
        for (let a = 0; a < FIELD3D_AXES; a++) composed[a] += sum.v[a];
      }
      for (let a = 0; a < FIELD3D_AXES; a++) {
        if (owners > 0 || composed[a] !== 0) {
          writePinTemplate(this.field, a, flat, composed[a]);
        } else {
          this.field.pinTemplate[a][flat] = 0;
          this.field.pinMask[a][flat] = 0;
        }
      }
      if (owners === 0) this.supportBase.delete(flat);
    }
  }

  /** Temporarily expose the underlying template before a structural writer
   * runs, then capture that writer's result as the new base and reapply all
   * support overlays. */
  private refreshStructuralPins(writeStructuralPins: () => void): void {
    const touched = Array.from(this.supportBase.keys());
    for (const flat of touched) {
      const base = this.supportBase.get(flat);
      if (!base) continue;
      // Template only: the mask stays set, so the recompose below finds
      // the cell already pinned and never re-seeds the live field (no
      // step3D runs between this reset and the recompose).
      for (let a = 0; a < FIELD3D_AXES; a++) {
        this.field.pinTemplate[a][flat] = base[a];
      }
    }
    writeStructuralPins();
    for (const flat of touched) {
      this.supportBase.set(flat, [
        this.field.pinTemplate[0][flat],
        this.field.pinTemplate[1][flat],
        this.field.pinTemplate[2][flat],
      ]);
    }
    this.composeSupportCells(touched);
  }

  /** Pin a portal — negative target creates a basin bodies fall into. */
  pinPortal(world: [number, number, number]): { i: number; j: number; k: number } {
    const N = this.field.N;
    const i = Math.round(worldToLattice(world[0], N));
    const j = Math.round(worldToLattice(world[1], N));
    const k = Math.round(worldToLattice(world[2], N));
    pin3D(this.field, 0, i, j, k, -1.5);
    pin3D(this.field, 1, i, j, k, -1.5);
    pin3D(this.field, 2, i, j, k, -1.5);
    return { i, j, k };
  }

  unpin(coord: { i: number; j: number; k: number }): void {
    for (let a = 0; a < FIELD3D_AXES; a++) unpin3D(this.field, a, coord.i, coord.j, coord.k);
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  snapshot(): Field3DSnapshot {
    return serializeField3D(this.field);
  }

  restore(snap: Field3DSnapshot): void {
    if (this.restored) return;
    this.restored = true;
    try {
      // Restore only the evolved field values. Every pin (mantle, galaxy,
      // elements, round curvature, portals, builder support) is rewritten
      // by its owner at boot from the live pose; a saved pin template
      // still holds the stamp from wherever Earth sat at save time, and
      // the mantle only clears its own current cells, so restoring it
      // left a ghost Earth basin that was re-saved and compounded on
      // every reload.
      const saved = deserializeField3D(snap);
      if (saved.N !== this.field.N) return;
      for (let a = 0; a < FIELD3D_AXES; a++) this.field.axes[a].set(saved.axes[a]);
    }
    catch (err) { console.warn('[UqrcPhysics] restore failed:', err); }
  }

  // ── private ────────────────────────────────────────────────────

  /**
   * Someone standing on the Moon, or aboard a ship with her own gravity, is
   * stepped inside that frame and the frame carries them (`footing.ts`). The
   * field is the Earth's and has no say there. Returns false on the Earth.
   */
  private stepOnFooting(b: Body, lastPose: EarthPose, pose: EarthPose): boolean {
    const prevPose = this.carriedPose(b) ?? lastPose;
    if (!b.pos.every(Number.isFinite) || !b.vel.every(Number.isFinite)) return false;
    const from = worldToEarthLocal(b.pos, prevPose);
    const f = footingAt(from, prevPose);
    if (!f) {
      if (b.footing) this.airborne.delete(b.id);
      this.walledIn.delete(b.id);
      b.footing = undefined;
      return false;
    }
    const start = f.frame(prevPose);
    const end = f.frame(pose);
    const at = toFrame(start, from);
    let next = at;
    if (!b.kinematic) {
      const intent = this.intent.get(b.id);
      let wish: [number, number, number] = [0, 0, 0];
      if (intent?.basis) {
        const { forward, right } = intent.basis;
        const cy = Math.cos(intent.yaw), sy = Math.sin(intent.yaw);
        const push = [0, 1, 2].map((i) =>
          (cy * forward[i] - sy * right[i]) * intent.fwd + (cy * right[i] + sy * forward[i]) * intent.right) as [number, number, number];
        // The same push and drag as on the Earth, so your feet answer alike.
        wish = dirToFrame(start, quatRotate(prevPose.invSpinQuat, push));
      }
      const step = walkOn(f, {
        at, vel: dirToFrame(start, quatRotate(prevPose.invSpinQuat, b.vel)), airborne: this.airborne.has(b.id),
      }, { wish, push: INTENT_COUPLING, drag: GAMMA_BASE, pace: f.pace ?? SURFACE_WALK_SPEED }, dt, DECK_BODY_RADIUS);
      if (b.kind === 'self') this.holdInShaped(b, f, at, step);
      next = step.at;
      b.vel = quatRotate(pose.spinQuat, dirFromFrame(end, step.vel));
      if (step.airborne) this.airborne.set(b.id, (this.airborne.get(b.id) ?? 0) + dt);
      else this.airborne.delete(b.id);
      if (b.kind === 'self' && step.hit !== undefined && step.hit > (this.landings.get(b.id)?.speed ?? 0)) {
        this.landings.set(b.id, { on: f.id, speed: step.hit });
      }
    }
    const w = earthLocalPointToWorld(fromFrame(end, next), pose);
    b.pos[0] = w[0]; b.pos[1] = w[1]; b.pos[2] = w[2];
    b.footing = { id: f.id, prev: b.footing?.id === f.id ? b.footing.now : at, now: next };
    return true;
  }

  /** The sides of a hole dug on another world keep whoever is in it there, until they climb out. */
  private holdInShaped(b: Body, f: Footing, from: [number, number, number], step: Walker): void {
    const r = Math.hypot(...step.at);
    const up = f.up(step.at);
    const rise = step.vel[0] * up[0] + step.vel[1] * up[1] + step.vel[2] * up[2];
    const held = isLandWorld(f.id) && this.shapedWalls?.hold(f.id, f.up(from), up, r - BODY_LIFT_M - worldRadius(f.id), rise > 0.01);
    if (!held) { this.walledIn.delete(b.id); return; }
    this.walledIn.set(b.id, held.round);
    if (held.n === up) return;
    const at: [number, number, number] = [held.n[0] * r, held.n[1] * r, held.n[2] * r];
    const back = [0, 1, 2].map((i) => at[i] - step.at[i]);
    const d = Math.hypot(back[0], back[1], back[2]);
    if (d > 1e-9) {
      // What is left of the push into the wall is gone.
      const into = Math.min(0, [0, 1, 2].reduce((sum, i) => sum + (step.vel[i] * back[i]) / d, 0));
      step.vel = [0, 1, 2].map((i) => step.vel[i] - (into * back[i]) / d) as [number, number, number];
    }
    step.at = at;
  }

  private resolveDeckWalls(pose: EarthPose): void {
    if (!hasDeckWalls()) return;
    for (const b of this.bodies.values()) {
      if (b.kind !== 'self' && b.kind !== 'avatar') continue;
      if (b.kinematic || b.footing) continue;
      if (b.meta?.attachedTo !== 'earth-surface') continue;
      if (!b.pos.every(Number.isFinite)) continue;
      const rx = b.pos[0] - pose.center[0];
      const ry = b.pos[1] - pose.center[1];
      const rz = b.pos[2] - pose.center[2];
      const r = Math.hypot(rx, ry, rz);
      if (!(r > 1e-6)) continue;
      const n = quatRotate(pose.invSpinQuat, [rx / r, ry / r, rz / r]);
      const fixed = confineToDecks(n, r - BODY_SHELL_RADIUS - FOOT_CUSHION, DECK_BODY_RADIUS);
      if (!fixed) continue;
      const w = quatRotate(pose.spinQuat, fixed);
      const dx = w[0] * r - rx;
      const dy = w[1] * r - ry;
      const dz = w[2] * r - rz;
      const d = Math.hypot(dx, dy, dz);
      if (d < 1e-9) continue;
      b.pos[0] += dx; b.pos[1] += dy; b.pos[2] += dz;
      const nx = dx / d, ny = dy / d, nz = dz / d;
      const vIn = b.vel[0] * nx + b.vel[1] * ny + b.vel[2] * nz;
      if (vIn < 0) {
        b.vel[0] -= vIn * nx; b.vel[1] -= vIn * ny; b.vel[2] -= vIn * nz;
      }
    }
  }

  private resolveVentWalls(pose: EarthPose): void {
    for (const b of this.bodies.values()) {
      if (b.kind !== 'self' && b.kind !== 'avatar') continue;
      if (b.meta?.attachedTo !== 'earth-surface') continue;
      if (!b.pos.every(Number.isFinite)) continue;
      const rx = b.pos[0] - pose.center[0];
      const ry = b.pos[1] - pose.center[1];
      const rz = b.pos[2] - pose.center[2];
      const r = Math.hypot(rx, ry, rz);
      if (!(r > 1e-6)) continue;
      const n = quatRotate(pose.invSpinQuat, [rx / r, ry / r, rz / r]);
      const fixed = containInVent(n, r - BODY_SHELL_RADIUS - FOOT_CUSHION);
      if (!fixed) continue;
      const w = quatRotate(pose.spinQuat, fixed);
      const dx = w[0] * r - rx;
      const dy = w[1] * r - ry;
      const dz = w[2] * r - rz;
      const d = Math.hypot(dx, dy, dz);
      if (d < 1e-9) continue;
      b.pos[0] += dx; b.pos[1] += dy; b.pos[2] += dz;
      const nx = dx / d, ny = dy / d, nz = dz / d;
      const vIn = b.vel[0] * nx + b.vel[1] * ny + b.vel[2] * nz;
      if (vIn < 0) {
        b.vel[0] -= vIn * nx; b.vel[1] -= vIn * ny; b.vel[2] -= vIn * nz;
      }
    }
  }

  private resolvePitWalls(pose: EarthPose): void {
    if (!this.pits) return;
    for (const [id, key] of this.pitHeld) {
      const b = this.bodies.get(id);
      if (!b || !b.pos.every(Number.isFinite)) continue;
      const rx = b.pos[0] - pose.center[0];
      const ry = b.pos[1] - pose.center[1];
      const rz = b.pos[2] - pose.center[2];
      const r = Math.hypot(rx, ry, rz);
      if (!(r > 1e-6)) continue;
      const fixed = holdInPit(this.pits, quatRotate(pose.invSpinQuat, [rx / r, ry / r, rz / r]), key);
      if (!fixed) continue;
      const w = quatRotate(pose.spinQuat, fixed);
      const dx = w[0] * r - rx;
      const dy = w[1] * r - ry;
      const dz = w[2] * r - rz;
      const d = Math.hypot(dx, dy, dz);
      if (d < 1e-9) continue;
      b.pos[0] += dx; b.pos[1] += dy; b.pos[2] += dz;
      const nx = dx / d, ny = dy / d, nz = dz / d;
      const vIn = b.vel[0] * nx + b.vel[1] * ny + b.vel[2] * nz;
      if (vIn < 0) {
        b.vel[0] -= vIn * nx; b.vel[1] -= vIn * ny; b.vel[2] -= vIn * nz;
      }
    }
  }

  /**
   * The same for someone on another world, against the pieces built there. It
   * is worked out in that world's own frame: worlds travel tens of metres a
   * second, and a piece's place in the scene is a tick old here.
   */
  private pushOffPieces(b: Body, solids: readonly Body[], pose: EarthPose): void {
    const held = footingById(b.footing!.id);
    if (!held) return;
    let c = b.footing!.now;
    for (const s of solids) {
      if (s.footing?.id !== held.id) continue;
      const minD = solidRadiusFor(s) + 0.45;
      const up = held.up(c);
      const d = [c[0] - s.footing.now[0], c[1] - s.footing.now[1], c[2] - s.footing.now[2]];
      const along = d[0] * up[0] + d[1] * up[1] + d[2] * up[2];
      const top = typeof s.meta?.solidTop === 'number' ? s.meta.solidTop : 8;
      if (along > top || along < -4) continue;
      let flat = d.map((v, i) => v - up[i] * along);
      const far = Math.hypot(flat[0], flat[1], flat[2]);
      if (far >= minD) continue;
      // Dead centre: any way along the ground will do.
      if (far < 1e-4) flat = Math.abs(up[0]) < 0.9 ? [0, up[2], -up[1]] : [-up[2], 0, up[0]];
      const l = Math.hypot(flat[0], flat[1], flat[2]);
      const push = minD - (far < 1e-4 ? 0 : far);
      c = [c[0] + (flat[0] / l) * push, c[1] + (flat[1] / l) * push, c[2] + (flat[2] / l) * push];
    }
    if (c === b.footing!.now) return;
    b.footing = { ...b.footing!, now: c };
    const w = earthLocalPointToWorld(fromFrame(held.frame(pose), c), pose);
    b.pos[0] = w[0]; b.pos[1] = w[1]; b.pos[2] = w[2];
  }

  private resolveSolidObstacles(pose: EarthPose): void {
    const solids: Body[] = [];
    for (const p of this.bodies.values()) {
      if (p.kind !== 'piece') continue;
      if (solidRadiusFor(p) > 0) solids.push(p);
    }
    if (solids.length === 0) return;
    for (const b of this.bodies.values()) {
      if (b.kind !== 'self' && b.kind !== 'avatar') continue;
      if (b.kinematic) continue;
      if (!b.pos.every(Number.isFinite)) continue;
      if (b.footing) { this.pushOffPieces(b, solids, pose); continue; }
      const ux0 = b.pos[0] - pose.center[0];
      const uy0 = b.pos[1] - pose.center[1];
      const uz0 = b.pos[2] - pose.center[2];
      const ur = Math.hypot(ux0, uy0, uz0) || 1;
      const ux = ux0 / ur, uy = uy0 / ur, uz = uz0 / ur;
      for (const s of solids) {
        if (s.footing) continue; // stands on another world
        const minD = solidRadiusFor(s) + 0.45; // + avatar radius
        let dx = b.pos[0] - s.pos[0];
        let dy = b.pos[1] - s.pos[1];
        let dz = b.pos[2] - s.pos[2];
        if (Math.abs(dx) > minD + 6 || Math.abs(dy) > minD + 6 || Math.abs(dz) > minD + 6) continue;
        // Project onto the local tangent plane (ignore height).
        const along = dx * ux + dy * uy + dz * uz;
        // `solidTop`: how far above the piece's centre it still blocks, for
        // walls and counters with a floor above them.
        const top = typeof s.meta?.solidTop === 'number' ? s.meta.solidTop : 8;
        if (along > top || along < -4) continue; // standing on a roof / far below
        dx -= along * ux; dy -= along * uy; dz -= along * uz;
        const d = Math.hypot(dx, dy, dz);
        if (d >= minD) continue;
        let nx: number, ny: number, nz: number;
        if (d < 1e-4) {
          // Dead centre: push along any tangent.
          const tx = Math.abs(ux) < 0.9 ? 1 : 0;
          const ty = tx ? 0 : 1;
          nx = ty * uz; ny = -tx * uz; nz = tx * uy - ty * ux;
          const nm = Math.hypot(nx, ny, nz) || 1;
          nx /= nm; ny /= nm; nz /= nm;
        } else {
          nx = dx / d; ny = dy / d; nz = dz / d;
        }
        const push = minD - (d < 1e-4 ? 0 : d);
        b.pos[0] += nx * push; b.pos[1] += ny * push; b.pos[2] += nz * push;
        const vIn = b.vel[0] * nx + b.vel[1] * ny + b.vel[2] * nz;
        if (vIn < 0) {
          b.vel[0] -= vIn * nx; b.vel[1] -= vIn * ny; b.vel[2] -= vIn * nz;
        }
      }
    }
  }

  private tick(): void {
    try {
      const pose: EarthPose = getEarthPose();
      const prevPose: EarthPose = this.lastPose ?? pose;
      // The mantle re-stamps every few field ticks; between stamps the
      // support overlay is unchanged, so skip the recompose entirely.
      if (lavaMantleReassertDue(this.field)) {
        this.refreshStructuralPins(() => updateLavaMantlePin(this.field, pose, getEarthPoseTime()));
      }

      // 1. Field evolves
      // 1. Field evolves on its own (documented) clock, 𝒪_UQRC at FIELD_HZ.
      this.fieldAccum += dt;
      const fieldPeriod = 1 / FIELD_HZ;
      let fieldSteps = 0;
      while (this.fieldAccum >= fieldPeriod && fieldSteps < 2) {
        this.fieldAccum -= fieldPeriod;
        fieldSteps++;
        step3D(this.field);
      }
      if (this.fieldAccum > fieldPeriod * 4) this.fieldAccum = fieldPeriod;


      const N = this.field.N;
      // Live Earth pose — read once per tick. Bodies inside the atmosphere
      // shell will integrate in Earth-local (co-rotating) coords so the
      // surface pin survives Earth's rotation.
      const omegaY = (2 * Math.PI) / EARTH_SPIN_PERIOD; // matches EARTH_SPIN_PERIOD; informational only
      void omegaY;

      // 1b. Snapshot pre-step positions so renderers can interpolate
      //     between fixed steps (visual only — never read by the sim).
      //     The Earth-local copy is what renderers actually lerp: it is
      //     immune to the orbital translation that happens between this
      //     tick and the frame that draws it.
      for (const b of this.bodies.values()) {
        if (b.prevPos) {
          b.prevPos[0] = b.pos[0]; b.prevPos[1] = b.pos[1]; b.prevPos[2] = b.pos[2];
        } else {
          b.prevPos = [b.pos[0], b.pos[1], b.pos[2]];
        }
        if (b.local) {
          b.prevLocal = b.prevLocal ?? [0, 0, 0];
          b.prevLocal[0] = b.local[0]; b.prevLocal[1] = b.local[1]; b.prevLocal[2] = b.local[2];
        }
      }


      // 2. Bodies inject (mass-weighted bumps)
      for (const b of this.bodies.values()) {

        if (b.kind === 'portal' || b.kind === 'piece') continue; // handled by pins
        const isSurfaceHumanoid =
          (b.kind === 'self' || b.kind === 'avatar') &&
          b.meta?.attachedTo === 'earth-surface';
        // Surface walkers are passengers on the Earth organ, not tectonic
        // masses. Letting them inject into the same coarse 24³ field they
        // immediately sample for drift/collision creates a self-excited
        // micro-basin under their feet, which reads as floor tremor.
        if (isSurfaceHumanoid) continue;
        const lx = worldToLattice(b.pos[0], N);
        const ly = worldToLattice(b.pos[1], N);
        const lz = worldToLattice(b.pos[2], N);
        const amp = 0.04 * b.mass * (0.3 + b.trust);
        inject3D(this.field, 0, lx, ly, lz, amp, 1.0);
      }

      // 3. Integrate body motion from field forces + intent
      for (const b of this.bodies.values()) {
        if (b.kind === 'portal' || b.kind === 'piece') continue;
        const isSurfaceHumanoid =
          (b.kind === 'self' || b.kind === 'avatar') &&
          b.meta?.attachedTo === 'earth-surface';
        if (isSurfaceHumanoid && this.stepOnFooting(b, prevPose, pose)) {
          // Off the Earth it is carried.
          const carried = this.wheels.get(b.id);
          if (carried) Object.assign(carried, newWheel());
          continue;
        }
        if (b.kinematic) {
          // Remote avatars are authoritative on their own device. Hold the
          // last received transform on the same patch of ground while
          // Earth turns; skip the whole field/collision solve.
          b.vel[0] = 0; b.vel[1] = 0; b.vel[2] = 0;
          if (isSurfaceHumanoid && b.pos.every(Number.isFinite)) {
            const rel = quatRotate(prevPose.invSpinQuat, [
              b.pos[0] - prevPose.center[0],
              b.pos[1] - prevPose.center[1],
              b.pos[2] - prevPose.center[2],
            ]);
            const w = quatRotate(pose.spinQuat, rel);
            b.pos[0] = pose.center[0] + w[0];
            b.pos[1] = pose.center[1] + w[1];
            b.pos[2] = pose.center[2] + w[2];
          }
          continue;
        }
        if (isSurfaceHumanoid) {
          const finite = b.pos.every(Number.isFinite) && b.vel.every(Number.isFinite);
          if (!finite) {
            const stable = this.stableSurfaceLocal.get(b.id);
            if (!stable) continue;
            const recovered = quatRotate(pose.spinQuat, stable);
            b.pos = [
              pose.center[0] + recovered[0],
              pose.center[1] + recovered[1],
              pose.center[2] + recovered[2],
            ];
            b.vel = [0, 0, 0];
          }
        }
        const lx = worldToLattice(b.pos[0], N);
        const ly = worldToLattice(b.pos[1], N);
        const lz = worldToLattice(b.pos[2], N);

        // Intent (read once — used both to gate gradient drift on interior
        // bodies and to add the player's tangential push below).
        const intent = this.intent.get(b.id);
        const intentMag = intent
          ? Math.abs(intent.fwd) + Math.abs(intent.right)
          : 0;
        const roll = isSurfaceHumanoid ? this.rollFor(b, pose, intent) : null;
        // Phase 4 fix: never suppress field drift. The lava-mantle pin
        // now places the global basin minimum exactly at r=EARTH_RADIUS,
        // so the gradient at a resting surface body is zero by
        // construction — no need to mute it. Suppressing drift was the
        // cheat that hid the missing collision: with no force from the
        // field, idle bodies free-fell into the core. The atmosphere
        // wall above the surface plus the basin descent below it act as
        // a true UQRC collider for self/avatar humanoids.
        const suppressDrift = false;

        // ─────────────────────────────────────────────────────────────
        // PURE UQRC body update — bodies sample the field, never decide.
        //
        //   acc = (Σ_μ 𝒟_μ u + ν·Δu + λ(ε₀)·∇∇S + intent) / mass
        //   v  += acc · Δt
        //   x  += v · Δt
        //
        // No gravity constant, no surface spring, no Earth conditional.
        // The Earth pin in pinTemplate creates a deep basin in u; the
        // gradient term below pulls bodies down it. That gradient *is*
        // gravity. The basin is deep enough that the surface is the
        // attractor — no clamp required.
        //
        // Mass enters as F=ma (acc = F/mass). Heavier bodies respond more
        // slowly to the same field gradient, are capped at a lower top
        // speed (∝ 1/√m) and bleed kinetic energy faster (γ ∝ √m) so they
        // settle on the basin instead of bouncing.
        // ─────────────────────────────────────────────────────────────

        // Σ_μ 𝒟_μ u — gradient drift, averaged over field axes
        let dxAcc = 0, dyAcc = 0, dzAcc = 0;
        if (!suppressDrift) {
          for (let a = 0; a < FIELD3D_AXES; a++) {
            const g = gradient3D(this.field, a, lx, ly, lz);
            dxAcc -= g[0]; dyAcc -= g[1]; dzAcc -= g[2];
          }
        }
        const driftScale = DRIFT_COUPLING / FIELD3D_AXES;
        let fx = dxAcc * driftScale;
        let fy = dyAcc * driftScale;
        let fz = dzAcc * driftScale;
        const mass = Math.max(0.01, b.mass);

        // 𝒞_collide(u, b) := −∇Π(u(x_b))
        // Applied to every body. With the field now evolving the full
        // 𝒪_UQRC = ν Δu − ℛ u + L_S^pin u + 𝒜_advect + 𝒫_pressure + 𝒢_mass,
        // ‖u‖² has a real basin around the Earth and finite gradients in
        // wind/orbit regions everywhere else. Bodies sample −∇Π and slide
        // toward the nearest local minimum. No body-class branching —
        // the gate that limited this to surface humanoids was a workaround
        // for the previous static field and is no longer needed.
        {
          const c = causalCollide(this.field, lx, ly, lz);
          // causalCollide returns ∂Π/∂cell (lattice units, per its docstring).
          // Convert to world units by multiplying by cellsPerUnit = N/WORLD_SIZE
          // so a 1-cell gradient becomes the world-meter acceleration the
          // postulate intends. Without this scaling the restoring force is
          // ~WORLD_SIZE/N times too weak and bodies clip through the basin
          // minimum at r = EARTH_RADIUS instead of resting on it.
          const cellsPerUnit = N / WORLD_SIZE;
          fx += c[0] * cellsPerUnit * mass;
          fy += c[1] * cellsPerUnit * mass;
          fz += c[2] * cellsPerUnit * mass;
        }

        // ν · Δu — informational viscosity (smooths body trajectory).
        // Approximated locally by ∇‖F_{μν}‖ which falls to 0 in flat regions.
        // Also suppressed for resting interior humanoids: on the inner
        // shell ‖F_{μν}‖ has a non-zero gradient at the street pins, and
        // sampling it would slowly slide the body off its spawn point —
        // the exact "drift without moving" the user reported.
        const cg = curvatureGradient(this.field, lx, ly, lz);
        if (!suppressDrift) {
          fx -= NU_BODY * cg[0];
          fy -= NU_BODY * cg[1];
          fz -= NU_BODY * cg[2];

          // λ(ε₀) · ∇_μ ∇_ν S(u) — informational inertia, scaled by mass.
          // λ is ~1e-100 so this term is mathematically present but quiescent;
          // it surfaces only in the Q_Score, never as a runaway force.
          const massInertia = FIELD3D_LAMBDA * b.mass;
          fx += massInertia * cg[0];
          fy += massInertia * cg[1];
          fz += massInertia * cg[2];
        }

        // Player intent. If a surface basis is supplied (interior shell),
        // push along that local tangent plane using yaw to rotate fwd/right
        // within it. Otherwise fall back to world-XZ legacy behaviour.
        if (roll) {
          // The same legs, but the push goes where the wheel points.
          for (const [i, a] of roll.ahead.entries()) {
            const f = INTENT_COUPLING * roll.pedal * a;
            if (i === 0) fx += f; else if (i === 1) fy += f; else fz += f;
          }
        } else if (intent) {
          if (intent.basis) {
            const { forward: fwdAxis, right: rightAxis } = intent.basis;
            const cy = Math.cos(intent.yaw), sy = Math.sin(intent.yaw);
            // The camera quaternion uses Euler 'YXZ' on basis
            // (right, up, -forward), so the world-space camera forward at
            // yaw `y` is  cos(y)·fwd − sin(y)·right  and the camera right
            // is  cos(y)·right + sin(y)·fwd. Pressing W must push along
            // camera-forward, pressing D along camera-right. The previous
            // sign on `sy` produced the opposite strafe → inverted feel.
            const pushFwdAxis: [number, number, number] = [
              cy * fwdAxis[0] - sy * rightAxis[0],
              cy * fwdAxis[1] - sy * rightAxis[1],
              cy * fwdAxis[2] - sy * rightAxis[2],
            ];
            const pushRightAxis: [number, number, number] = [
              cy * rightAxis[0] + sy * fwdAxis[0],
              cy * rightAxis[1] + sy * fwdAxis[1],
              cy * rightAxis[2] + sy * fwdAxis[2],
            ];
            fx += INTENT_COUPLING * (pushFwdAxis[0] * intent.fwd + pushRightAxis[0] * intent.right);
            fy += INTENT_COUPLING * (pushFwdAxis[1] * intent.fwd + pushRightAxis[1] * intent.right);
            fz += INTENT_COUPLING * (pushFwdAxis[2] * intent.fwd + pushRightAxis[2] * intent.right);
          } else {
            const cosY = Math.cos(intent.yaw);
            const sinY = Math.sin(intent.yaw);
            const ifx = -sinY * intent.fwd + cosY * intent.right;
            const ifz = -cosY * intent.fwd - sinY * intent.right;
            fx += INTENT_COUPLING * ifx;
            fz += INTENT_COUPLING * ifz;
          }
        }

        // ── Mass-scaled response: a = F/m, γ = γ₀·√m, v_max = v₀/√m ──
        const sqrtM = Math.sqrt(mass);
        // Surface humanoids get extra damping ONLY when the user is idle,
        // so residual tangential drift bleeds off without fighting active
        // joystick / WASD pushes. With intent present, use base damping so
        // the INTENT_COUPLING force actually accelerates the body.
        const gamma = roll ? ROLL_DRAG * sqrtM : GAMMA_BASE * sqrtM * (isSurfaceHumanoid && intentMag < 0.05 ? 2.2 : 1);

        // ── Co-rotating frame inside Earth's atmosphere shell ──────────
        // The Earth pin is rewritten each tick at pose.center, but the
        // body inherits no spin. To keep a foot pinned to the rotating
        // surface we transform pos+vel into Earth-local coords, integrate
        // there, then transform back. Outside the shell, bodies integrate
        // in world space exactly as before.
        const dxC = b.pos[0] - pose.center[0];
        const dyC = b.pos[1] - pose.center[1];
        const dzC = b.pos[2] - pose.center[2];
        const rEarth = Math.hypot(dxC, dyC, dzC);
        const insideShell = b.kind !== 'infinity' &&
          (isSurfaceHumanoid || rEarth <= getAtmosphereShell());
        const baseMaxSpeed = MAX_SPEED_BASE / sqrtM;
        const maxSpeed = isSurfaceHumanoid && insideShell
          ? Math.max(baseMaxSpeed, SURFACE_RECOVERY_SPEED_BASE / sqrtM)
          : baseMaxSpeed;

        // Analytic sub-cell surface restoring force from the mantle profile.
        // The 24^3 lattice is ~531 m / cell, so sampled gradients alone cannot
        // resolve metre-scale penetration around BODY_SHELL_RADIUS. The mantle
        // writer already defines the intended radial collider analytically;
        // apply that same acceleration here so bodies below the basin are
        // pushed back out and bodies above it are pushed back down.
        // Airborne (jumping, or feet clear of the ground): real gravity.
        let freeFall = false;
        if (insideShell && rEarth > 1e-6) {
          // Local terrain elevation (volcano organ) lifts the effective
          // basin so the player walks UP the slope instead of clipping
          // through it. Sampler is Earth-local so the volcano stays
          // glued to the planet under spin.
          // The floor is the rendered terrain itself (groundElevationAt
          // intersects the same displaced triangles the GPU draws), so the
          // physics manifold and the render manifold commute. Out at sea
          // the support is the sea floor, or the water itself once it is
          // deep enough to swim (supportElevationAt).
          const elevation = isSurfaceHumanoid
            ? this.supportFor(
              b,
              worldPosToLocalNormal(b.pos, pose),
              rEarth - BODY_SHELL_RADIUS - FOOT_CUSHION,
            )
            : 0;
          freeFall = isSurfaceHumanoid && (
            this.airborne.has(b.id) ||
            rEarth - BODY_SHELL_RADIUS - FOOT_CUSHION - elevation > AIR_GAP_M
          );
          if (!freeFall) {
            const radialAcc = sampleMantleRadialAcceleration(rEarth - elevation);
            const invR = 1 / rEarth;
            fx += radialAcc * dxC * invR * mass;
            fy += radialAcc * dyC * invR * mass;
            fz += radialAcc * dzC * invR * mass;
          }
        }

        // A surface avatar with no player input is a stationary observer.
        // The evolving UQRC field can contain tiny tangential gradients near
        // furniture and other bodies; integrating those gradients made idle
        // players pace back and forth and eventually leave pub interactions.
        // Keep the radial component so terrain support still works, but do
        // not let the field invent horizontal movement for a player.
        if (isSurfaceHumanoid && insideShell && intentMag < 0.05 && !roll && rEarth > 1e-6) {
          const ux = dxC / rEarth;
          const uy = dyC / rEarth;
          const uz = dzC / rEarth;
          const radialForce = fx * ux + fy * uy + fz * uz;
          fx = radialForce * ux;
          fy = radialForce * uy;
          fz = radialForce * uz;

          const radialVelocity = b.vel[0] * ux + b.vel[1] * uy + b.vel[2] * uz;
          b.vel[0] = radialVelocity * ux;
          b.vel[1] = radialVelocity * uy;
          b.vel[2] = radialVelocity * uz;
        }

        // Free fall: the radial motion is gravity and air drag alone,
        // a = −g − k·v|v| with k = g / v_t², as for a real falling body.
        // The field's radial pushes are dropped and the integrator's
        // linear damping is cancelled radially; walking (tangential)
        // forces are untouched.
        if (freeFall) {
          const ux = dxC / rEarth, uy = dyC / rEarth, uz = dzC / rEarth;
          const fRad = fx * ux + fy * uy + fz * uz;
          const vRad = b.vel[0] * ux + b.vel[1] * uy + b.vel[2] * uz;
          const drag = (GRAVITY / (TERMINAL_VELOCITY * TERMINAL_VELOCITY)) * vRad * Math.abs(vRad);
          const aRad = -GRAVITY - drag + gamma * vRad;
          fx += (aRad * mass - fRad) * ux;
          fy += (aRad * mass - fRad) * uy;
          fz += (aRad * mass - fRad) * uz;
        }

        // A wheel holds its line: across it the ground answers every push, so
        // only the part along it is left, with gravity's pull down the slope.
        // With the pedals still the field moves a rider no more than a walker.
        if (roll?.grounded && rEarth > 1e-6) {
          const u: [number, number, number] = [dxC / rEarth, dyC / rEarth, dzC / rEarth];
          const a = roll.ahead;
          const vRad = b.vel[0] * u[0] + b.vel[1] * u[1] + b.vel[2] * u[2];
          let speed = b.vel[0] * a[0] + b.vel[1] * a[1] + b.vel[2] * a[2];
          const fRad = fx * u[0] + fy * u[1] + fz * u[2];
          const pedalling = Math.abs(roll.pedal) > 0.05;
          let push = (pedalling ? fx * a[0] + fy * a[1] + fz * a[2] : 0) + roll.slope * mass;
          // Standing still on one wheel is a skill the rider has.
          if (!pedalling && Math.abs(speed) < HOLD_SPEED) { speed = 0; push = 0; }
          fx = fRad * u[0] + push * a[0]; fy = fRad * u[1] + push * a[1]; fz = fRad * u[2] + push * a[2];
          for (let i = 0; i < 3; i++) b.vel[i] = vRad * u[i] + speed * a[i];
          const ease = 1 - Math.exp(-6 * dt);
          roll.wheel.speed = speed;
          roll.wheel.pitch += (balanceLean(push / mass - gamma * speed) - roll.wheel.pitch) * ease;
          roll.wheel.roll += (balanceLean(speed * roll.turn) - roll.wheel.roll) * ease;
        }

        const ax = fx / mass;
        const ay = fy / mass;
        const az = fz / mass;

        if (insideShell) {
          const next = integrateCoRotatingBody({
            pos: b.pos,
            vel: b.vel,
            acc: [ax, ay, az],
            gamma,
            maxSpeed: freeFall ? Math.max(maxSpeed, FALL_MAX_SPEED) : maxSpeed,
            prevPose,
            nextPose: pose,
          });
          b.pos[0] = next.pos[0];
          b.pos[1] = next.pos[1];
          b.pos[2] = next.pos[2];
          b.vel[0] = next.vel[0];
          b.vel[1] = next.vel[1];
          b.vel[2] = next.vel[2];
        } else {
          // World-space integration (deep space / Infinity / portals).
          b.vel[0] += dt * (ax - gamma * b.vel[0]);
          b.vel[1] += dt * (ay - gamma * b.vel[1]);
          b.vel[2] += dt * (az - gamma * b.vel[2]);
          const sp = Math.hypot(b.vel[0], b.vel[1], b.vel[2]);
          if (sp > maxSpeed) {
            const k = maxSpeed / sp;
            b.vel[0] *= k; b.vel[1] *= k; b.vel[2] *= k;
          }
          b.pos[0] += dt * b.vel[0];
          b.pos[1] += dt * b.vel[1];
          b.pos[2] += dt * b.vel[2];
        }

        // ── Walk-speed cap (𝒞_light-derived, tangential only) ─────────
        // For avatars on the Earth surface, decompose v into radial (along
        // the local up vector from Earth's centre) and tangential
        // components. Clamp tangential to SURFACE_WALK_SPEED (≈ 2.235 m/s
        // = 5 mph). Radial is left untouched so the mantle's restoring
        // force can still recover bodies that sank below the basin without
        // being throttled by the walk cap.
        if (isSurfaceHumanoid && insideShell) {
          const rdx = b.pos[0] - pose.center[0];
          const rdy = b.pos[1] - pose.center[1];
          const rdz = b.pos[2] - pose.center[2];
          const rMag = Math.hypot(rdx, rdy, rdz);
          if (rMag > 1e-6) {
            const ux = rdx / rMag, uy = rdy / rMag, uz = rdz / rMag;
            const vRad = b.vel[0] * ux + b.vel[1] * uy + b.vel[2] * uz;
            let tx = b.vel[0] - vRad * ux;
            let ty = b.vel[1] - vRad * uy;
            let tz = b.vel[2] - vRad * uz;
            const tMag = Math.hypot(tx, ty, tz);
            // Wading scales the tangential speed cap. Open water → 45%
            // of land walk speed; partial coast → linearly interpolated.
            const localNwalk = worldPosToLocalNormal(b.pos, pose);
            // Sprint (lightning bolt) widens the tangential cap up to
            // 2× base — combined with the 3× base bump this caps the
            // bolt at 6× the original 20 mph baseline (≈ 120 mph ≈
            // 53.6 m/s). Per-tick step ≈ 0.89 m vs lattice cell ≈ 531
            // m, still ~0.17% of 𝒞_light closure. No bolt → multiplier
            // collapses to 1× and the original land/water scale rules.
            const sprintScale = Math.min(2, Math.max(1, intentMag));
            const feetNow = rMag - BODY_SHELL_RADIUS - FOOT_CUSHION;
            const walkCap = SURFACE_WALK_SPEED * sprintScale *
              groundWalkScaleAt(localNwalk, feetNow);
            if (tMag > walkCap) {
              // Keep the capped tangent: the floor clamp and settle band
              // below rebuild the velocity from (tx, ty, tz), and using
              // the pre-cap values there silently undid the cap.
              const k = walkCap / tMag;
              tx *= k; ty *= k; tz *= k;
              b.vel[0] = vRad * ux + tx;
              b.vel[1] = vRad * uy + ty;
              b.vel[2] = vRad * uz + tz;
            }
            // Radial settle. Within the settle band the residual radial
            // velocity is the sampled-gradient noise that showed up as the
            // visible "altitude shake". It was previously damped ONLY when
            // idle, so the wobble was worst exactly while walking. Now the
            // settle always runs inside the band; intent scales the damping
            // DOWN (never off) so jumping / falling still respond, but the
            // walking body no longer carries free vertical velocity.
            {
                // Local terrain elevation raises the dead-band so standing
                // on a volcano slope settles to the slope, not to the
                // spherical baseline shell (which would phase the body
                // through the visible cone).
                const elevation = this.supportFor(b, localNwalk, feetNow);
                const targetShell = BODY_SHELL_RADIUS + elevation + FOOT_CUSHION;
                const dr = rMag - targetShell;
                // Mid-jump: let the radial velocity run; the mantle pull
                // brings the body down. Landing (or a timeout) ends it.
                let inAir = false;
                const air = this.airborne.get(b.id);
                if (air !== undefined) {
                  const t = air + dt;
                  if ((dr <= 0.02 && vRad <= 0) || t > JUMP_MAX_AIR_S) this.airborne.delete(b.id);
                  else { this.airborne.set(b.id, t); inAir = true; }
                }
              if (dr < 0 && Number.isFinite(targetShell)) {
                // Hard terrain floor: the visible ground (volcano cone +
                // land lift) is solid. Step the body up onto it and drop
                // any downward radial velocity so it can never sink
                // through the slope or phase the camera inside the crust.
                b.pos[0] = pose.center[0] + ux * targetShell;
                b.pos[1] = pose.center[1] + uy * targetShell;
                b.pos[2] = pose.center[2] + uz * targetShell;
                const newVRad = Math.max(0, vRad);
                b.vel[0] = newVRad * ux + tx;
                b.vel[1] = newVRad * uy + ty;
                b.vel[2] = newVRad * uz + tz;
                // Lift the render-interpolation start too, so the camera
                // never lerps from a sub-surface pre-clamp position.
                if (b.prevPos) {
                  const pdx = b.prevPos[0] - pose.center[0];
                  const pdy = b.prevPos[1] - pose.center[1];
                  const pdz = b.prevPos[2] - pose.center[2];
                  const pr = Math.hypot(pdx, pdy, pdz);
                  if (pr > 1e-6 && pr < targetShell) {
                    const s = targetShell / pr;
                    b.prevPos[0] = pose.center[0] + pdx * s;
                    b.prevPos[1] = pose.center[1] + pdy * s;
                    b.prevPos[2] = pose.center[2] + pdz * s;
                  }
                }
                if (b.prevLocal) {
                  const pl = Math.hypot(b.prevLocal[0], b.prevLocal[1], b.prevLocal[2]);
                  if (pl > 1e-6 && pl < targetShell) {
                    const s = targetShell / pl;
                    b.prevLocal[0] *= s; b.prevLocal[1] *= s; b.prevLocal[2] *= s;
                  }
                }
              } else if (roll?.grounded && dr < AIR_GAP_M && !inAir) {
                // A tyre stays on ground that falls away gently: left to float
                // down as feet do, it would have nothing to roll on.
                b.pos[0] = pose.center[0] + ux * targetShell;
                b.pos[1] = pose.center[1] + uy * targetShell;
                b.pos[2] = pose.center[2] + uz * targetShell;
                b.vel[0] = tx; b.vel[1] = ty; b.vel[2] = tz;
              } else if (dr < AIR_GAP_M && !inAir) {
                // Settle band: the last few cm above the ground. Higher up
                // the body is airborne and falls under real gravity.
                const moving = Math.min(1, intentMag);
                const damp = 0.15 + 0.55 * moving;      // 0.15 idle → 0.70 moving
                const spring = 4.0 * (1 - 0.5 * moving); // 4.0 idle → 2.0 moving
                const vRadDamp = vRad * damp;
                const springAcc = -dr * spring;
                const newVRad = vRadDamp + springAcc * dt;
                b.vel[0] = newVRad * ux + tx;
                b.vel[1] = newVRad * uy + ty;
                b.vel[2] = newVRad * uz + tz;
              }
            }

          }
        }

        // No surface-walk override and no radial-only velocity zeroing.
        // The previous overrides wrote `b.pos` directly along the tangent
        // basis, which lifts the body off the basin minimum if the walk
        // vector isn't perfectly tangent — the exact "everyone's on the
        // ground but I float away" the user reported. With 𝒞_collide
        // active, intent already enters as a tangent force (lines 415-435)
        // and 𝒞_collide pulls the body back to the basin every tick. The
        // self body is now treated identically to all other surface bodies.

        // Infinity is a special render-only entity: it floats. (Not a force.)
        if (b.kind === 'infinity') {
          b.pos[1] = 1.4;
          b.vel[1] = 0;
        }

        // Phase 4A — no post-hoc surface clamp. The Earth pin profile
        // (lavaMantle.ts) owns radial placement: the static crust band
        // is the attractor that keeps humanoids on the visible ground.
        // Any per-tick rewrite here would re-introduce the "pressure
        // reads sideways across the ground" failure mode by suppressing
        // the very radial response the field is trying to produce.
      }

      // ── Deck walls: boat rails and hulls. Like the solid obstacles
      //    below, a tangential push-out after the step; radial motion is
      //    untouched. Runs before the local track so renderers see it.
      this.resolveDeckWalls(pose);
      // ── Vent walls: once down the volcano's shaft, its rock walls hold
      //    the body in (a tangential push-out, like the deck walls).
      this.resolveVentWalls(pose);
      // ── Dug holes: their walls likewise, until the walker climbs out.
      this.resolvePitWalls(pose);

      this.lastPose = pose;

      // 1c. Post-step Earth-local track (visual only). Renderers lerp
      //     `prevLocal → local` and remap through the CURRENT frame pose,
      //     so bodies stay welded to the ground between fixed steps.
      for (const b of this.bodies.values()) {
        if (b.footing && (b.kind === 'self' || b.kind === 'avatar')) this.carried.set(b.id, { pose, at: [...b.pos] });
        else this.carried.delete(b.id);
        const rel: [number, number, number] = [
          b.pos[0] - pose.center[0],
          b.pos[1] - pose.center[1],
          b.pos[2] - pose.center[2],
        ];
        const loc = quatRotate(pose.invSpinQuat, rel);
        if (b.local) {
          b.local[0] = loc[0]; b.local[1] = loc[1]; b.local[2] = loc[2];
        } else {
          b.local = [loc[0], loc[1], loc[2]];
          b.prevLocal = [loc[0], loc[1], loc[2]];
        }
        if (
          (b.kind === 'self' || b.kind === 'avatar') &&
          b.meta?.attachedTo === 'earth-surface' &&
          loc.every(Number.isFinite)
        ) {
          this.stableSurfaceLocal.set(b.id, [loc[0], loc[1], loc[2]]);
        }
      }


      // ── Core escape: if a humanoid sits inside EARTH_CORE_RADIUS for
      //    > CORE_ESCAPE_DWELL_S seconds, fire the rescue hook so the
      //    scene can respawn them at the shared village. Pure observer
      //    until the threshold trips — no force, no clamp on transit
      //    so the falling-through-the-volcano animation still plays.
      const CORE_ESCAPE_DWELL_S = 1.0;
      for (const b of this.bodies.values()) {
        if (b.kind !== 'self' && b.kind !== 'avatar') continue;
        if (b.kinematic) continue;
        const dx = b.pos[0] - pose.center[0];
        const dy = b.pos[1] - pose.center[1];
        const dz = b.pos[2] - pose.center[2];
        const r = Math.hypot(dx, dy, dz);
        if (r < EARTH_CORE_RADIUS) {
          const acc = (this.coreDwell.get(b.id) ?? 0) + dt;
          if (acc > CORE_ESCAPE_DWELL_S && this.coreRescue) {
            this.coreDwell.delete(b.id);
            try { this.coreRescue(b.id, 'core'); } catch { /* ignore */ }
          } else {
            this.coreDwell.set(b.id, acc);
          }
        } else if (this.coreDwell.has(b.id)) {
          this.coreDwell.delete(b.id);
        }
        // Onto the lava in Cindra's cracks. Each device sees to its own player.
        if (this.coreRescue && b.kind === 'self' && b.footing?.id === 'cindra' && standsInCindraLava(b.footing.now)) {
          try { this.coreRescue(b.id, 'cindra'); } catch { /* ignore */ }
          continue;
        }
        // Down the volcano's vent and into the magma: rescued to the
        // village like a fall through the core.
        if (this.coreRescue && b.meta?.attachedTo === 'earth-surface' && r > 1e-6) {
          const n = quatRotate(pose.invSpinQuat, [dx / r, dy / r, dz / r]);
          if (inMagmaAt(n, r - BODY_SHELL_RADIUS - FOOT_CUSHION)) {
            try { this.coreRescue(b.id, 'lava'); } catch { /* ignore */ }
          }
        }
      }

      // ── Solid obstacles: trees, walls, doors, fences, houses. The field
      //    collision is too coarse (≈500 m cells) to stop a walker at a
      //    trunk, so humanoids get a tangential push-out against every
      //    solid piece within reach. Radial (up/down) motion is untouched.
      this.resolveSolidObstacles(pose);


      // 4. Cheap qScore every 30 ticks (~0.5 s)
      if (
        this.field.ticks > 0 &&
        this.field.ticks % 30 === 0 &&
        this.field.ticks !== this.lastQFieldTick
      ) {
        this.lastQFieldTick = this.field.ticks;
        this.lastQ = qScore3D(this.field);
      }

      // 4b. Causal-light round-trip diagnostic — every 30 ticks.
      // Pure observer: reads the field, never writes. Tells us whether
      // the surface basin curves spacetime enough to drag light.
      if (
        this.field.ticks > 0 &&
        this.field.ticks % 30 === 0 &&
        this.field.ticks !== this.lastCausalProbeFieldTick
      ) {
        this.lastCausalProbeFieldTick = this.field.ticks;
        this.causalProbeRuns++;
        try {
          const probe = sunEarthRoundTrip(this.field, pose);
          this.lastCausalState = classifyCausalState(probe, this.prevCausalSample ?? undefined);
          this.prevCausalSample = {
            delay: probe.delay,
            surfaceN: probe.surfaceN,
            surfaceGradMag: probe.surfaceGradMag,
          };
          this.lastCausalProbe = probe;
          // The probe remains a pure observer. A dead-state result schedules
          // one reduced-pin operator step; step3D owns the only field write.
          if (
            this.lastCausalState === 'creep' ||
            this.lastCausalState === 'saturated'
          ) {
            schedulePinRelaxation(this.field);
            this.causalRelaxations++;
          }
        } catch { /* ignore */ }
      }

      // 5. Notify renderers
      for (const fn of this.listeners) {
        try { fn(); } catch { /* ignore */ }
      }
    } catch (err) {
      console.warn('[UqrcPhysics] tick error:', err);
    }
  }
}

// ── Singleton ────────────────────────────────────────────────────────

let _physics: UqrcPhysics | null = null;

export function getBrainPhysics(): UqrcPhysics {
  if (!_physics) {
    _physics = new UqrcPhysics();
    _physics.start();
  }
  return _physics;
}

export function teardownBrainPhysics(): void {
  if (_physics) {
    _physics.stop();
    _physics = null;
  }
}

export { latticeToWorld, worldToLattice };

/** Module-level convenience for read-only consumers (debug overlays). */
export function getLastCausalProbe(): CausalProbe | null {
  return getBrainPhysics().getLastCausalProbe();
}

/** 𝒞_light state classification — see UqrcPhysics.getCausalState(). */
export function getCausalState(): CausalState {
  return getBrainPhysics().getCausalState();
}
/**
 * Tangential collision radius (m) of a solid structure piece, 0 = walk-through.
 * `meta.solidRadius` overrides. Flora, water, fish, bees and terrain organs
 * (mountain/volcano — they are ground, not walls) stay passable.
 */
export function solidRadiusFor(p: Body): number {
  const override = p.meta?.solidRadius;
  if (typeof override === 'number' && Number.isFinite(override)) return Math.max(0, override);
  const kind = String(p.meta?.structure ?? p.meta?.prefabId ?? '');
  if (!kind) return 0;
  if (/flower|grass|water|fish|bee|hive|mountain|volcano|drop|tool_|seed|consumable/.test(kind)) return 0;
  if (/tree|trunk/.test(kind)) return 0.55;
  if (/wall|door|fence|gate|pillar|column|post/.test(kind)) return 1.1;
  if (/house|hut|cabin|apartment|tower|shed|barn|temple/.test(kind)) return 3.2;
  if (/rock|boulder|stone|brick|block|foundation/.test(kind)) return 0.9;
  return 0;
}
