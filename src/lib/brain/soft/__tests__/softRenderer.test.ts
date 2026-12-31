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
