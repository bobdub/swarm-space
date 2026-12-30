import { afterEach, describe, expect, it } from 'vitest';
import { beginEarthFrame, endEarthFrame, setEarthPoseTime, type Vec3 } from '../earth';
import { BODY_LIFT_M, footingById, walkOn, type Walked } from '../footing';
import {
  COLD_HEALTH_PER_S, COLD_SECONDS, LIFE_MAX, fallDamage, freshLife, leadsToPub, stepLife,
} from '../life/lifeMetrics';
import { placeBody } from '../placeBody';
import { PLANETS, VERDANE_CLIFF, type PlanetId } from '../planets';
import { registerDeckSurface, unregisterDeckSurface } from '../sea/deckSupport';
import { JUMP_SPEED, PHYSICS_HZ, UqrcPhysics } from '../uqrcPhysics';
import { groundToScene } from '../worldGround';

const COUNT = 20_000;
const spots = Array.from({ length: COUNT }, (_, i): Vec3 => {
  const y = 1 - (2 * (i + 0.5)) / COUNT;
  const a = i * 2.39996;
  const s = Math.sqrt(1 - y * y);
  return [s * Math.cos(a), y, s * Math.sin(a)];
});
const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const ground = (id: PlanetId, n: Vec3) => PLANETS[id].globe.groundAt(n);
/** `m` metres along the ground from `n` in the direction `way`. */
const along = (id: PlanetId, n: Vec3, way: Vec3, m: number) => unit(n.map((v, i) => v + (way[i] * m) / PLANETS[id].radius) as Vec3);
/** The steepest way down from `n`, and how steep it is there (m down for each m along). */
function down(id: PlanetId, n: Vec3) {
  const east = unit(cross([0, 1, 0], n));
  const north = cross(n, east);
  return Array.from({ length: 16 }, (_, k) => {
    const a = (k / 16) * Math.PI * 2;
    const way = east.map((v, i) => v * Math.cos(a) + north[i] * Math.sin(a)) as Vec3;
    return { way, steep: ground(id, n) - ground(id, along(id, n, way, 1)) };
  }).reduce((a, b) => (b.steep > a.steep ? b : a));
}

/** Go off `n` straight along `way` at `pace` (m/s) for `seconds`; the hardest landing, and the longest time in the air. */
function go(id: PlanetId, n: Vec3, way: Vec3, pace: number, seconds = 12, up = 0) {
  const f = footingById(id)!;
  const r = PLANETS[id].radius + ground(id, n) + BODY_LIFT_M;
  let w: Walked = { at: n.map((v) => v * r) as Vec3, vel: n.map((v, i) => v * up + way[i] * pace) as Vec3, airborne: up > 0 };
  let hardest = 0;
  for (let i = 0; i < seconds * PHYSICS_HZ; i++) {
    w = walkOn(f, w, { wish: way, push: 60, drag: 6, pace }, 1 / PHYSICS_HZ, 0.3);
    hardest = Math.max(hardest, w.hit ?? 0);
  }
  return hardest;
}

/** The brink of a cliff: 8 m back from a steep spot, on top. */
const CLIFFS = spots.map((n) => ({ n, ...down('verdane', n) }))
  .filter((c) => c.steep > VERDANE_CLIFF + 0.05)
  .map((c) => ({ ...c, top: along('verdane', c.n, c.way, -8), foot: along('verdane', c.n, c.way, 8) }))
  .filter((c) => ground('verdane', c.top) - ground('verdane', c.foot) > 8)
  .slice(0, 12);

afterEach(() => { endEarthFrame(); setEarthPoseTime(null); unregisterDeckSurface('floor'); });

describe('falls on Verdane', () => {
  it('has cliffs, and running off one hurts but does not kill', () => {
    expect(CLIFFS.length).toBeGreaterThan(5);
    const harm = CLIFFS.map((c) => fallDamage(go('verdane', c.top, c.way, PLANETS.verdane.pace)));
    expect(harm.filter((h) => h > 50).length).toBeGreaterThan(CLIFFS.length / 2);
    expect(Math.max(...harm)).toBeLessThan(LIFE_MAX / 2);
  });

  it('lets you down a cliff slowly, and down gentler slopes at a run', () => {
    for (const c of CLIFFS) expect(fallDamage(go('verdane', c.top, c.way, 1.5, 20))).toBe(0);
    const gentle = spots.map((n) => ({ n, ...down('verdane', n) })).filter((c) => c.steep > 0.3 && c.steep < 0.45).slice(0, 40)
      .filter((c) => [-8, -4, 4, 8].every((m) => down('verdane', along('verdane', c.n, c.way, m)).steep < 0.6));
    expect(gentle.length).toBeGreaterThan(3);
    for (const c of gentle) expect(go('verdane', c.n, c.way, PLANETS.verdane.pace, 1)).toBe(0);
  });

  it('does no harm for a jump on the flat, and more the higher you fall', () => {
    const flat = spots.find((n) => [2, 8, 16].every((m) => down('verdane', along('verdane', n, [0, 0, 0], m)).steep < 0.03))!;
    const landed = go('verdane', flat, [0, 0, 0], 0, 5, JUMP_SPEED);
    expect(landed).toBeCloseTo(JUMP_SPEED, 0);
    expect(fallDamage(landed)).toBe(0);
    const from = (h: number) => fallDamage(Math.sqrt(2 * PLANETS.verdane.gravity * h));
    expect(from(5)).toBe(0);
    expect(from(9)).toBeGreaterThan(150);
    expect(from(9)).toBeLessThan(260);
    expect(from(23)).toBeGreaterThanOrEqual(LIFE_MAX);
  });

  it('leaves a floor built over a cliff, and the other worlds, as they were', () => {
    const c = CLIFFS[0];
    const at = (n: Vec3): Vec3 => n.map((v) => v * (PLANETS.verdane.radius + ground('verdane', n) + BODY_LIFT_M)) as Vec3;
    const [a, b] = [at(c.n), at(along('verdane', c.n, c.way, 0.2))];
    const f = footingById('verdane')!;
    expect(f.cliff!(a, b)).toBe(true);
    expect(f.cliff!(b, a)).toBe(false);
    registerDeckSurface({ id: 'floor', world: 'verdane', elevationAt: (n) => ground('verdane', n) });
    expect(f.cliff!(a, b)).toBe(false);
    for (const id of ['moon', 'cindra', 'nivara']) expect(footingById(id)?.cliff?.(a, b) ?? false).toBe(false);
  });

  it('the physics tells the hardest landing of the player here, once, and forgets it when they are carried off', () => {
    const flat = spots.find((n) => down('verdane', n).steep < 0.02)!;
    const drop = (kind: 'self' | 'avatar') => {
      setEarthPoseTime(0);
      endEarthFrame();
      const p = new UqrcPhysics();
      p.addBody({
        id: 'ann', kind, pos: groundToScene(flat, 'verdane', BODY_LIFT_M + 9), vel: [0, 0, 0],
        mass: 1, trust: 1, meta: { attachedTo: 'earth-surface' },
      });
      const step = (p as unknown as { tick(): void }).tick.bind(p);
      for (let i = 1; i <= 4 * PHYSICS_HZ; i++) {
        setEarthPoseTime(i / PHYSICS_HZ);
        endEarthFrame(); beginEarthFrame();
        step();
      }
      return p;
    };
    const p = drop('self');
    const landing = p.takeLanding('ann')!;
    expect(landing.on).toBe('verdane');
    expect(landing.speed).toBeCloseTo(Math.sqrt(2 * PLANETS.verdane.gravity * 9), 0);
    expect(p.takeLanding('ann')).toBeNull();
    expect(drop('avatar').takeLanding('ann')).toBeNull();
    const q = drop('self');
    placeBody(q, 'ann', groundToScene(flat, 'verdane', BODY_LIFT_M));
    expect(q.takeLanding('ann')).toBeNull();
  });
});

describe('the cold of Nivara', () => {
  const still = { swimming: false, swimMetres: 0 };
  it('takes Health only while you are out in it', () => {
    const out = stepLife(freshLife(), { dt: 60, ...still, cold: true }).state;
    expect(out.health).toBeCloseTo(LIFE_MAX - 60 * COLD_HEALTH_PER_S, 6);
    expect(stepLife(out, { dt: 60, ...still, cold: false }).state.health).toBe(out.health);
  });
  it('kills in a quarter of an hour, which leads to the pub', () => {
    expect(COLD_SECONDS).toBe(900);
    expect(stepLife(freshLife(), { dt: 899, ...still, cold: true }).died).toBeNull();
    expect(stepLife(freshLife(), { dt: 901, ...still, cold: true })).toMatchObject({ died: 'cold', state: { ghost: true } });
    expect(['cold', 'fall', 'lava'].every((c) => leadsToPub(c as 'cold'))).toBe(true);
    expect(leadsToPub('starvation')).toBe(false);
  });
  it('is not blamed when hunger did more', () => {
    const s = { ...freshLife(), hunger: 0, health: 0.1 };
    expect(stepLife(s, { dt: 1, ...still, cold: false }).died).toBe('starvation');
    expect(stepLife(s, { dt: 1, ...still, cold: true }).died).toBe('cold');
  });
});
