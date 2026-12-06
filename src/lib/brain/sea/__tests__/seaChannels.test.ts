import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS, getEarthLocalSiteFrame, SHARED_VILLAGE_ISLAND_ANCHOR, VILLAGE_ISLAND_RADIUS_M, type Vec3 } from '../../earth';
import { groundElevationAt } from '../../groundHeight';
import { getVolcanoOrgan, SHARED_VOLCANO_ANCHOR_ID } from '../../volcanoOrgan';
import { sampleBaseContinents, sampleContinents } from '../../surfaceProfile';
import {
  CHANNEL_PLANET_RADIUS_M,
  SEA_CHANNELS,
  carveChannels,
  channelDistanceM,
} from '../../seaChannels';
import { BOAT_DRAFT } from '../boatSpec';
import { TIDE_MIN_M } from '../seaSurface';

/** Water a loaded boat needs at low tide, with a little to spare (m). */
const SAIL_DEPTH = BOAT_DRAFT + 0.4 - TIDE_MIN_M;

function unit(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}

function arcM(a: Vec3, b: Vec3): number {
  return Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * EARTH_RADIUS;
}

/**
 * Can a boat sail all the way round the world east–west, staying between
 * latitudes lat0 and lat1? Flood-fills the sailable cells of a lat/long
 * grid on its covering space (longitude unwrapped): a loop round the world
 * exists when one cell is reached at two different whole turns.
 */
function circumnavigable(lat0: number, lat1: number, W = 720, H = 360): boolean {
  const y0 = Math.round(((90 - lat1) / 180) * H);
  const y1 = Math.round(((90 - lat0) / 180) * H);
  const sail = new Uint8Array(W * H);
  for (let y = y0; y < y1; y++) {
    const th = ((y + 0.5) / H) * Math.PI;
    for (let x = 0; x < W; x++) {
      const phi = (x / W) * Math.PI * 2;
      const n: Vec3 = [-Math.cos(phi) * Math.sin(th), Math.cos(th), Math.sin(phi) * Math.sin(th)];
      if (-groundElevationAt(n) >= SAIL_DEPTH) sail[y * W + x] = 1;
    }
  }
  const UNSEEN = -1 << 30;
  const turn = new Int32Array(W * H).fill(UNSEEN);
  for (let s = y0 * W; s < y1 * W; s++) {
    if (!sail[s] || turn[s] !== UNSEEN) continue;
    turn[s] = 0;
    const stack = [s];
    while (stack.length) {
      const c = stack.pop()!;
      const cx = c % W;
      const cy = (c / W) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ny = cy + dy;
        if (ny < y0 || ny >= y1) continue;
        let nx = cx + dx;
        let t = turn[c];
        if (nx >= W) { nx -= W; t++; }
        if (nx < 0) { nx += W; t--; }
        const k = ny * W + nx;
        if (!sail[k]) continue;
        if (turn[k] === UNSEEN) { turn[k] = t; stack.push(k); }
        else if (turn[k] !== t) return true;
      }
    }
  }
  return false;
}

describe('sea channels', () => {
  it('measures widths on the real planet', () => {
    expect(CHANNEL_PLANET_RADIUS_M).toBe(EARTH_RADIUS);
  });

  it('every strait is deep and wide enough to sail through, end to end', () => {
    for (const line of SEA_CHANNELS) {
      for (let s = 0; s + 1 < line.length; s++) {
        const a = line[s];
        const b = line[s + 1];
        const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        for (let t = 0; t <= 1; t += 0.05) {
          const p = unit([a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]);
          // The rendered (baked) sea floor, the one the keel feels.
          expect(-groundElevationAt(p)).toBeGreaterThan(SAIL_DEPTH + 2);
          // Room to turn: ≥ 3 boat lengths of sailable water across.
          const side = unit([p[1] * ab[2] - p[2] * ab[1], p[2] * ab[0] - p[0] * ab[2], p[0] * ab[1] - p[1] * ab[0]]);
          for (const m of [-18, 18]) {
            const q = unit([p[0] + (side[0] * m) / EARTH_RADIUS, p[1] + (side[1] * m) / EARTH_RADIUS, p[2] + (side[2] * m) / EARTH_RADIUS]);
            expect(-groundElevationAt(q)).toBeGreaterThan(SAIL_DEPTH);
          }
        }
      }
    }
  });

  it('opens a way round the world through the middle latitudes', () => {
    expect(circumnavigable(-35, 35)).toBe(true);
    expect(circumnavigable(-58, -22)).toBe(true);
  });

  it('keeps clear of the village island and the volcano', () => {
    const village = getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR).normal;
    const volcano = getVolcanoOrgan(SHARED_VOLCANO_ANCHOR_ID).centerNormal;
    for (const line of SEA_CHANNELS) {
      for (const p of line) {
        expect(arcM(p, village)).toBeGreaterThan(VILLAGE_ISLAND_RADIUS_M * 2);
        expect(arcM(p, volcano)).toBeGreaterThan(300);
      }
    }
    expect(channelDistanceM(village)).toBe(Infinity);
    expect(sampleContinents(village)).toBeGreaterThan(0.55);
  });

  it('only ever deepens the sea, and leaves the world alone away from a strait', () => {
    const line = SEA_CHANNELS[0];
    const mid = unit([(line[0][0] + line[1][0]) / 2, (line[0][1] + line[1][1]) / 2, (line[0][2] + line[1][2]) / 2]);
    for (const c of [0.2, 0.39, 0.45, 0.5, 0.7]) {
      expect(carveChannels(mid, c)).toBeLessThanOrEqual(c);
    }
    expect(carveChannels(mid, 0.6)).toBeLessThan(0.45);
    const far: Vec3 = [0, 1, 0];
    expect(channelDistanceM(far)).toBe(Infinity);
    expect(sampleContinents(far)).toBe(sampleBaseContinents(far));
  });

  it('is deterministic: the same point carves to the same bits', () => {
    const p = unit([...SEA_CHANNELS[3][0]] as Vec3);
    expect(carveChannels(p, 0.55)).toBe(carveChannels([p[0], p[1], p[2]], 0.55));
  });
});
