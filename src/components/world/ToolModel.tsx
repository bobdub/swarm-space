/**
 * ToolModel: the hand tools as what they are: knife, axe, shovel, pick,
 * sickle, Boundary Marker and salt rock. A tool stands on its butt at the
 * origin, working end up +Y and cutting edge towards +X, in metres. One model
 * for the tool in the player's hand (`HeldToolMesh`), on the ground
 * (`UserPlacementsLayer`), being moved (`AssetCaster`) and in a villager's hand (`HeldProps`).
 */
import { useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CORD, WOOD, toolLook, type ToolShape } from '@/components/world/toolLook';

type Part = 'wood' | 'head' | 'cord';
type Pieces = Partial<Record<Part, THREE.BufferGeometry[]>>;

/** Height of each tool as modelled (m). */
export const TOOL_HEIGHT: Record<ToolShape, number> = {
  knife: 0.22, axe: 0.55, shovel: 0.95, pick: 0.7, sickle: 0.45, marker: 0.9, salt: 0.08,
};

function pole(from: number, to: number, bottomR: number, topR: number, sides = 10): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(topR, bottomR, to - from, sides).translate(0, (from + to) / 2, 0);
}

function box(w: number, h: number, d: number, x: number, y: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, 0);
}

/** A flat piece, `thick` at its middle and thinned to an edge all round. */
function blade(outline: THREE.Shape, thick: number, bevel: number): THREE.BufferGeometry {
  const flat = thick * 0.25;
  return new THREE.ExtrudeGeometry(outline, {
    depth: flat,
    bevelEnabled: true,
    bevelThickness: (thick - flat) / 2,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 1,
    curveSegments: 8,
  }).translate(0, 0, -flat / 2);
}

/** Cord wound round a pole of radius `r`, from `from` upwards. */
function winding(from: number, turns: number, r: number): THREE.BufferGeometry[] {
  return Array.from({ length: turns }, (_, i) =>
    new THREE.TorusGeometry(r, 0.004, 5, 14).rotateX(Math.PI / 2).translate(0, from + i * 0.0075, 0));
}

const BUILD: Record<ToolShape, () => Pieces> = {
  knife: () => {
    const s = new THREE.Shape();
    s.moveTo(-0.013, 0.09);
    s.lineTo(0.015, 0.09);
    s.quadraticCurveTo(0.028, 0.16, -0.006, 0.22);
    s.lineTo(-0.013, 0.17);
    s.closePath();
    return {
      wood: [pole(0, 0.1, 0.015, 0.012).scale(1, 1, 0.75)],
      head: [blade(s, 0.012, 0.005)],
      cord: winding(0.078, 4, 0.013),
    };
  },
  axe: () => {
    const s = new THREE.Shape();
    s.moveTo(-0.05, 0.43);
    s.lineTo(-0.05, 0.505);
    s.lineTo(0.05, 0.51);
    s.lineTo(0.135, 0.55);
    s.quadraticCurveTo(0.185, 0.46, 0.135, 0.36);
    s.lineTo(0.05, 0.425);
    s.closePath();
    return {
      wood: [pole(0, 0.54, 0.018, 0.014)],
      head: [blade(s, 0.046, 0.014)],
      cord: [...winding(0.395, 4, 0.017), box(0.012, 0.096, 0.052, -0.02, 0.467), box(0.012, 0.096, 0.052, 0.02, 0.467)],
    };
  },
  shovel: () => {
    const s = new THREE.Shape();
    s.moveTo(-0.075, 0.66);
    s.quadraticCurveTo(-0.11, 0.67, -0.11, 0.71);
    s.lineTo(-0.105, 0.82);
    s.quadraticCurveTo(-0.085, 0.91, 0, 0.95);
    s.quadraticCurveTo(0.085, 0.91, 0.105, 0.82);
    s.lineTo(0.11, 0.71);
    s.quadraticCurveTo(0.11, 0.67, 0.075, 0.66);
    s.closePath();
    return {
      wood: [
        pole(0.01, 0.7, 0.017, 0.015),
        new THREE.CylinderGeometry(0.015, 0.015, 0.13, 10).rotateZ(Math.PI / 2).translate(0, 0.015, 0),
      ],
      // The blade, and the socket that runs up its back.
      head: [blade(s, 0.018, 0.01), pole(0.63, 0.84, 0.023, 0.006)],
      cord: winding(0.6, 4, 0.018),
    };
  },
  pick: () => {
    const s = new THREE.Shape();
    s.moveTo(-0.22, 0.545);
    s.quadraticCurveTo(-0.11, 0.67, 0, 0.675);
    s.quadraticCurveTo(0.11, 0.67, 0.22, 0.545);
    s.quadraticCurveTo(0.1, 0.615, 0, 0.615);
    s.quadraticCurveTo(-0.1, 0.615, -0.22, 0.545);
    return {
      wood: [pole(0, 0.7, 0.016, 0.018)],
      head: [blade(s, 0.05, 0.008)],
      cord: [...winding(0.58, 4, 0.02), box(0.012, 0.07, 0.056, -0.024, 0.643), box(0.012, 0.07, 0.056, 0.024, 0.643)],
    };
  },
  sickle: () => {
    const s = new THREE.Shape();
    s.moveTo(-0.014, 0.15);
    s.bezierCurveTo(-0.13, 0.27, -0.05, 0.45, 0.07, 0.45);
    s.quadraticCurveTo(0.17, 0.44, 0.2, 0.33);
    s.quadraticCurveTo(0.14, 0.4, 0.07, 0.395);
    s.bezierCurveTo(-0.01, 0.385, -0.05, 0.28, 0.014, 0.16);
    s.closePath();
    return {
      wood: [pole(0, 0.17, 0.019, 0.015)],
      head: [blade(s, 0.014, 0.007)],
      cord: winding(0.142, 4, 0.0165),
    };
  },
  marker: () => {
    // A three-cornered pennant, tied at the top of the stake and rippling.
    const cloth = new THREE.BoxGeometry(1, 1, 0.004, 12, 1);
    const at = cloth.getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      const along = at.getX(i) + 0.5;
      at.setXYZ(i,
        0.016 + along * 0.28,
        0.79 + at.getY(i) * 0.17 * (1 - along * 0.96),
        at.getZ(i) + Math.sin(along * 7) * 0.018 * along);
    }
    return {
      wood: [pole(0.1, 0.9, 0.02, 0.018), pole(0, 0.1, 0.002, 0.02)],
      head: [cloth],
      cord: [...winding(0.845, 3, 0.02), ...winding(0.715, 3, 0.02)],
    };
  },
  salt: () => ({ head: [new THREE.IcosahedronGeometry(0.052, 0).scale(1, 0.77, 0.9).translate(0, 0.04, 0)] }),
};

const built = new Map<ToolShape, Partial<Record<Part, THREE.BufferGeometry>>>();

/** Built once for each shape and shared by every such tool, so never disposed. */
export function toolGeometry(shape: ToolShape): Partial<Record<Part, THREE.BufferGeometry>> {
  let geo = built.get(shape);
  if (!geo) {
    geo = {};
    for (const [part, pieces] of Object.entries(BUILD[shape]()) as [Part, THREE.BufferGeometry[]][]) {
      const loose = pieces.map((p) => {
        const g = p.index ? p.toNonIndexed() : p;
        g.clearGroups();
        return g;
      });
      geo[part] = mergeGeometries(loose)!;
      pieces.forEach((p) => p.dispose());
    }
    built.set(shape, geo);
  }
  return geo;
}

interface ToolModelProps {
  prefabId: string;
  /** Below 1 the tool is drawn as a see-through ghost. */
  opacity?: number;
  /** Glow, for the tool that is picked. */
  glow?: number;
}

/** Draws nothing for a prefab `toolLook` has no look for. */
export function ToolModel({ prefabId, opacity = 1, glow = 0 }: ToolModelProps) {
  const look = toolLook(prefabId);
  const shape = look?.shape;
  const geo = useMemo(() => (shape ? toolGeometry(shape) : null), [shape]);
  if (!look || !geo) return null;
  const ghost = opacity < 1;
  const see = { transparent: ghost, opacity, depthWrite: !ghost, emissiveIntensity: glow };
  return (
    // `dispose={null}`: the shapes outlive any one tool.
    <group dispose={null}>
      {geo.wood && (
        <mesh geometry={geo.wood} castShadow receiveShadow>
          <meshStandardMaterial color={WOOD} emissive={WOOD} roughness={0.85} {...see} />
        </mesh>
      )}
      {geo.head && (
        <mesh geometry={geo.head} castShadow receiveShadow>
          <meshStandardMaterial
            color={look.head}
            emissive={look.head}
            flatShading={look.shape !== 'marker'}
            roughness={look.metal ? 0.4 : 0.75}
            metalness={look.metal ? 0.6 : 0.05}
            {...see}
          />
        </mesh>
      )}
      {geo.cord && (
        <mesh geometry={geo.cord} castShadow>
          <meshStandardMaterial color={CORD} emissive={CORD} roughness={1} {...see} />
        </mesh>
      )}
    </group>
  );
}
