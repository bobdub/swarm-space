/**
 * GhostTint — draws whatever it wraps as a spectral ghost: a friend's avatar
 * while their presence says so (`ghost`), or, with no `ghost` prop, the
 * player's own while their life triad is in its ghost phase. Semi-transparent (opacity 0.45) with a slow
 * cyan-to-violet glow. Original materials are kept on each mesh and put
 * back on rebirth, so nothing about the avatar itself changes.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { subscribeLife } from '@/lib/brain/life/lifeStore';

export const GHOST_OPACITY = 0.45;
const CYAN = new THREE.Color('#22d3ee');
const VIOLET = new THREE.Color('#a78bfa');
const ORIGINAL = '__ghostOriginalMaterial';

type AnyMaterial = THREE.Material & { emissive?: THREE.Color; emissiveIntensity?: number };

function toGhost(m: THREE.Material): THREE.Material {
  const g = m.clone() as AnyMaterial;
  g.transparent = true;
  g.opacity = GHOST_OPACITY;
  g.depthWrite = false;
  if (g.emissive) {
    g.emissive = CYAN.clone();
    g.emissiveIntensity = 0.8;
  }
  g.userData = { ...g.userData, ghost: true };
  return g;
}

function applyGhost(root: THREE.Object3D, pulse: THREE.Color): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    if (!mesh.userData[ORIGINAL]) {
      mesh.userData[ORIGINAL] = mesh.material;
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(toGhost) : toGhost(mesh.material);
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats as AnyMaterial[]) if (m.emissive) m.emissive.copy(pulse);
  });
}

function clearGhost(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    const orig = mesh.userData?.[ORIGINAL] as THREE.Material | THREE.Material[] | undefined;
    if (!orig) return;
    const ghost = mesh.material;
    mesh.material = orig;
    delete mesh.userData[ORIGINAL];
    for (const m of Array.isArray(ghost) ? ghost : [ghost]) m.dispose();
  });
}

export function GhostTint({ ghost: shown, children }: { ghost?: boolean; children: ReactNode }) {
  const group = useRef<THREE.Group>(null);
  const [selfGhost, setSelfGhost] = useState(false);
  const ghost = shown ?? selfGhost;
  const pulse = useMemo(() => new THREE.Color(), []);
  useEffect(() => subscribeLife((s) => setSelfGhost(s.ghost)), []);
  useEffect(() => {
    const root = group.current;
    if (!ghost && root) clearGhost(root);
    return () => { if (root) clearGhost(root); };
  }, [ghost]);
  useFrame(({ clock }) => {
    if (!ghost || !group.current) return;
    const t = clock.getElapsedTime();
    pulse.copy(CYAN).lerp(VIOLET, 0.5 + 0.5 * Math.sin(t * 1.6));
    // Walk the (small) avatar every frame: meshes it mounts later are
    // tinted too, and the glow pulses smoothly.
    applyGhost(group.current, pulse);
  });
  return <group ref={group}>{children}</group>;
}

export default GhostTint;
