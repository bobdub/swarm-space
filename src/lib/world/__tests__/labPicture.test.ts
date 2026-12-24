import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: 'me', username: 'me' }) }));

import { STRUCTURE_SHELL_RADIUS, getEarthPose } from '@/lib/brain/earth';
import { USER_HOUSE_ID, BLANK_BAR_ID } from '@/lib/brain/prefabHouseCatalog';
import { deriveMintedPrefab } from '@/lib/remix/labMint';
import { compositionToMolecule } from '@/lib/remix/labMaterials';
import { MAX_POINTS, MAX_STROKES, pictureFromStrokes, pictureOfPrefab, readPicture, type DrawnStroke } from '../labPicture';
import { prefabCostFor } from '../materials';
import { placePrefabAtHit } from '../placementController';
import { ownsAnyWall } from '../pictureHanging';
import { buildingShape, interiorPanels } from '../structureShape';
import { buildingWallPostId, clearBuildingWall, decorateBuildingWall, hangPicture, hungPicture } from '../wallDecorations';
import { _resetWorldPlacementsForTest, buildGlobalPlacementSnapshot, listPlacements, recordLocalPlacement, setActiveUniverse } from '../worldPlacementsStore';

const line = (n: number, f: (i: number) => [number, number], color = '#8B5A2B'): DrawnStroke =>
  ({ color, points: Array.from({ length: n }, (_, i) => { const [x, y] = f(i); return { x, y, pressure: 0.5 }; }) });
const circle = line(400, (i) => [300 + 80 * Math.cos(i / 60), 200 + 80 * Math.sin(i / 60)]);

beforeEach(() => {
  localStorage.clear();
  _resetWorldPlacementsForTest();
  setActiveUniverse('global');
});

describe('a picture from the Lab canvas', () => {
  it('crops to the drawing, keeps its shape and colour, and stays small', () => {
    const pic = pictureFromStrokes([circle, line(2, (i) => [220 + i * 160, 290], '#ec4899')])!;
    expect(readPicture(pic)).toBe(pic);
    expect(Math.max(pic.w, pic.h)).toBeLessThanOrEqual(1000);
    expect(pic.strokes.map((s) => s.c)).toEqual(['#8B5A2B', '#ec4899']);
    for (const s of pic.strokes) for (let i = 0; i < s.p.length; i += 2) {
      expect(s.p[i]).toBeGreaterThan(0); expect(s.p[i]).toBeLessThan(pic.w);
      expect(s.p[i + 1]).toBeGreaterThan(0); expect(s.p[i + 1]).toBeLessThan(pic.h);
    }
  });

  it('thins a very busy drawing to the cap', () => {
    const busy = Array.from({ length: 400 }, (_, k) => line(60, (i) => [i * 7, k + 20 * Math.sin(i * k)]));
    const pic = pictureFromStrokes(busy)!;
    expect(pic.strokes.length).toBeLessThanOrEqual(MAX_STROKES);
    expect(pic.strokes.reduce((a, s) => a + s.p.length / 2, 0)).toBeLessThanOrEqual(MAX_POINTS);
    expect(readPicture(pic)).not.toBeNull();
  });

  it('makes nothing of an empty canvas and refuses a bad record', () => {
    expect(pictureFromStrokes([])).toBeNull();
    const pic = pictureFromStrokes([circle])!;
    for (const bad of [null, 'x', {}, { ...pic, w: 1e9 }, { ...pic, bg: 'url(x)' }, { ...pic, strokes: [{ c: '#ffffff', s: 1, p: [1, NaN, 2, 3] }] },
      { ...pic, strokes: [{ c: '#ffffff', s: 1, p: Array(MAX_POINTS * 2 + 2).fill(1) }] }]) expect(readPicture(bad)).toBeNull();
  });

  it('is carried by the minted creation and is free to hang', () => {
    const mol = compositionToMolecule({ wood: 4 }, 'Sunrise', 1)!;
    const picture = pictureFromStrokes([circle])!;
    const prefab = deriveMintedPrefab(mol, { sizePreset: 'painting', picture });
    expect(pictureOfPrefab(prefab)).toBe(picture);
    expect(prefabCostFor(prefab)).toEqual({});
    // Made before drawings were kept: a plain panel in its colour.
    expect(pictureOfPrefab(deriveMintedPrefab(mol, { sizePreset: 'painting' }))).toMatchObject({ bg: mol.color, strokes: [] });
    expect(pictureOfPrefab(deriveMintedPrefab(mol, { sizePreset: 'standard' }))).toBeNull();
  });
});

describe('hanging it', () => {
  const house = async (actorId = 'me') => {
    const c = getEarthPose().center;
    return recordLocalPlacement(placePrefabAtHit({
      hitPoint: [c[0], c[1] + STRUCTURE_SHELL_RADIUS, c[2]], prefabId: USER_HOUSE_ID, actorId,
    })!);
  };
  const now = (id: string) => listPlacements().find((r) => r.placementId === id)!;
  const pic = pictureFromStrokes([circle])!;

  it('goes on an outside or inside wall, reaches peers, and comes down', async () => {
    expect(ownsAnyWall()).toBe(false);
    const { placementId: id } = await house();
    expect(ownsAnyWall()).toBe(true);
    await decorateBuildingWall(id, 'back', 'post-1');
    await hangPicture(id, 'back', pic);
    await hangPicture(id, 'in-left', pic);
    expect(buildingWallPostId(now(id), 'back')).toBeNull();
    const sent = JSON.parse(JSON.stringify(buildGlobalPlacementSnapshot()[0]));
    expect(hungPicture(sent, 'back')).toEqual(pic);
    expect(hungPicture(sent, 'in-left')).toEqual(pic);
    await clearBuildingWall(id, 'in-left');
    expect(hungPicture(now(id), 'in-left')).toBeNull();
  });

  it('refuses a wall that is not there or not yours, and keeps posts outside', async () => {
    const mine = await house();
    expect(await hangPicture(mine.placementId, 'in-roof', pic)).toBeNull();
    expect(await decorateBuildingWall(mine.placementId, 'in-back', 'p')).toBeNull();
    const theirs = await house('someone-else');
    expect(await hangPicture(theirs.placementId, 'back', pic)).toBeNull();
  });

  it('puts every inside panel on the room side of its wall, facing in', () => {
    for (const id of [USER_HOUSE_ID, BLANK_BAR_ID]) {
      const s = buildingShape(id)!;
      for (const p of interiorPanels(id)) {
        expect(Math.abs(p.r) + (p.of ? p.width / 2 : 0)).toBeLessThanOrEqual(s.halfW - s.wallT + 1e-6);
        expect(Math.abs(p.f) + (p.or ? p.width / 2 : 0)).toBeLessThanOrEqual(s.halfD - s.wallT + 1e-6);
        expect(p.r * p.or + p.f * p.of).toBeLessThan(0);
      }
    }
  });
});
