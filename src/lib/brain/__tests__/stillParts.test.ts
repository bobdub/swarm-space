/** Still things are joined into few meshes, and nothing of them goes missing on the way. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Joiner, SETTLE_FRAMES, joinParts } from '../stillParts';

type Part = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
const box = (color: string, x: number, more: THREE.MeshStandardMaterialParameters = {}): Part => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color, ...more }));
  mesh.position.x = x;
  return mesh;
};

/** A yard of blocks, each with one group of parts, as `BuilderBlockView` and `Still` make them. */
function yard(...blocks: THREE.Object3D[][]) {
  const scene = new THREE.Scene();
  const joiner = new Joiner();
  const groups = blocks.map((parts, i) => {
    const block = new THREE.Group();
    block.position.set(0, 0, i * 10);
    const still = new THREE.Group();
    still.add(...parts);
    block.add(still);
    scene.add(block);
    joiner.add(still);
    return still;
  });
  scene.updateMatrixWorld();
  const frames = (n: number) => { for (let i = 0; i < n; i++) { scene.updateMatrixWorld(); joiner.frame(); } };
  const shown = () => { const out: THREE.Mesh[] = []; scene.traverseVisible((o) => { if (o instanceof THREE.Mesh) out.push(o); }); return out; };
  /** What the renderer calls for each mesh it has drawn. */
  const draw = () => { for (const m of shown()) m.onAfterRender(null!, scene, null!, m.geometry, m.material as THREE.Material, null!); };
  return { scene, joiner, groups, frames, shown, draw };
}

describe('joining still parts', () => {
  it('draws parts that differ only in colour as one mesh, each where it was', () => {
    const y = yard([box('#ff0000', 0), box('#00ff00', 5)], [box('#0000ff', 0)]);
    const before = new THREE.Box3().setFromObject(y.scene);
    y.frames(SETTLE_FRAMES);
    y.draw();
    expect(y.shown()).toHaveLength(1);
    const [joined] = y.shown();
    expect(joined.geometry.attributes.position.count).toBe(3 * 24);
    y.scene.updateMatrixWorld();
    const after = new THREE.Box3().setFromObject(joined);
    expect(after.min.distanceTo(before.min)).toBeLessThan(1e-4);
    expect(after.max.distanceTo(before.max)).toBeLessThan(1e-4);
    const colours = new Set(Array.from({ length: 3 }, (_, i) => joined.geometry.attributes.color.getX(i * 24) + 2 * joined.geometry.attributes.color.getY(i * 24)));
    expect(colours).toEqual(new Set([1, 2, 0]));
  });

  it('keeps showing the parts until the joined mesh has been drawn', () => {
    const y = yard([box('#ff0000', 0), box('#00ff00', 5)]);
    y.frames(SETTLE_FRAMES);
    expect(y.shown()).toHaveLength(3);
    y.draw();
    expect(y.shown()).toHaveLength(1);
  });

  it('leaves glass, pictures and lights alone', () => {
    const glass = box('#ffffff', 1, { transparent: true, opacity: 0.4 });
    const picture = box('#ffffff', 2, { map: new THREE.Texture() });
    const light = new THREE.PointLight();
    const y = yard([box('#ff0000', 0), glass, picture, light]);
    y.frames(SETTLE_FRAMES);
    y.draw();
    expect(y.shown()).toEqual(expect.arrayContaining([glass, picture]));
    expect(y.shown()).toHaveLength(3);
    expect(y.groups[0].visible).toBe(true);
  });

  it('keeps different surfaces apart', () => {
    const y = yard([box('#ff0000', 0), box('#ff0000', 1, { roughness: 0.2 }), box('#ff0000', 2, { emissive: '#ff0000' })]);
    y.frames(SETTLE_FRAMES);
    y.draw();
    expect(y.shown()).toHaveLength(3);
  });

  it('shows the parts again at once when one of them leaves, and joins the rest anew', () => {
    const a = box('#ff0000', 0);
    const b = box('#00ff00', 0);
    const y = yard([a], [b]);
    y.frames(SETTLE_FRAMES);
    y.draw();
    y.joiner.remove(y.groups[0]);
    expect(y.shown()).toEqual([a, b]);
    y.frames(SETTLE_FRAMES);
    y.draw();
    expect(y.shown()).toHaveLength(2);
    expect(y.shown()).toContain(a);
  });

  it('notices when the ground under one part moved', () => {
    const y = yard([box('#ff0000', 0)], [box('#00ff00', 0)]);
    y.frames(SETTLE_FRAMES);
    y.draw();
    // The whole yard riding the planet is no change.
    y.scene.position.set(500, 20, -3);
    y.scene.rotation.y = 1;
    y.frames(4);
    expect(y.shown()).toHaveLength(1);
    y.groups[1].parent!.position.y += 0.3;
    y.frames(2);
    expect(y.shown()).toHaveLength(2);
  });

  it('keeps the outside of a mirrored part outside', () => {
    const mirrored = box('#ff0000', 0);
    mirrored.scale.x = -1;
    mirrored.updateMatrixWorld();
    const g = joinParts([mirrored], new THREE.Matrix4());
    const [a, b, c] = [0, 1, 2].map((i) => new THREE.Vector3().fromBufferAttribute(g.attributes.position, g.index!.getX(i)));
    const faces = b.sub(a).cross(c.sub(a)).normalize();
    expect(faces.dot(new THREE.Vector3().fromBufferAttribute(g.attributes.normal, g.index!.getX(0)))).toBeCloseTo(1);
  });
});
