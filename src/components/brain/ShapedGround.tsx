/**
 * ShapedGround — the land settlers reshaped on one world (`lib/world/terraform.ts`).
 *
 * The world's own mesh leaves out the cells with such land in them, and each is
 * drawn here instead with the fine triangles the physics stands on
 * (`Globe.fineHalf`), in the same material. Only the cells that changed are
 * made again.
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { onGroundReshaped, type Globe } from '@/lib/brain/globe';
import { fineCellGeometry, leaveOutCells } from '@/lib/brain/globeGeometry';
import { hydrateShapes } from '@/lib/world/terraform';

export function ShapedGround({ globe, ground, material }: { globe: Globe; ground: THREE.BufferGeometry; material: THREE.Material }) {
  const group = useMemo(() => new THREE.Group(), []);
  useEffect(() => {
    const drawn = new Map<number, { stamp: unknown; mesh: THREE.Mesh }>();
    const drop = (cell: number) => {
      const d = drawn.get(cell);
      if (!d) return;
      group.remove(d.mesh);
      d.mesh.geometry.dispose();
      drawn.delete(cell);
    };
    const redraw = () => {
      const now = new Set(globe.reshaped());
      for (const cell of [...drawn.keys()]) if (!now.has(cell)) drop(cell);
      for (const cell of now) {
        // The list of corners is made anew whenever the cell changes.
        const stamp = globe.fineHalf(cell, 0);
        if (drawn.get(cell)?.stamp === stamp) continue;
        drop(cell);
        const mesh = new THREE.Mesh(fineCellGeometry(globe, cell, ground), material);
        drawn.set(cell, { stamp, mesh });
        group.add(mesh);
      }
      leaveOutCells(ground, globe, now);
    };
    hydrateShapes();
    redraw();
    // A whole world's land can arrive in many small records: draw them once a frame.
    let frame = 0;
    const stop = onGroundReshaped(() => { frame ||= requestAnimationFrame(() => { frame = 0; redraw(); }); });
    return () => {
      stop();
      cancelAnimationFrame(frame);
      for (const cell of [...drawn.keys()]) drop(cell);
    };
  }, [globe, ground, material, group]);
  return <primitive object={group} />;
}
