import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { chooseLamps, LAMP_SLOTS } from '@/lib/brain/lampSlots';

/** Where a lamp hangs and how it shines. It gives no light itself: `LampLights` does. */
export class LampObject extends THREE.Object3D {
  readonly color = new THREE.Color();
  intensity = 1;
  distance = 10;
  decay = 2;
  /** Distance from the viewer (m), as last measured. */
  away = 0;
}

const lamps = new Set<LampObject>();

/** Hidden with anything that holds it. */
function shown(o: THREE.Object3D | null): boolean {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
}

interface LampProps {
  position?: [number, number, number];
  color: string;
  intensity: number;
  /** How far its light goes (m). */
  distance: number;
  decay?: number;
}

/** A lamp in the world. Use this and never a `pointLight`: see `lampSlots.ts` for why. */
export const Lamp = forwardRef<LampObject, LampProps>(function Lamp({ position, color, intensity, distance, decay = 2 }, ref) {
  const lamp = useMemo(() => new LampObject(), []);
  useImperativeHandle(ref, () => lamp, [lamp]);
  useLayoutEffect(() => {
    lamp.color.set(color);
    lamp.intensity = intensity;
    lamp.distance = distance;
    lamp.decay = decay;
  }, [lamp, color, intensity, distance, decay]);
  useEffect(() => {
    lamps.add(lamp);
    return () => { lamps.delete(lamp); };
  }, [lamp]);
  return <primitive object={lamp} position={position ?? [0, 0, 0]} />;
});

/** The scene's fixed set of lamp lights. Mount once, at the top of the Canvas. */
export function LampLights() {
  const get = useThree((s) => s.get);
  const group = useMemo(() => {
    const g = new THREE.Group();
    const lights = Array.from({ length: LAMP_SLOTS }, () => new THREE.PointLight(0xffffff, 0, 1));
    g.add(...lights);
    const eye = new THREE.Vector3(), at = new THREE.Vector3();
    // Placed as the scene is about to be drawn, once everything has moved:
    // set any sooner, a lamp's light would trail the turning Earth by a frame.
    const update = g.updateMatrixWorld;
    g.updateMatrixWorld = (force) => {
      get().camera.getWorldPosition(eye);
      const near: LampObject[] = [];
      for (const lamp of lamps) {
        if (lamp.intensity <= 0 || !shown(lamp)) continue;
        lamp.away = lamp.getWorldPosition(at).distanceTo(eye);
        near.push(lamp);
      }
      const chosen = chooseLamps(near);
      lights.forEach((light, i) => {
        const lamp = chosen[i];
        light.intensity = lamp ? lamp.intensity : 0;
        if (!lamp) return;
        light.position.setFromMatrixPosition(lamp.matrixWorld);
        light.color.copy(lamp.color);
        light.distance = lamp.distance;
        light.decay = lamp.decay;
      });
      update.call(g, force);
    };
    return g;
  }, [get]);
  return <primitive object={group} />;
}
