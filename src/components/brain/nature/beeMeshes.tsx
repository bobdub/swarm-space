/**
 * How bees are drawn: a queen as a small model of her own, and any number of
 * others as five instanced meshes. Both wear what their queen inherited
 * (`evolution/beeLife.ts`); without looks they are the village's first bees.
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { FOUNDER_LOOKS } from '@/lib/brain/evolution/beeLife';
import { ownColor } from '@/lib/brain/evolution/display';
import { T_PATTERN, T_PATTERN_HUE } from '@/lib/brain/evolution/traits';
import type { V3 } from '@/lib/brain/nature/beeFlight';

/** Body mass (morphospace axis) of the first queen: her kind is drawn at size 1. */
const FOUNDER_MASS = 0.033;

/**
 * The dot a queen wears on her back, by generation: beekeepers mark queens
 * in this order of colours, a new one each year.
 */
export const QUEEN_MARKS = ['#ffffff', '#ffe14a', '#e0332c', '#2fa84f', '#2f6fe0'] as const;

function beeColors(looks: readonly number[] = FOUNDER_LOOKS): { coat: THREE.Color; band: THREE.Color } {
  const p = looks[T_PATTERN];
  return {
    coat: ownColor(new THREE.Color(), looks, 0),
    band: new THREE.Color().setHSL(looks[T_PATTERN_HUE], 0.2 + 0.6 * p, 0.05 + 0.6 * p * p),
  };
}

/** Drawn size of a bee of this mass, kept within what reads as a bee. */
const beeSize = (mass = FOUNDER_MASS) => Math.max(0.75, Math.min(1.6, Math.cbrt(mass / FOUNDER_MASS)));

/** A queen, nose along +z: longer than her workers, wings folded, with her generation's dot. */
export function QueenModel({ generation, looks, bodyMass }: { generation: number; looks?: readonly number[]; bodyMass?: number }) {
  const { coat, band } = useMemo(() => beeColors(looks), [looks]);
  return (
    <group scale={beeSize(bodyMass)}>
      <mesh scale={[0.78, 0.78, 1.6]}>
        <sphereGeometry args={[0.11, 10, 8]} />
        <meshStandardMaterial color={coat} emissive={coat} emissiveIntensity={0.35} roughness={0.55} />
      </mesh>
      {[-0.035, 0.05].map((z) => (
        <mesh key={z} position={[0, 0, z]} scale={[1, 1, 0.55]}>
          <torusGeometry args={[0.083, 0.024, 6, 14]} />
          <meshStandardMaterial color={band} roughness={0.9} />
        </mesh>
      ))}
      <mesh position={[0, 0.01, 0.1725]}>
        <sphereGeometry args={[0.065, 8, 6]} />
        <meshStandardMaterial color="#141008" roughness={0.7} />
      </mesh>
      {/* her dot, on a dark ground so that yellow shows on a yellow bee */}
      <mesh position={[0, 0.083, 0.008]} scale={[1, 0.4, 1]}>
        <sphereGeometry args={[0.062, 12, 8]} />
        <meshStandardMaterial color="#141008" roughness={0.9} />
      </mesh>
      <mesh position={[0, 0.103, 0.008]} scale={[1, 0.6, 1]}>
        <sphereGeometry args={[0.04, 12, 8]} />
        <meshStandardMaterial
          color={QUEEN_MARKS[generation % QUEEN_MARKS.length]}
          emissive={QUEEN_MARKS[generation % QUEEN_MARKS.length]}
          emissiveIntensity={0.4}
        />
      </mesh>
      {[1, -1].map((side) => (
        <mesh key={side} position={[side * 0.13, 0.075, 0.02]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.2, 0.11]} />
          <meshStandardMaterial color="#eaf6ff" transparent opacity={0.55} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
      ))}
    </group>
  );
}

/** One worker's parts as plain geometries, nose along +z. */
function beeGeometries() {
  const body = new THREE.SphereGeometry(0.11, 10, 8);
  body.scale(0.78, 0.78, 1.3);
  const stripe = new THREE.TorusGeometry(0.083, 0.024, 6, 14);
  stripe.scale(1, 1, 0.55);
  const head = new THREE.SphereGeometry(0.065, 8, 6);
  head.translate(0, 0.01, 0.15);
  // Left wing, hinged at the origin (the wing root).
  const wing = new THREE.PlaneGeometry(0.2, 0.11);
  wing.rotateX(-Math.PI / 2);
  wing.translate(0.1, 0, 0);
  const pollen = new THREE.SphereGeometry(0.035, 6, 5);
  return { body, stripe, head, wing, pollen };
}

export interface BeeMeshes {
  objects: THREE.InstancedMesh[];
  begin(): void;
  /** Add one bee. `flap` is its wings' angle; past the capacity nothing is added. */
  put(pos: V3, turn: THREE.Euler, flap: number, pollen: boolean): void;
  end(): void;
}

/** Up to `capacity` bees as five instanced meshes: body, stripes, head, wings, pollen. */
export function useBeeMeshes(capacity: number, looks?: readonly number[], bodyMass?: number): BeeMeshes {
  const bees = useMemo<BeeMeshes>(() => {
    const g = beeGeometries();
    const { coat, band } = beeColors(looks);
    const size = beeSize(bodyMass);
    const make = (geo: THREE.BufferGeometry, mat: THREE.Material, count: number) => {
      const m = new THREE.InstancedMesh(geo, mat, count);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.count = 0;
      return m;
    };
    const body = make(g.body, new THREE.MeshStandardMaterial({ color: coat, emissive: coat, emissiveIntensity: 0.22, roughness: 0.55 }), capacity);
    const stripe = make(g.stripe, new THREE.MeshStandardMaterial({ color: band, roughness: 0.9 }), capacity * 2);
    const head = make(g.head, new THREE.MeshStandardMaterial({ color: '#141008', roughness: 0.7 }), capacity);
    const wing = make(g.wing, new THREE.MeshStandardMaterial({ color: '#eaf6ff', transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }), capacity * 2);
    const pollen = make(g.pollen, new THREE.MeshStandardMaterial({ color: '#ffb300', emissive: '#ff9500', emissiveIntensity: 0.3 }), capacity * 2);
    const objects = [body, stripe, head, wing, pollen];

    const bee = new THREE.Matrix4(), local = new THREE.Matrix4(), m = new THREE.Matrix4();
    const q = new THREE.Quaternion(), e = new THREE.Euler();
    const p = new THREE.Vector3(), s = new THREE.Vector3();
    let n = 0;
    let pk = 0;
    return {
      objects,
      begin() { n = 0; pk = 0; },
      put(pos, turn, flap, carries) {
        if (n >= capacity) return;
        bee.compose(p.set(pos[0], pos[1], pos[2]), q.setFromEuler(turn), s.setScalar(size));
        body.setMatrixAt(n, bee);
        head.setMatrixAt(n, bee);
        for (let j = 0; j < 2; j++) {
          local.makeTranslation(0, 0, j === 0 ? -0.035 : 0.05);
          stripe.setMatrixAt(n * 2 + j, m.multiplyMatrices(bee, local));
        }
        // Wings hinge at the body so they flap, not spin; the right one is
        // the left mirrored.
        for (let j = 0; j < 2; j++) {
          const side = j === 0 ? 1 : -1;
          q.setFromEuler(e.set(0, 0, side * (0.25 + flap)));
          local.compose(p.set(side * 0.03, 0.075, 0.02), q, s.set(side, 1, 1));
          wing.setMatrixAt(n * 2 + j, m.multiplyMatrices(bee, local));
        }
        if (carries) {
          for (const side of [-1, 1]) {
            local.makeTranslation(side * 0.07, -0.06, -0.01);
            pollen.setMatrixAt(pk++, m.multiplyMatrices(bee, local));
          }
        }
        n++;
      },
      end() {
        body.count = head.count = n;
        stripe.count = wing.count = n * 2;
        pollen.count = pk;
        for (const o of objects) o.instanceMatrix.needsUpdate = true;
      },
    };
  }, [capacity, looks, bodyMass]);

  useEffect(() => () => {
    for (const o of bees.objects) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
      o.dispose();
    }
  }, [bees]);
  return bees;
}
