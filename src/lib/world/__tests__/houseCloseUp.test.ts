import { afterEach, describe, expect, it } from 'vitest';
import type { Vec3 } from '@/lib/brain/earth';
import { BLANK_BAR_ID, USER_HOUSE_ID } from '@/lib/brain/prefabHouseCatalog';
import { _resetDecksForTest, deckCloseUp, registerDeckSurface } from '@/lib/brain/sea/deckSupport';
import { structureDeck } from '../structureDeck';
import { fitToGround, siteToNormal, structureFrame } from '../structureFrame';
import { buildingShape } from '../structureShape';
import { tangentToSurfaceLocal } from '../landGrid';

const t = tangentToSurfaceLocal(28.75, -1.25);
const l = Math.hypot(...t);
const frame = structureFrame([t[0] / l, t[1] / l, t[2] / l] as Vec3, 0.4);

/** Stand at (r, f), looking along (lookR, lookF), with the camera 4.5 m behind. */
function stand(prefabId: string, held: boolean) {
  const s = buildingShape(prefabId)!;
  const fit = fitToGround(frame, s);
  registerDeckSurface(structureDeck('b', frame, s, fit));
  return (r: number, f: number, lookR: number, lookF: number, up = 0) => deckCloseUp(
    siteToNormal(frame, r, f), siteToNormal(frame, r - lookR * 4.5, f - lookF * 4.5), fit.floor + up, held,
  );
}

describe('close-up view in a house', () => {
  afterEach(() => _resetDecksForTest());
  const front = -buildingShape(USER_HOUSE_ID)!.halfD;

  it('starts in the doorway and holds everywhere inside, whichever way you look', () => {
    const at = stand(USER_HOUSE_ID, false);
    expect(at(0, front - 0.5, 0, 1)).toBe(false);
    expect(at(0, front + 0.05, 0, 1)).toBe(true);
    for (const [r, f] of [[0, 0], [2.5, -2.5], [-2.5, 0]]) {
      for (const [x, y] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) expect(at(r, f, x, y)).toBe(true);
    }
  });

  it('lets go outside only once the camera behind you is clear of the house', () => {
    const at = stand(USER_HOUSE_ID, true);
    // Walking straight out, the camera would still be in the room.
    expect(at(0, front - 1, 0, -1)).toBe(true);
    expect(at(0, front - 4.9, 0, -1)).toBe(false);
    // Turned round to face the door, it has open air behind it.
    expect(at(0, front - 1, 0, 1)).toBe(false);
  });

  it('never starts from outside the walls, or up on the roof', () => {
    const at = stand(USER_HOUSE_ID, false);
    expect(at(0, front - 1, 0, -1)).toBe(false);
    expect(at(0, 0, 0, 1, 3)).toBe(false);
  });

  it('leaves the bar, which has room for the camera, alone', () => {
    expect(stand(BLANK_BAR_ID, false)(0, 0, 0, 1)).toBe(false);
  });
});
