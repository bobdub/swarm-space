import { beforeEach, describe, expect, it } from 'vitest';
import { getNorthFrame, unprojectFromMap } from '@/lib/brain/mapProjection';
import { mutePeer } from '@/lib/brain/mutedPeersStore';
import type { Vec3 } from '@/lib/brain/earth';
import { groundToScene, worldRadius } from '@/lib/brain/worldGround';
import { GroundMapView } from '../groundMapDraw';

const SIZE = 200;
const RANGE = 100;
const here: Vec3 = [0.6, 0.48, 0.64];

/** Draws the Moon's map with these people about and returns the middle of every dot. */
function dots(bodies: { id: string; n: Vec3 }[]): [number, number][] {
  const out: [number, number][] = [];
  const ctx = new Proxy({}, {
    get: (_, key) => {
      if (key === 'measureText') return () => ({ width: 20 });
      if (key === 'arc') return (x: number, y: number, r: number) => { if (r === 4) out.push([x, y]); };
      return () => undefined;
    },
    set: () => true,
  }) as unknown as CanvasRenderingContext2D;
  new GroundMapView('me', SIZE, 1).draw(ctx, 'moon', groundToScene(here, 'moon', 1), RANGE, 0,
    bodies.map(({ id, n }) => ({ id, kind: 'avatar' as const, pos: groundToScene(n, 'moon', 1) })));
  return out;
}

describe('people on the ground map', () => {
  beforeEach(() => localStorage.clear());
  const east = unprojectFromMap(getNorthFrame(here), 50, 0, worldRadius('moon'));

  it('stand where they walk, east to the right', () => {
    const [[x, y], ...rest] = dots([{ id: 'me', n: here }, { id: 'peer-bo', n: east }]);
    expect(rest).toEqual([]);
    expect(x).toBeCloseTo(150, 0);
    expect(y).toBeCloseTo(100, 0);
  });

  it('are left out when you muted them', () => {
    mutePeer({ peerId: 'bo', username: 'Bo' });
    expect(dots([{ id: 'peer-bo', n: east }])).toEqual([]);
  });
});
