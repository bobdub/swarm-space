import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { shipParts } from '@/components/brain/raven/ship/shipParts';
import { FRAME_M, PICTURES, PICTURE_ASPECT, PLATE_DROP_M, type Picture } from './gallery';
import { ANCHOR_BUTTON, BRIDGE_CLOCK, CEILING, CREW_CALENDAR, DOOR_HALF, EPISODE_SCREEN, GAUGE_BOARD, HOME_BUTTON, SOLIDS, STERN_Z, hullHalfWidthAt, roomAt } from './shipLayout';

interface Hanging { id: string; x: number; y: number; z: number; w: number; h: number; turn: number }
/** A picture with its frame, its lamp and its name plate. */
const whole = (p: Picture): Hanging => {
  const h = p.width / PICTURE_ASPECT;
  const top = h / 2 + FRAME_M + 0.07;
  const foot = h / 2 + PLATE_DROP_M + 0.06;
  return { id: p.id, x: p.x, y: p.y + (top - foot) / 2, z: p.z, w: p.width + FRAME_M * 2, h: top + foot, turn: p.turn };
};
const ALREADY_UP: Hanging[] = [
  { id: 'clock', ...BRIDGE_CLOCK, w: 0.95, h: 0.95, turn: Math.PI },
  { id: 'gauges', ...GAUGE_BOARD, w: GAUGE_BOARD.width, h: GAUGE_BOARD.height, turn: Math.PI },
  { id: 'calendar', ...CREW_CALENDAR, w: CREW_CALENDAR.width, h: CREW_CALENDAR.width * 0.79, turn: 0 },
  { id: 'dwmw', ...EPISODE_SCREEN, w: EPISODE_SCREEN.width + 0.16, h: EPISODE_SCREEN.height + 0.8, turn: 0 },
  { id: 'star-chart', x: 2.4, y: 1.95, z: 5.86, w: 1.8, h: 1.6, turn: Math.PI },
  { id: 'home', x: HOME_BUTTON.x, y: HOME_BUTTON.y, z: STERN_Z, w: 0.7, h: 1, turn: Math.PI },
  { id: 'anchor', ...ANCHOR_BUTTON, w: 0.7, h: 1, turn: Math.PI / 2 },
];
/** The strip of light along the passage walls. */
const AISLE_LIGHT_TOP = 1.225;
const along = (h: Hanging) => (Math.abs(Math.sin(h.turn)) > 0.5 ? h.z : h.x);
const facing = (h: Hanging) => ({ x: Math.round(Math.sin(h.turn)), z: Math.round(Math.cos(h.turn)) });
const solidAt = (x: number, z: number) => z >= STERN_Z || SOLIDS.some((s) => s.top >= CEILING && x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1);

describe("the pictures on The Raven's walls", () => {
  it('all have a file to show and a name of their own', () => {
    for (const p of PICTURES) expect(existsSync(`public${p.src}`), p.src).toBe(true);
    expect(new Set(PICTURES.map((p) => p.id)).size).toBe(PICTURES.length);
    expect(new Set(PICTURES.map((p) => p.src)).size).toBe(PICTURES.length);
  });

  it('hang flat on a wall for their whole width, clear of the doorways, the floor and the ceiling', () => {
    for (const p of PICTURES) {
      const h = whole(p);
      const f = facing(h);
      for (const end of [-h.w / 2, 0, h.w / 2]) {
        const x = p.x + (f.z ? end : 0);
        const z = p.z + (f.x ? end : 0);
        expect(solidAt(x - f.x * 0.03, z - f.z * 0.03), `${p.id} has a wall behind it`).toBe(true);
        expect(solidAt(x + f.x * 0.1, z + f.z * 0.1), `${p.id} is not buried`).toBe(false);
        expect(roomAt(x + f.x * 0.1, z + f.z * 0.1), p.id).not.toBeNull();
        expect(Math.abs(x)).toBeLessThan(hullHalfWidthAt(z) - 0.1);
        if (f.z) expect(Math.abs(x)).toBeGreaterThan(DOOR_HALF + 0.18);
      }
      expect(h.y - h.h / 2, p.id).toBeGreaterThan(f.x ? AISLE_LIGHT_TOP : 1);
      expect(h.y + h.h / 2, p.id).toBeLessThan(CEILING - 0.25);
    }
  });

  it('do not cover each other or what was there before', () => {
    const all = [...PICTURES.map(whole), ...ALREADY_UP];
    all.forEach((a, i) => all.slice(i + 1).forEach((b) => {
      const f = facing(a);
      const g = facing(b);
      if (f.x !== g.x || f.z !== g.z) return;
      const apart = f.x ? a.x - b.x : a.z - b.z;
      if (Math.abs(apart) > 0.2) return;
      const clear = Math.abs(along(a) - along(b)) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2;
      expect(clear, `${a.id} and ${b.id}`).toBe(true);
    }));
  });

  it('have a frame each in the drawing of the ship', () => {
    expect(shipParts().parts.length).toBeGreaterThan(PICTURES.length * 5);
  });
});
