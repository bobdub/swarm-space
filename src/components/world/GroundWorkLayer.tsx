/**
 * GroundWorkLayer — off the Earth, with a shovel or a pick in hand, a line round
 * the block the next swing works: green on your own land, red where the ground
 * can't be reshaped (the swing says why).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getEarthPose } from '@/lib/brain/earth';
import { ravenOn } from '@/lib/brain/groundMap';
import { getHeldTool, subscribeHeldTool } from '@/lib/world/heldToolStore';
import { gridToWorldPoint } from '@/lib/world/landGrid';
import { PLOT_CELL } from '@/lib/world/landPlots';
import { groundAheadOffEarth, mayReshape, setRavenOver, type Block } from '@/lib/world/terraformActions';
import { toolVerbFor } from '@/lib/world/toolActions';

setRavenOver((world) => (world === 'earth' ? null : ravenOn(world)));

/** Points along each side, so the line follows the ground. */
const ALONG = 6;
const SIDES = [[0, 0, 1, 0], [1, 0, 0, 1], [1, 1, -1, 0], [0, 1, 0, -1]] as const;
const LOOK_EVERY_S = 0.2;

const digs = (prefabId?: string) => !!prefabId && ['dig', 'mine'].includes(toolVerbFor(prefabId));

export function GroundWorkLayer({ selfId }: { selfId?: string }) {
  const [active, setActive] = useState(() => digs(getHeldTool()?.prefabId));
  useEffect(() => subscribeHeldTool((h) => setActive(digs(h?.prefabId))), []);
  return active && selfId ? <Aim selfId={selfId} /> : null;
}

function Aim({ selfId }: { selfId: string }) {
  const line = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SIDES.length * ALONG + 1) * 3), 3));
    const l = new THREE.Line(g, new THREE.LineBasicMaterial({ transparent: true, opacity: 0.95, depthTest: false }));
    l.frustumCulled = false;
    l.renderOrder = 9;
    l.visible = false;
    return l;
  }, []);
  useEffect(() => () => { line.geometry.dispose(); (line.material as THREE.Material).dispose(); }, [line]);
  const aim = useRef<{ at: number; block: Block | null }>({ at: -Infinity, block: null });

  useFrame(({ clock }) => {
    if (clock.elapsedTime - aim.current.at > LOOK_EVERY_S) {
      const block = groundAheadOffEarth(selfId)?.ahead ?? null;
      aim.current = { at: clock.elapsedTime, block };
      if (block) (line.material as THREE.LineBasicMaterial).color.set(mayReshape(block, selfId).ok ? '#22c55e' : '#ef4444');
    }
    const { block } = aim.current;
    line.visible = !!block;
    if (!block) return;
    // Worked out each frame: the world turns under the scene.
    const pose = getEarthPose();
    const at = line.geometry.getAttribute('position') as THREE.BufferAttribute;
    let i = 0;
    const put = (x: number, z: number) => at.setXYZ(i++, ...gridToWorldPoint((block.cx + x) * PLOT_CELL, (block.cz + z) * PLOT_CELL, 0.06, pose));
    for (const [x, z, dx, dz] of SIDES) for (let k = 0; k < ALONG; k++) put(x + (dx * k) / ALONG, z + (dz * k) / ALONG);
    put(0, 0);
    at.needsUpdate = true;
  });
  return <primitive object={line} />;
}
