import { afterEach, describe, expect, it } from 'vitest';
import { EARTH_RADIUS, FEET_SHELL_RADIUS, FOOT_CUSHION, type Vec3 } from '@/lib/brain/earth';
import { feetRadiusBelowAt, groundElevationAt, supportElevationAt } from '@/lib/brain/groundHeight';
import { getVillageDockSite, JETTY_TOP } from '@/lib/brain/sea/dockSite';
import { _resetDecksForTest, confineToDecks, registerDeckSurface } from '@/lib/brain/sea/deckSupport';
import { wildPatch, wildPatchesNear } from '@/lib/brain/nature/wildLand';
import { earthToShip, getRavenBerth, groundUnderShip, isUnderRaven, shipToEarth } from './berth';
import { ravenDeck } from './shipDeck';
import {
  BOW_Z, CREW_SPOTS, EPISODE_SCREEN, LOG_SCREEN, RAMP_HALF, RAMP_SLOPE, SHIP_ROOMS, STERN_Z, TAVERN_DOOR, TAVERN_LANDING,
  confineInShip, deckHeightAt, hullHalfWidthAt, roomAt, shipCameraReach,
} from './shipLayout';

const R = 0.3;
const berth = getRavenBerth()!;
const { pose, rampLength } = berth;
const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };

afterEach(_resetDecksForTest);

describe("The Raven's berth", () => {
  it('stands on dry land beside the jetty, clear of the ground, with a short ramp', () => {
    expect(getVillageDockSite()).not.toBeNull();
    for (let z = BOW_Z; z <= STERN_Z; z += 2) {
      for (const x of [-4.5, 0, 4.5]) {
        const ground = groundUnderShip(pose, x, z);
        expect(ground).toBeLessThan(-2);
        expect(ground).toBeGreaterThan(-6);
      }
    }
    expect(groundElevationAt(pose.up)).toBeGreaterThan(JETTY_TOP);
    expect(rampLength).toBeLessThan(11);
    // The foot of the ramp meets the ground: a step you can take, not a ledge.
    expect(Math.abs(groundUnderShip(pose, 0, STERN_Z + rampLength) + rampLength * RAMP_SLOPE)).toBeLessThan(0.4);
  });

  it('converts there and back', () => {
    const p = earthToShip(pose, shipToEarth(pose, 2, 1.5, -9));
    expect(p.x).toBeCloseTo(2, 5);
    expect(p.y).toBeCloseTo(1.5, 5);
    expect(p.z).toBeCloseTo(-9, 5);
  });

  it('has nothing growing up through her', () => {
    let near = 0;
    for (const i of wildPatchesNear(pose.up, 70)) {
      const patch = wildPatch(i);
      for (const piece of patch?.pieces ?? []) {
        near++;
        const n = unit([0, 1, 2].map((k) => patch!.normal[k] * EARTH_RADIUS + patch!.right[k] * piece.x + patch!.forward[k] * piece.z) as Vec3);
        expect(isUnderRaven(n)).toBe(false);
      }
    }
    expect(near).toBeGreaterThan(0);
  });
});

/** Walk in the ship frame the way the physics does: a step, the floor, then the walls. */
function walk(from: { x: number; z: number }, to: { x: number; z: number }, step = 0.11) {
  registerDeckSurface(ravenDeck(() => berth));
  let { x, z } = from;
  let feet = groundElevationAt(unit(shipToEarth(pose, x, 0, z)));
  let y = 0;
  const steps = Math.ceil(Math.hypot(to.x - x, to.z - z) / step) + 5;
  for (let i = 0; i < steps; i++) {
    const d = Math.hypot(to.x - x, to.z - z);
    if (d < step) break;
    x += ((to.x - x) / d) * step;
    z += ((to.z - z) / d) * step;
    let n = unit(shipToEarth(pose, x, feet + EARTH_RADIUS - pose.deckRadius, z));
    feet = supportElevationAt(n, feet);
    n = confineToDecks(n, feet, R) ?? n;
    const p = earthToShip(pose, n.map((v) => v * (EARTH_RADIUS + feet)) as Vec3);
    ({ x, y, z } = p);
  }
  return { x, y, z };
}

describe('walking aboard', () => {
  it('goes from the ground up the ramp and through every room to the bridge', () => {
    const end = walk({ x: 0, z: STERN_Z + rampLength + 4 }, { x: 0, z: -14 });
    expect(end.z).toBeLessThan(-13.8);
    expect(Math.abs(end.y)).toBeLessThan(0.05);
    expect(roomAt(end.x, end.z)).toBe('bridge');
  });

  it('slides you into a doorway you did not quite line up with', () => {
    const end = walk({ x: 1.3, z: 9 }, { x: 1.3, z: 4 });
    expect(end.z).toBeLessThan(5.8);
  });

  it('puts other people\'s feet on her deck too, and leaves those below on the ground', () => {
    registerDeckSurface(ravenDeck(() => berth));
    const n = unit(shipToEarth(pose, 0, 0, -6));
    const deck = Math.hypot(...shipToEarth(pose, 0, 0, -6));
    const rest = FEET_SHELL_RADIUS - EARTH_RADIUS + FOOT_CUSHION;
    expect(feetRadiusBelowAt(n, deck - EARTH_RADIUS)).toBeCloseTo(deck + rest, 3);
    expect(feetRadiusBelowAt(n, groundElevationAt(n))).toBeCloseTo(EARTH_RADIUS + groundElevationAt(n) + rest, 3);
  });

  it('works at a sprint too', () => {
    const end = walk({ x: 0, z: STERN_Z + rampLength + 4 }, { x: 0, z: -14 }, 0.45);
    expect(roomAt(end.x, end.z)).toBe('bridge');
  });

  it('lets you walk underneath without popping up onto the deck', () => {
    const end = walk({ x: -9, z: 0 }, { x: 9, z: 0 });
    expect(end.x).toBeGreaterThan(8.8);
    expect(end.y).toBeLessThan(-2);
  });

  it('holds you inside the hull however fast you hit it', () => {
    for (const v of [0.1, 0.5, 0.9]) {
      for (const z of [-15, -12, -6, 0, 5, 12]) {
        const half = hullHalfWidthAt(z);
        const at = confineInShip(half - R + v, z, 0, R, rampLength)!;
        expect(Math.abs(at.x)).toBeLessThanOrEqual(hullHalfWidthAt(at.z) - R + 1e-6);
      }
    }
    expect(confineInShip(0, BOW_Z - 0.5, 0, R, rampLength)!.z).toBeGreaterThan(BOW_Z);
  });

  it('only opens at the stern where the ramp is', () => {
    expect(confineInShip(0, STERN_Z - 0.1, 0, R, rampLength)).toBeNull();
    expect(confineInShip(3, STERN_Z - 0.1, 0, R, rampLength)!.z).toBeLessThan(STERN_Z - R);
    // A sprinting step that lands past the stern wall is put back; the ground outside is free.
    for (const v of [0.05, 0.5, 0.9]) expect(confineInShip(3, STERN_Z + v, 0, R, rampLength)!.z).toBeLessThan(STERN_Z - R);
    expect(confineInShip(3, STERN_Z + 0.5, -3, R, rampLength)).toBeNull();
    expect(deckHeightAt(RAMP_HALF + 0.5, STERN_Z + 1, rampLength)).toBeNull();
  });

  it('lets you walk up to the tavern door and the DWMW screen, and back out again', () => {
    const door = walk({ x: 0, z: -9 }, { x: 0.8, z: -13.2 });
    const at = walk(door, { x: TAVERN_DOOR.x - 0.7, z: TAVERN_DOOR.z });
    expect(roomAt(at.x, at.z)).toBe('bridge');
    expect(Math.hypot(at.x - TAVERN_DOOR.x, at.z - TAVERN_DOOR.z)).toBeLessThan(1.2);
    const screen = walk({ x: 0, z: 2 }, { x: EPISODE_SCREEN.x, z: 2 });
    const near = walk(screen, { x: EPISODE_SCREEN.x, z: -0.6 });
    expect(roomAt(near.x, near.z)).toBe('bunks');
    expect(near.z - EPISODE_SCREEN.z).toBeLessThan(1.6);
    // Set down through the door, you stand clear of everything and can walk out to the galley.
    expect(confineInShip(TAVERN_LANDING.x, TAVERN_LANDING.z, 0, R, rampLength)).toBeNull();
    const out = walk(walk(TAVERN_LANDING, { x: 0.8, z: -13.2 }), { x: 0, z: -6 });
    expect(roomAt(out.x, out.z)).toBe('galley');
  });

  it('leaves room to reach the ship log and every one of the crew', () => {
    for (const spot of [...CREW_SPOTS, { id: 'log', ...LOG_SCREEN }]) {
      let reachable = false;
      for (let a = 0; a < 24 && !reachable; a++) {
        const x = spot.x + Math.cos((a * Math.PI) / 12) * 1.4;
        const z = spot.z + Math.sin((a * Math.PI) / 12) * 1.4;
        if (roomAt(x, z) && !confineInShip(x, z, 0, R, rampLength)) reachable = true;
      }
      expect(reachable, spot.id).toBe(true);
    }
  });

  it('names the rooms and nothing outside them', () => {
    for (const r of SHIP_ROOMS) expect(roomAt(0, (r.from + r.to) / 2)).toBe(r.id);
    expect(roomAt(6, 0)).toBeNull();
    expect(roomAt(0, STERN_Z + 3)).toBeNull();
  });
});

describe('the camera aboard', () => {
  it('stops at a wall behind you, follows you through doorways and is free outside', () => {
    expect(shipCameraReach({ x: 3, z: -6 }, { x: 7.5, z: -6 }, 0)).toBeLessThan(0.35);
    expect(shipCameraReach({ x: 0, z: -12 }, { x: 0, z: -7.5 }, 0)).toBe(1);
    expect(shipCameraReach({ x: 3, z: -9 }, { x: 3, z: -13.5 }, 0)).toBeLessThan(0.3);
    expect(shipCameraReach({ x: 0, z: 13 }, { x: 0, z: 17.5 }, 0)).toBe(1);
    expect(shipCameraReach({ x: 0, z: 0 }, { x: 4.5, z: 0 }, -3)).toBe(1);
  });
});
