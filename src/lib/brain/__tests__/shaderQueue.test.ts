import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Globe } from '../sight';
import { BUDGET_MS, prepareShaders, queueShaders } from '../shaderQueue';

/** A renderer whose every program takes `slowMs` to build, on a clock of its own. */
function make(slowMs: number, globe: Globe | null = null) {
  const clock = { ms: 0 };
  const built: THREE.Material[] = [];
  const drawn: string[][] = [];
  let target: unknown = null;
  const gl = {
    getRenderTarget: () => target,
    getDrawingBufferSize: (to: THREE.Vector2) => to.set(1000, 1000),
    setRenderTarget: (to: unknown) => { target = to; },
    compile: (alone: THREE.Object3D) => alone.traverse((o) => { built.push((o as THREE.Mesh).material as THREE.Material); }),
    properties: { get: () => ({ programs: new Map([['a', { getUniforms: () => { clock.ms += slowMs; } }]]) }) },
    render: (scene: THREE.Object3D, camera: THREE.Camera) => {
      const seen: string[] = [];
      scene.traverseVisible((o) => { if ((o as THREE.Mesh).isMesh && o.layers.test(camera.layers)) seen.push(o.name); });
      drawn.push(seen);
    },
  } as unknown as THREE.WebGLRenderer;
  queueShaders(gl, () => globe, () => clock.ms);
  return { gl, clock, built, drawn };
}

function world(n: number) {
  const scene = new THREE.Scene();
  const meshes = Array.from({ length: n }, (_, i) => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    mesh.name = `m${i}`;
    scene.add(mesh);
    return mesh;
  });
  return { scene, meshes, camera: new THREE.PerspectiveCamera() };
}

describe('shaderQueue', () => {
  it('spreads the programs over frames, and draws only what has its own', () => {
    const { gl, clock, drawn } = make(BUDGET_MS * 10);
    const { scene, camera } = world(3);
    for (let i = 0; i < 3; i++) {
      const before = clock.ms;
      gl.render(scene, camera);
      expect(clock.ms - before).toBe(BUDGET_MS * 10);
    }
    expect(drawn).toEqual([['m0'], ['m0', 'm1'], ['m0', 'm1', 'm2']]);
    gl.render(scene, camera);
    expect(clock.ms).toBe(BUDGET_MS * 30);
  });

  it('builds as many as the budget holds', () => {
    const { gl, drawn } = make(BUDGET_MS / 4);
    const { scene, camera } = world(9);
    gl.render(scene, camera);
    expect(drawn[0]).toHaveLength(4);
  });

  it('puts what waits back on its layers, and still draws its children', () => {
    const { gl, drawn } = make(BUDGET_MS);
    const { scene, meshes, camera } = world(2);
    const child = new THREE.Mesh(new THREE.BufferGeometry(), meshes[0].material);
    child.name = 'child';
    meshes[1].add(child);
    meshes[1].layers.enable(3);
    const mask = meshes[1].layers.mask;
    gl.render(scene, camera);
    expect(drawn[0]).toEqual(['m0', 'child']);
    expect(meshes[1].layers.mask).toBe(mask);
  });

  it('puts the layers back when the drawing fails', () => {
    const clock = { ms: 0 };
    const gl = {
      getRenderTarget: () => null, getDrawingBufferSize: (to: THREE.Vector2) => to.set(1000, 1000), compile: () => { clock.ms += BUDGET_MS; throw new Error('bad shader'); },
      properties: { get: () => ({}) }, render: () => { throw new Error('lost'); },
    } as unknown as THREE.WebGLRenderer;
    queueShaders(gl, () => null, () => clock.ms);
    const { scene, meshes, camera } = world(2);
    expect(() => gl.render(scene, camera)).toThrow('lost');
    expect(meshes.map((m) => m.layers.mask)).toEqual([1, 1]);
  });

  it('builds again for a picture, which takes other programs than the screen', () => {
    const { gl, built } = make(1);
    const { scene, camera } = world(1);
    gl.render(scene, camera);
    gl.setRenderTarget({ height: 500 } as THREE.WebGLRenderTarget);
    gl.render(scene, camera);
    gl.render(scene, camera);
    expect(built).toHaveLength(2);
  });

  it('prepares what is not yet seen only once nothing in view waits', () => {
    const { gl, built } = make(BUDGET_MS);
    const { scene, meshes, camera } = world(2);
    const hidden = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    prepareShaders(gl, hidden);
    gl.render(scene, camera);
    gl.render(scene, camera);
    expect(built).toEqual(meshes.map((m) => m.material));
    gl.render(scene, camera);
    expect(built[2]).toBe(hidden.material);
  });

  it('builds first for what is in the frame, though it stands last in the scene', () => {
    const { gl, built, drawn } = make(BUDGET_MS);
    const { scene, meshes, camera } = world(0);
    for (const [name, z] of [['behind', 5], ['ahead', -5]] as const) {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.MeshBasicMaterial());
      mesh.name = name; mesh.position.z = z; scene.add(mesh); meshes.push(mesh);
    }
    gl.render(scene, camera);
    expect(built).toEqual([meshes[1].material]);
    gl.render(scene, camera);
    expect(built).toEqual([meshes[1].material, meshes[0].material]);
    expect(drawn[1]).toContain('ahead');
  });

  it('leaves out what the globe hides, has its programs ready all the same, and puts it back on its layers', () => {
    const { gl, built, drawn } = make(1, { center: new THREE.Vector3(0, 0, -20), radius: 10 });
    const { scene, camera } = world(0);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.MeshBasicMaterial());
    mesh.position.z = -40; scene.add(mesh);
    gl.render(scene, camera);
    expect(drawn[0]).toEqual([]);
    expect(built).toEqual([mesh.material]);
    expect([mesh.layers.mask, mesh.visible, scene.matrixWorldAutoUpdate]).toEqual([1, true, true]);
    mesh.position.x = 30; // Come out from behind it: seen in that very frame.
    gl.render(scene, camera);
    expect(drawn[1]).toEqual(['']);
  });

  it('leaves a renderer without programs as it is', () => {
    const render = () => {};
    const soft = { isSoftRenderer: true, render } as unknown as THREE.WebGLRenderer;
    queueShaders(soft);
    expect(soft.render).toBe(render);
  });
});
