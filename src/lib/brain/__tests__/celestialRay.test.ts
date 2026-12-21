import { describe, expect, it } from 'vitest';
import {
  EARTH_RADIUS,
  GAME_DAY_SECONDS,
  LUNAR_CYCLE_DAYS,
  getEarthPoseAt,
  quatRotate,
  type EarthPose,
  type Vec3,
} from '../earth';
import {
  MOONLIGHT_INTENSITY,
  SUNLIGHT_INTENSITY,
  celestialRayAt,
  lambertPhase,
  lunarEclipse,
  moonlightColor,
} from '../celestialRay';

type Sky = Pick<EarthPose, 'center' | 'sun' | 'moon'>;
const FAR = 1e5;
const MOON_D = EARTH_RADIUS * 4.5;
const viewer: Vec3 = [0, EARTH_RADIUS + 2, 0];
const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };

describe('the one celestial ray', () => {
  it('comes from the Sun by day at full sunlight', () => {
    const sky: Sky = { center: [0, 0, 0], sun: [0, FAR, 0], moon: [MOON_D, 0, 0] };
    const ray = celestialRayAt(viewer, sky);
    expect(ray.source).toBe('sun');
    expect(ray.intensity).toBeCloseTo(SUNLIGHT_INTENSITY, 5);
    expect(ray.toSource[1]).toBeCloseTo(1, 5);
  });

  it('comes from a full Moon overhead at midnight, as reflected sunlight', () => {
    // Sun behind Earth but off the shadow line, so no eclipse.
    const s = unit([-0.4, -1, 0]);
    const sky: Sky = { center: [0, 0, 0], sun: [s[0] * FAR, MOON_D + s[1] * FAR, 0], moon: [0, MOON_D, 0] };
    const ray = celestialRayAt(viewer, sky);
    expect(ray.source).toBe('moon');
    expect(ray.eclipse).toBe(0);
    expect(ray.lunarPhase).toBeGreaterThan(0.85);
    expect(ray.intensity).toBeGreaterThan(0.8 * MOONLIGHT_INTENSITY);
    expect(ray.intensity).toBeLessThan(SUNLIGHT_INTENSITY * 0.35);
    expect(ray.toSource[1]).toBeCloseTo(1, 5);
  });

  it('carries no moonlight while Earth eclipses the Moon', () => {
    const sky: Sky = { center: [0, 0, 0], sun: [0, -FAR, 0], moon: [0, MOON_D, 0] };
    expect(lunarEclipse(sky)).toBe(1);
    const ray = celestialRayAt(viewer, sky);
    expect(ray.source).toBe('moon');
    expect(ray.intensity).toBe(0);
  });

  it('carries no moonlight while the Moon is below the horizon', () => {
    const s = unit([-0.4, -1, 0]);
    const sky: Sky = { center: [0, 0, 0], sun: [s[0] * FAR, s[1] * FAR, 0], moon: [0, -MOON_D, 0] };
    expect(celestialRayAt(viewer, sky).intensity).toBe(0);
  });

  it('follows the Lambert phase law and a cool, sunlit colour', () => {
    expect(lambertPhase(0)).toBeCloseTo(1, 6);
    expect(lambertPhase(Math.PI / 2)).toBeCloseTo(1 / Math.PI, 6);
    expect(lambertPhase(Math.PI)).toBeCloseTo(0, 6);
    const [r, , b] = moonlightColor();
    expect(b).toBeGreaterThan(r);
  });

  it('hands over from Sun to Moon without a jump, on the shared clock', () => {
    // A mid-latitude viewer through a whole lunar cycle, every 20 s.
    const local = unit([1, 0.45, 0.2]);
    let prev: ReturnType<typeof celestialRayAt> | null = null;
    let maxStep = 0;
    let handovers = 0;
    let moonlitNights = 0;
    const end = LUNAR_CYCLE_DAYS * GAME_DAY_SECONDS;
    for (let t = 0; t < end; t += 20) {
      const pose = getEarthPoseAt(t);
      const n = quatRotate(pose.spinQuat, local);
      const p: Vec3 = [
        pose.center[0] + n[0] * (EARTH_RADIUS + 2),
        pose.center[1] + n[1] * (EARTH_RADIUS + 2),
        pose.center[2] + n[2] * (EARTH_RADIUS + 2),
      ];
      const ray = celestialRayAt(p, pose);
      expect(Number.isFinite(ray.intensity)).toBe(true);
      expect(Math.hypot(...ray.toSource)).toBeCloseTo(1, 6);
      if (ray.source === 'moon' && ray.intensity > 0.1) moonlitNights++;
      if (prev) {
        maxStep = Math.max(maxStep, Math.abs(ray.intensity - prev.intensity));
        if (prev.source !== ray.source) {
          handovers++;
          // The direction only moves when neither side carries light.
          expect(prev.intensity).toBeLessThan(0.01);
          expect(ray.intensity).toBeLessThan(0.01);
        }
      }
      prev = ray;
    }
    expect(handovers).toBeGreaterThanOrEqual(2 * (LUNAR_CYCLE_DAYS - 1));
    // The steepest change is the Sun's own rise and set on the sky's
    // horizon curve; the hand-over adds no step of its own.
    expect(maxStep).toBeLessThan(0.15);
    expect(moonlitNights).toBeGreaterThan(0);
  });
});
