/**
 * EmberPictureLayer — the pictures in the frames inside the houses of Ember's
 * Brew (`lib/brain/emberIsle/emberPictures.ts`). The frames are part of the
 * houses' own mesh (`frameParts`). A house's paintings share one sheet, fetched
 * when you come near that house and let go when you leave, so nobody pays for
 * them from across the island. A click names the poem and MindsGaming.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { toast } from 'sonner';
import * as THREE from 'three';
import { FRAME_DEPTH_M, FRAME_M, EMBER_PICTURES, pictureSize, pictureSpot, type Hook } from '@/lib/brain/emberIsle/emberPictures';
import { EMBER_PAINTINGS, PAINTING_SHEETS } from '@/lib/brain/emberIsle/emberPaintings';
import type { EmberHouse, HouseSite } from '@/lib/brain/emberIsle/emberHouses';
import type { Part } from './emberIsleProps';

const FILES = import.meta.glob<string>('@/assets/embers/*.webp', { eager: true, query: '?url', import: 'default' });
const sheetOf = (house: string) => Object.entries(FILES).find(([path]) => path.endsWith(`/${house}.webp`))?.[1];

/** Metres from the middle of the house: its pictures come in at the first and go at the second. */
const NEAR_M = 26;
const FAR_M = 36;
const LOOK_S = 0.5;
/** A click names a picture from this near (m), and a press that slides further than this (px) is looking around. */
const CLICK_M = 7;
const MAX_DRAG_PX = 10;
const FRAMES = ['#4a3420', '#6b4a2b', '#8a6a2e'];

const hung = (h: EmberHouse) => EMBER_PICTURES.filter((p) => p.house === h.id);
/** From a picture's own frame (its back on the wall, facing +z) to its house's. */
function hookMatrix(h: EmberHouse, hook: Hook): THREE.Matrix4 {
  const { x, y, z, turn } = pictureSpot(h, hook);
  return new THREE.Matrix4().makeRotationY(turn).setPosition(x, y, z);
}

/** The frames on a house's walls, each round a bare canvas until its painting is there. */
export function frameParts(h: EmberHouse): Part[] {
  return hung(h).flatMap((hook, i) => {
    const { width: w, height: t } = pictureSize(hook), m = hookMatrix(h, hook), f = FRAME_M, d = FRAME_DEPTH_M;
    const wood = FRAMES[i % FRAMES.length];
    const bar = (bw: number, bh: number, x: number, y: number): Part => [new THREE.BoxGeometry(bw, bh, d).translate(x, y, d / 2).applyMatrix4(m), wood];
    return [
      bar(w + 2 * f, f, 0, (t + f) / 2), bar(w + 2 * f, f, 0, -(t + f) / 2), bar(f, t, -(w + f) / 2, 0), bar(f, t, (w + f) / 2, 0),
      [new THREE.BoxGeometry(w, t, 0.02).translate(0, 0, 0.01).applyMatrix4(m), '#cdbf9f'],
    ];
  });
}

/** A house's painted faces, two triangles each, in the order of its hooks. */
export function buildFaces(h: EmberHouse): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  const [sw, sh] = PAINTING_SHEETS[h.id];
  hung(h).forEach((hook, i) => {
    const { width, height } = pictureSize(hook);
    const g = new THREE.PlaneGeometry(width, height).translate(0, 0, 0.032).applyMatrix4(hookMatrix(h, hook));
    pos.push(...g.getAttribute('position').array); nor.push(...g.getAttribute('normal').array);
    const [x, y, w, t] = EMBER_PAINTINGS[hook.work].rect, u = g.getAttribute('uv');
    // Half a pixel in, so no neighbour on the sheet shows at the edge.
    for (let k = 0; k < 4; k++) uv.push((x + 0.5 + u.getX(k) * (w - 1)) / sw, 1 - (y + 0.5 + (1 - u.getY(k)) * (t - 1)) / sh);
    for (const k of g.index!.array) idx.push(i * 4 + k);
    g.dispose();
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

export function EmberPictureLayer({ sites, matrixOf }: { sites: readonly HouseSite[]; matrixOf: (site: HouseSite) => THREE.Matrix4 }) {
  const ref = useRef<THREE.Group>(null);
  const homes = useMemo(() => sites.filter((s) => PAINTING_SHEETS[s.house.id]).map((s) => ({ house: s.house, matrix: matrixOf(s) })), [sites, matrixOf]);
  const [near, setNear] = useState<readonly string[]>([]);
  const seen = useMemo(() => ({ next: 0, eye: new THREE.Vector3(), at: new THREE.Vector3() }), []);
  useFrame(({ camera, clock }) => {
    const t = clock.getElapsedTime();
    if (!ref.current || t < seen.next) return;
    seen.next = t + LOOK_S;
    ref.current.worldToLocal(seen.eye.setFromMatrixPosition(camera.matrixWorld));
    setNear((was) => {
      const now = homes.filter(({ house, matrix }) => seen.at.setFromMatrixPosition(matrix).distanceTo(seen.eye) < (was.includes(house.id) ? FAR_M : NEAR_M)).map(({ house }) => house.id);
      return now.length === was.length && now.every((id, i) => id === was[i]) ? was : now;
    });
  });
  return (
    <group ref={ref} name="ember-pictures">
      {homes.filter(({ house }) => near.includes(house.id)).map(({ house, matrix }) => <Hung key={house.id} house={house} matrix={matrix} />)}
    </group>
  );
}

function Hung({ house, matrix }: { house: EmberHouse; matrix: THREE.Matrix4 }) {
  const faces = useMemo(() => buildFaces(house), [house]);
  useEffect(() => () => faces.dispose(), [faces]);
  const [map, setMap] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    const src = sheetOf(house.id);
    if (!src) return;
    let gone = false;
    const texture = new THREE.TextureLoader().load(src, () => !gone && setMap(texture), undefined, () => console.warn('[embers] Pictures did not load', src));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    return () => { gone = true; texture.dispose(); };
  }, [house]);
  const name = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > MAX_DRAG_PX || e.distance > CLICK_M || e.faceIndex == null) return;
    e.stopPropagation();
    const { title, book, medium } = EMBER_PAINTINGS[hung(house)[e.faceIndex >> 1].work];
    toast.message(title, { description: `${medium}, after the picture in ${book} by MindsGaming.` });
  };
  return map && (
    <mesh geometry={faces} matrix={matrix} matrixAutoUpdate={false} receiveShadow dispose={null} onClick={name}>
      {/* It shows a little by itself: the nights are long here, and nobody lights the mansion. */}
      <meshStandardMaterial map={map} emissiveMap={map} emissive="#ffffff" emissiveIntensity={0.4} roughness={0.85} />
    </mesh>
  );
}
