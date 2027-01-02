import { describe, expect, it } from 'vitest';
import { Box3, Raycaster, Vector3, Mesh, MeshBasicMaterial, DoubleSide, type BufferGeometry } from 'three';
import { AVATAR_REGISTRY, getAvatarById, getAvatarMassFromId } from '../avatars';
import { joinParts, type Figure } from '../avatars/figure';
import { FLASK_CENTER, FLASK_HAND, lordAvatar, lordParts } from '../avatars/lord';
import { FEATHER, brimPoint, pirateAvatar, pirateParts } from '../avatars/pirate';

const figures: [string, Figure][] = [['lord', joinParts(lordParts())], ['pirate', joinParts(pirateParts())]];

const boundsOf = (figure: Figure) => Object.values(figure).reduce((box, g: BufferGeometry) => {
  g.computeBoundingBox();
  return box.union(g.boundingBox!);
}, new Box3());

describe('British Lord and Pirate Captain', () => {
  it('can be picked, and peers find them by id', () => {
    expect(AVATAR_REGISTRY).toEqual(expect.arrayContaining([lordAvatar, pirateAvatar]));
    expect(getAvatarById('lord')).toBe(lordAvatar);
    expect(getAvatarById('pirate')).toBe(pirateAvatar);
    expect(lordAvatar.unlocked && pirateAvatar.unlocked).toBe(true);
    expect(getAvatarMassFromId('lord')).toBe(1.8);
    expect(getAvatarMassFromId('pirate')).toBe(1.9);
  });

  it.each(figures)('%s is joined into one mesh a finish, each with its colours', (_, figure) => {
    expect(Object.keys(figure).sort()).toEqual(['cloth', 'metal', 'tint']);
    for (const g of Object.values(figure)) {
      const count = g.getAttribute('position').count;
      expect(g.getAttribute('color').count).toBe(count);
      expect(Array.from(g.getAttribute('position').array).every(Number.isFinite)).toBe(true);
    }
  });

  it.each(figures)('%s stands on the ground and fits under the nameplate', (_, figure) => {
    const box = boundsOf(figure);
    expect(box.min.y).toBeGreaterThanOrEqual(-0.005);
    expect(box.min.y).toBeLessThan(0.02);
    expect(box.max.y).toBeGreaterThan(1.6);
    // The name is drawn at 2.05 m (RemoteAvatarBody).
    expect(box.max.y).toBeLessThan(2.05);
  });

  it.each(figures)('%s wears the coat over the waistcoat and sash, seen from behind', (_, figure) => {
    const material = new MeshBasicMaterial({ side: DoubleSide });
    const meshes = Object.entries(figure).map(([finish, g]) => Object.assign(new Mesh(g, material), { name: finish }));
    for (const x of [-0.12, -0.06, 0.01, 0.06, 0.12]) {
      for (let y = 0.56; y < 1; y += 0.03) {
        const hit = new Raycaster(new Vector3(x, y, -2), new Vector3(0, 0, 1)).intersectObjects(meshes)[0];
        expect(hit.object.name, `at ${x}, ${y.toFixed(2)}`).not.toBe('tint');
      }
    }
  });

  it('the Lord has the flask in his hand', () => {
    expect(new Vector3(...FLASK_CENTER).distanceTo(new Vector3(...FLASK_HAND))).toBeLessThan(0.08);
  });

  it('the tricorn has three corners and the feather grows out of its side', () => {
    const reach = Array.from({ length: 360 }, (_, i) => {
      const [x, , z] = brimPoint((i * Math.PI) / 180, 1);
      return Math.hypot(x, z);
    });
    const corners = reach.filter((r, i) => r > reach[(i + 359) % 360] && r > reach[(i + 1) % 360]);
    expect(corners).toHaveLength(3);
    const [x, y, z] = FEATHER[0];
    const [bx, by, bz] = brimPoint(Math.atan2(x, z), 1);
    expect(Math.hypot(x, z)).toBeLessThan(Math.hypot(bx, bz));
    expect(y).toBeLessThan(by);
  });
});
