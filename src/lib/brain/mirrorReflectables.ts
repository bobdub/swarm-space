/**
 * mirrorReflectables — the avatars a mirror can show.
 *
 * Avatar views register the group they already move every frame; the
 * mirror reads those groups' world positions when it draws. Nothing is
 * copied, sent or stored: a mirror shows exactly the avatars this device
 * is already drawing, where it is drawing them.
 */
import type * as THREE from 'three';

export interface Reflectable {
  /** The avatar's placed group (origin at the body's centre of mass). */
  object: THREE.Object3D;
  /** Linear-space RGB of the avatar's tint. */
  color: THREE.Color;
  /** The local player's own avatar. */
  self: boolean;
}

const reflectables = new Set<Reflectable>();

export function registerReflectable(entry: Reflectable): () => void {
  reflectables.add(entry);
  return () => { reflectables.delete(entry); };
}

export function listReflectables(): ReadonlySet<Reflectable> {
  return reflectables;
}
