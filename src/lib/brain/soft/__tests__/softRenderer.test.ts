import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Raster } from '../raster';
import { SoftRenderer } from '../softRenderer';

const rgb = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255];
const at = (r: Raster, x: number, y: number) => rgb(r.colour[y * r.width + x]);

/** A canvas that keeps what is written on it, since jsdom's can't draw. */
function fakeCanvas() {
  const words: string[] = [];
  const paper = {
    putImageData: () => {}, save: () => {}, restore: () => {}, setTransform: () => {}, strokeText: () => {},
    fillText: (t: string) => { words.push(t); }, createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  };
  const canvas = { width: 0, height: 0, dataset: {} as Record<string, string>, style: {}, getContext: () => paper, addEventListener: () => {}, removeEventListener: () => {} };
  return { canvas: canvas as unknown as HTMLCanvasElement, words, dataset: canvas.dataset };
}

function view(scene: THREE.Scene, rows = 60) {
  const { canvas, words } = fakeCanvas();
  const gl = new SoftRenderer(canvas, { rows });
  gl.setSize(100, 60);
  const camera = new THREE.PerspectiveCamera(60, 100 / 60, 0.1, 1000);
  camera.position.z = 5;
  camera.updateMatrixWorld();
  const draw = () => { scene.updateMatrixWorld(); gl.render(scene, camera); return gl.raster; };
  return { gl, draw, words, centre: () => { const r = draw(); return at(r, r.width >> 1, r.height >> 1); } };
}
const box = (material: THREE.Material, z = 0) => { const m = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), material); m.position.z = z; return m; };

describe('Raster', () => {
  const corners = (w: number) => [0, 0, w, 40, 0, w, 0, 40, w];
  it('keeps what is nearest, whichever is drawn first', () => {
    const r = new Raster();
    r.resize(20, 20); r.clear(0xff000000);
    r.fill(0, 0, 0.5, 40, 0, 0.5, 0, 40, 0.5, 0xff0000ff);
    r.fill(0, 0, 0.2, 40, 0, 0.2, 0, 40, 0.2, 0xff00ff00);
    expect(at(r, 5, 5)).toEqual([255, 0, 0]);
  });
  it('gives close ground a pattern and leaves far ground plain', () => {
    const r = new Raster();
    r.resize(20, 20); r.clear(0xff000000);
    const colours = (w: number) => {
      r.clear(0xff000000);
      r.ground(corners(w), [0, 0, 0, 30, 0, 0, 0, 0, 30], 60, 120, 40, [90, 60, 30]);
      return new Set(Array.from(r.colour.subarray(0, 200))).size;
    };
    expect(colours(0.5)).toBeGreaterThan(20);
    expect(colours(0.001)).toBeLessThanOrEqual(2);
  });
});

describe('SoftRenderer', () => {
  it('draws the nearer of two things', () => {
    const scene = new THREE.Scene();
    scene.add(box(new THREE.MeshBasicMaterial({ color: '#ff0000', toneMapped: false })), box(new THREE.MeshBasicMaterial({ color: '#0000ff', toneMapped: false }), -4));
    expect(view(scene).centre()).toEqual([255, 0, 0]);
  });

  it('leaves a side dark that no light reaches', () => {
    const scene = new THREE.Scene();
    const sun = new THREE.DirectionalLight('#ffffff', 3);
    scene.add(box(new THREE.MeshStandardMaterial({ color: '#ffffff' })), sun, sun.target);
    const v = view(scene);
    sun.position.set(0, 0, 5);
    const bright = v.centre()[0];
    sun.position.set(0, 0, -5);
    expect(bright).toBeGreaterThan(150);
    expect(v.centre()[0]).toBeLessThan(10);
  });

  it("shines with the ship's own lamps as they go up and down", () => {
    const scene = new THREE.Scene();
    const material = new THREE.MeshStandardMaterial({ color: '#ffffff' });
    const power = { value: 1 };
    material.userData.softGlow = { colour: [1, 1, 1], power };
    scene.add(box(material));
    const v = view(scene);
    expect(v.centre()[0]).toBeGreaterThan(150);
    power.value = 0;
    expect(v.centre()[0]).toBeLessThan(10);
  });

  it('cuts a see-through hole for the web player, but not through what stands before it', () => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#ffffff');
    const hole = box(new THREE.ShaderMaterial({ blending: THREE.NoBlending }));
    scene.add(hole);
    const v = view(scene);
    let r = v.draw();
    expect(r.colour[30 * r.width + 50] >>> 24).toBe(0);
    const front = box(new THREE.MeshBasicMaterial({ color: '#ff0000' }), 1.5);
    scene.add(front);
    r = v.draw();
    expect(r.colour[30 * r.width + 50] >>> 24).toBe(255);
  });

  it('writes a name where it stands, and not when it is behind a wall', () => {
    const scene = new THREE.Scene();
    const name = Object.assign(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial()), { text: 'Roger', fontSize: 1, color: '#fff', anchorX: 'center', anchorY: 'middle', outlineWidth: 0, outlineColor: '#000' });
    scene.add(name);
    const open = view(scene);
    open.draw();
    expect(open.words).toEqual(['Roger']);
    scene.add(box(new THREE.MeshBasicMaterial(), 2));
    const shut = view(scene);
    shut.draw();
    expect(shut.words).toEqual([]);
  });

  it('lets a thing change itself just before it is drawn, as the clocks do', () => {
    const scene = new THREE.Scene();
    const face = box(new THREE.MeshBasicMaterial({ color: '#ff0000', toneMapped: false }));
    face.onBeforeRender = () => { (face.material as THREE.MeshBasicMaterial).color.set('#00ff00'); };
    scene.add(face);
    expect(view(scene).centre()).toEqual([0, 255, 0]);
  });

  it('leaves the ground open over the crater, the pond and a dug pit, and draws what lies in them', () => {
    const R = 400;
    const uPitHoles = { value: [new THREE.Vector4(0, 0, 1, 0)] };
    const uPondHole = { value: new THREE.Vector4(0, 1, 0, 0) };
    const uCraterHoleCos = { value: 1 };
    const uniforms = {
      uEarthR: { value: R }, uSunPos: { value: new THREE.Vector3(0, 0, 1e5) }, uPitHoles, uPondHole, uCraterHoleCos, uVolcCenter: { value: new THREE.Vector3(0, 0, 1) },
      ...Object.fromEntries(['uColShore', 'uColLand', 'uColVolc', 'uColIce'].map((k) => [k, { value: new THREE.Vector3(0.2, 0.6, 0.2) }])),
    };
    const geometry = new THREE.SphereGeometry(R, 64, 48);
    for (const name of ['aContinents', 'aVolcano']) geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count).fill(name === 'aContinents' ? 1 : 0), 1));
    const earth = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ uniforms, side: THREE.DoubleSide }));
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshBasicMaterial({ color: '#ff0000', toneMapped: false }));
    earth.position.z = -R;
    floor.position.z = -3;
    const scene = new THREE.Scene();
    scene.add(earth, floor);
    const v = view(scene);
    const red = [255, 0, 0];
    expect(v.centre()).not.toEqual(red);
    uPitHoles.value[0].w = 1.2;
    expect(v.centre()).toEqual(red);
    const r = v.draw();
    expect(at(r, 5, 30)).not.toEqual(red);
    uPitHoles.value[0].w = 0;
    uPondHole.value.set(0, 0, 1, 1.2);
    expect(v.centre()).toEqual(red);
    uPondHole.value.w = 0;
    uCraterHoleCos.value = Math.cos(1.2 / R);
    expect(v.centre()).toEqual(red);
    // The bed drawn in the opening has the same colours and numbers, and no opening of its own.
    (earth.material as THREE.ShaderMaterial).defines = { CRATER_PATCH: 1 };
    expect(v.centre()).not.toEqual(red);
  });

  it('bends a body with its bones', () => {
    const geometry = new THREE.BoxGeometry(2, 2, 2);
    const count = geometry.attributes.position.count;
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Array.from({ length: count * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4));
    const body = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial({ color: '#ff0000', toneMapped: false }));
    const bone = new THREE.Bone();
    body.add(bone);
    body.bind(new THREE.Skeleton([bone]));
    const scene = new THREE.Scene();
    scene.add(body);
    const v = view(scene);
    expect(v.centre()).toEqual([255, 0, 0]);
    bone.position.x = 2.5;
    expect(v.centre()).not.toEqual([255, 0, 0]);
    const r = v.draw();
    expect(at(r, 85, 30)).toEqual([255, 0, 0]);
  });

  it('draws lines, and shows a marker through the ground when it asks for that', () => {
    const scene = new THREE.Scene();
    const material = new THREE.LineBasicMaterial({ color: '#00ff00' });
    // From behind the eye to far off, through the middle of the picture.
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-50, 0, 0), new THREE.Vector3(50, 0, 0)]), material);
    scene.add(line);
    const v = view(scene);
    const green = () => Array.from(v.draw().colour, rgb).filter((c) => c[1] === 255 && c[0] === 0).length;
    expect(green()).toBeGreaterThanOrEqual(99);
    line.geometry.setFromPoints([new THREE.Vector3(0.5, -0.5, 9), new THREE.Vector3(0.5, -0.5, -40)]);
    expect(green()).toBeGreaterThan(5);
    scene.add(box(new THREE.MeshBasicMaterial({ color: '#ff0000', toneMapped: false }), 1.5));
    line.geometry.setFromPoints([new THREE.Vector3(-0.5, 0, 0), new THREE.Vector3(0.5, 0, 0)]);
    expect(green()).toBe(0);
    material.depthTest = false;
    expect(green()).toBeGreaterThan(5);
  });

  it('turns a label towards the eye, the right way up, and hides it behind a wall', () => {
    const map = new THREE.Texture();
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map }));
    label.scale.set(4, 2, 1);
    label.rotation.y = Math.PI / 2;
    const scene = new THREE.Scene();
    scene.add(label);
    const v = view(scene);
    // Red above, blue below, as a canvas keeps them.
    const picture = { width: 1, height: 2, data: new Uint32Array([0xff0000ff, 0xffff0000]) };
    (v.gl as unknown as { pictures: Map<THREE.Texture, unknown> }).pictures.set(map, { version: map.version, picture });
    let r = v.draw();
    expect(at(r, 50, 25)[0]).toBeGreaterThan(250);
    expect(at(r, 50, 34)[2]).toBeGreaterThan(250);
    expect(at(r, 5, 30)).toEqual([0, 0, 0]);
    scene.add(box(new THREE.MeshBasicMaterial({ color: '#00ff00', toneMapped: false }), 1.5));
    r = v.draw();
    expect(at(r, 50, 25)).toEqual([0, 255, 0]);
  });

  it('fades stars with the daylight', () => {
    const scene = new THREE.Scene();
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0]), 3));
    const uOpacity = { value: 1 };
    const stars = new THREE.Points(geometry, new THREE.ShaderMaterial({ uniforms: { uOpacity, uTint: { value: new THREE.Color('#ffffff') } }, transparent: true }));
    stars.frustumCulled = false;
    scene.add(stars);
    const v = view(scene);
    const brightest = () => Math.max(...Array.from(v.draw().colour, (c) => c & 255));
    const night = brightest();
    uOpacity.value = 0;
    expect(night).toBeGreaterThan(100);
    expect(brightest()).toBeLessThan(night);
  });

  it('draws fewer rows when the drawing takes too long, and more when there is time', () => {
    const { canvas } = fakeCanvas();
    const gl = new SoftRenderer(canvas);
    gl.setSize(1920, 1080);
    const began = gl.rows;
    const pace = (ms: number, times: number) => { for (let i = 0; i < times; i++) (gl as unknown as { pace(ms: number): void }).pace(ms); };
    pace(100, 40);
    expect(gl.rows).toBeLessThan(began);
    pace(100, 1000);
    expect(gl.rows).toBeGreaterThanOrEqual(100);
    const low = gl.rows;
    pace(2, 1000);
    expect(gl.rows).toBeGreaterThan(low);
    expect(canvas.height).toBe(gl.rows);
    const settled = gl.rows;
    pace(18, 400);
    expect(gl.rows).toBe(settled);
  });
});
