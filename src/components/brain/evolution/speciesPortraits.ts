/**
 * speciesPortraits — pictures of discovered species, drawn by the code that
 * draws them in the world (`lifeDrawing.ts`) from the lineage that was met
 * (`lib/world/speciesTracing.ts`).
 *
 * One small renderer of its own draws them one at a time and is let go of when
 * nobody waits for a picture. The pictures stay in memory until reload; none
 * is stored or sent.
 */
import * as THREE from 'three';
import { createColony, foundColony } from '@/lib/brain/evolution/lifecycle';
import { makeLifeDrawer } from '@/components/brain/evolution/lifeDrawing';
import type { SpeciesTrace } from '@/lib/world/speciesTracing';

export const PORTRAIT_WIDTH = 480;
export const PORTRAIT_HEIGHT = 300;
/** Room round the body, as a share of its size. */
const MARGIN = 1.15;
/** The renderer goes after this long without work (ms). */
const IDLE_MS = 5_000;

/** What it lived in, behind it. */
function backdrop({ site: { env } }: SpeciesTrace): string {
  if (env.wet) return '#a9cfd0';
  if (env.rooted) return '#c4d8ab';
  return env.land ? '#e6d5ac' : '#1d5a78';
}

type Vec = THREE.Vector3;

/** Everything drawn, seen from in front and a little to the side and above, filling the picture. */
function frame(camera: THREE.OrthographicCamera, scene: THREE.Object3D, up: Vec, ahead: Vec): void {
  const side = new THREE.Vector3().crossVectors(up, ahead).normalize();
  const back = ahead.clone().multiplyScalar(0.8).addScaledVector(side, 0.62).addScaledVector(up, 0.38).normalize();
  const right = new THREE.Vector3().crossVectors(up, back).normalize();
  const top = new THREE.Vector3().crossVectors(back, right);
  const box = new THREE.Box3();
  const v = new THREE.Vector3(), p = new THREE.Vector3(), m = new THREE.Matrix4();
  scene.traverse((o) => {
    if (!(o instanceof THREE.InstancedMesh)) return;
    const points = o.geometry.attributes.position;
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, m);
      for (let k = 0; k < points.count; k++) {
        v.fromBufferAttribute(points as THREE.BufferAttribute, k).applyMatrix4(m);
        box.expandByPoint(p.set(v.dot(right), v.dot(top), v.dot(back)));
      }
    }
  });
  if (box.isEmpty()) throw new Error('nothing to draw');
  const c = box.getCenter(p.clone()), s = box.getSize(v);
  const h = (Math.max(s.y, (s.x * PORTRAIT_HEIGHT) / PORTRAIT_WIDTH) * MARGIN) / 2;
  const w = (h * PORTRAIT_WIDTH) / PORTRAIT_HEIGHT;
  camera.left = -w; camera.right = w; camera.top = h; camera.bottom = -h;
  camera.near = 0.01;
  camera.far = s.z + 2;
  camera.up.copy(up);
  camera.position.set(0, 0, 0).addScaledVector(right, c.x).addScaledVector(top, c.y).addScaledVector(back, box.max.z + 1);
  camera.lookAt(v.copy(camera.position).sub(back));
  camera.updateProjectionMatrix();
}

function makeStudio() {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(PORTRAIT_WIDTH, PORTRAIT_HEIGHT, false);
  const drawer = makeLifeDrawer({ portrait: true });
  const colony = createColony();
  const scene = new THREE.Scene();
  const sky = new THREE.HemisphereLight('#ffffff', '#8d9a86', 1.9);
  const sun = new THREE.DirectionalLight('#fff4e0', 2.2);
  scene.add(...drawer.objects, sky, sun, sun.target);
  const camera = new THREE.OrthographicCamera();
  const up = new THREE.Vector3(), ahead = new THREE.Vector3(), look = new THREE.Vector3();
  return {
    take(trace: SpeciesTrace): string {
      const { site, epoch, lineage } = trace;
      foundColony(colony, { epoch, lineages: [lineage], speciations: 0, extinctions: 0, lostSpecies: 0 }, site.env);
      // It faces the way it moves: a hair's breadth against the second tangent, too slow to take a step.
      colony.cells.vx[0] = 0;
      colony.cells.vz[0] = -1e-6;
      drawer.hide();
      // A name of its own: nothing taken or hunting in the world counts here.
      drawer.draw([{ nursery: { ...site, id: `portrait:${site.id}` }, life: { colony }, ready: true }], 1, 0, 1);
      up.set(...site.home);
      ahead.set(...site.e2).normalize().negate();
      frame(camera, scene, up, ahead);
      sky.position.copy(up);
      // From over the viewer's shoulder.
      sun.target.position.copy(camera.position).add(camera.getWorldDirection(look));
      sun.position.copy(camera.position).addScaledVector(up, 1.2).addScaledVector(ahead, 0.4);
      renderer.setClearColor(backdrop(trace), 1);
      renderer.render(scene, camera);
      return renderer.domElement.toDataURL('image/jpeg', 0.88);
    },
    dispose() {
      drawer.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

let studio: ReturnType<typeof makeStudio> | null = null;
/** No 3D drawing on this device: not tried again. */
let blind = false;
const pictures = new Map<number, string | null>();
const waiting = new Map<number, { trace: SpeciesTrace; done: Set<(url: string | null) => void> }>();
let timer: ReturnType<typeof setTimeout> | undefined;

function next(): void {
  timer = undefined;
  const first = waiting.entries().next().value;
  if (!first) {
    studio?.dispose();
    studio = null;
    return;
  }
  const [speciesId, { trace, done }] = first;
  waiting.delete(speciesId);
  let url: string | null = null;
  try {
    if (!blind) {
      studio ??= makeStudio();
      url = studio.take(trace);
    }
  } catch (err) {
    if (!studio) blind = true;
    console.warn('[speciesPortraits] no picture', err);
  }
  pictures.set(speciesId, url);
  for (const fn of done) fn(url);
  // One a frame, so the world keeps moving.
  timer = setTimeout(next, waiting.size > 0 ? 16 : IDLE_MS);
}

/** The picture if it was drawn already; null when it can't be. */
export function portraitOf(speciesId: number): string | null | undefined {
  return pictures.get(speciesId);
}

/** Draw a species; `done` gets a data URL, or null when it can't be drawn. Returns a cancel. */
export function requestPortrait(speciesId: number, trace: SpeciesTrace, done: (url: string | null) => void): () => void {
  const held = waiting.get(speciesId) ?? { trace, done: new Set() };
  held.done.add(done);
  waiting.set(speciesId, held);
  clearTimeout(timer);
  timer = setTimeout(next, 0);
  return () => {
    held.done.delete(done);
    if (held.done.size === 0 && waiting.get(speciesId) === held) waiting.delete(speciesId);
  };
}
