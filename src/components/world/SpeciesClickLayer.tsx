/**
 * SpeciesClickLayer — a click or tap on an evolved creature or plant, with any
 * tool in hand, enters its species in the Discovered wiki.
 *
 * It listens beside the ordinary click targets and never stops an event, so
 * what a click does with the held tool stays as it was. Bodies are met by
 * arithmetic on the click ray (`evolvedOnRay`), not by raycasting their meshes.
 */
import { useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import { Raycaster, Vector2 } from 'three';
import { getEarthPose, type Vec3 } from '@/lib/brain/earth';
import { dirToWorld, landUnder } from '@/lib/brain/worldGround';
import { evolvedOnRay } from '@/lib/world/evolvedHarvest';
import { rayHitGround } from '@/lib/world/groundPick';
import { getHeldTool } from '@/lib/world/heldToolStore';
import { clickEvolved } from '@/lib/world/speciesDiscovery';

/** A press that moved further (px) or lasted longer (ms) looked around or held something. */
const MOVED_PX = 8;
const HELD_MS = 600;

export function SpeciesClickLayer() {
  const camera = useThree((s) => s.camera);
  const canvas = useThree((s) => s.gl.domElement);
  useEffect(() => {
    let down: { x: number; y: number; at: number } | null = null;
    const ray = new Raycaster();
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY, at: e.timeStamp }; };
    const onClick = (e: MouseEvent) => {
      const start = down;
      down = null;
      if (!getHeldTool() || !start) return;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVED_PX || e.timeStamp - start.at > HELD_MS) return;
      const box = canvas.getBoundingClientRect();
      ray.setFromCamera(new Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2), camera);
      const { origin: o, direction: d } = ray.ray;
      const pose = getEarthPose();
      const { world, n, r } = landUnder([o.x, o.y, o.z], pose);
      const hit = evolvedOnRay([n[0] * r, n[1] * r, n[2] * r], dirToWorld([d.x, d.y, d.z], world, pose), world);
      if (!hit) return;
      // Not through a hill. What lives in water is seen through its surface.
      const from: Vec3 = [o.x, o.y, o.z];
      if (hit.land && rayHitGround(from, [d.x, d.y, d.z], hit.distance - 0.5, pose, world)) return;
      clickEvolved(hit.body);
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('click', onClick);
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('click', onClick);
    };
  }, [camera, canvas]);
  return null;
}

export default SpeciesClickLayer;
