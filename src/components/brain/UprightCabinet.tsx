import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { CABINET, type ArcadeSpot } from '@/lib/pub/pubArcade';
import { LOUNGE_FLOOR } from '@/lib/pub/pubLounge';
import { useCanvasTexture } from './canvasTexture';
import { useDemo } from './useDemo';
import type { MachineArt } from './machineArt';

/**
 * UprightCabinet — one of the house's upright machines: a tall classic of the
 * early eighties with coloured edges, a lit sign, a joystick and a coin door.
 * Its art comes from `machineArt.ts`, and its screen plays by itself until
 * somebody steps up, when the prompt opens the game.
 */

const SIDE = 0.045;
const INNER = CABINET.width - SIDE * 2;
/** Looked at from its right: z is forward, y up. The panels stand a little proud of the body between them. */
const PANEL: Array<[number, number]> = [
  [-0.45, 0], [0.32, 0], [0.32, 0.8], [0.45, 0.92], [0.45, 1.0], [0.18, 1.1], [0.05, 1.66], [0.33, 1.7], [0.33, 2.05], [-0.45, 2.05],
];
const BODY: Array<[number, number]> = [
  [-0.44, 0.02], [0.3, 0.02], [0.3, 0.8], [0.42, 0.91], [0.42, 0.97], [0.1, 1.07], [-0.03, 1.67], [0.3, 1.72], [0.3, 2.03], [-0.44, 2.03],
];
const between = (a: [number, number], b: [number, number]) => ({
  z: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, length: Math.hypot(b[0] - a[0], b[1] - a[1]), tilt: -Math.atan2(a[0] - b[0], b[1] - a[1]),
});
const SCREEN = between(BODY[5], BODY[6]);
const DECK = between(BODY[4], BODY[5]);
const APRON = between(BODY[2], BODY[3]);

function extrude(points: Array<[number, number]>, width: number) {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const made = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
  // Drawn along z and pushed along x.
  made.translate(0, 0, -width / 2).rotateY(-Math.PI / 2);
  return made;
}

function Screen({ width, height, demo }: MachineArt['screen']) {
  const texture = useDemo(width, height, demo);
  const tall = SCREEN.length - 0.05;
  return (
    <mesh position={[0, SCREEN.y, SCREEN.z + 0.006]} rotation={[SCREEN.tilt, 0, 0]}>
      <planeGeometry args={[tall * width / height, tall]} />
      <meshBasicMaterial map={texture} toneMapped={false} />
    </mesh>
  );
}

export function UprightCabinet({ spot, art }: { spot: ArcadeSpot; art: MachineArt }) {
  const [panel, body] = useMemo(() => [extrude(PANEL, SIDE), extrude(BODY, INNER)], []);
  useEffect(() => () => { panel.dispose(); body.dispose(); }, [panel, body]);
  const sign = useCanvasTexture(1024, 370, art.sign);
  const front = useCanvasTexture(512, 460, art.front);
  const deck = useCanvasTexture(512, 200, art.deck);
  return (
    <group position={[-spot.r, LOUNGE_FLOOR, spot.f]} rotation={[0, spot.yaw, 0]}>
      {[-1, 1].map((s) => (
        <mesh key={s} geometry={panel} position={[s * (CABINET.width - SIDE) / 2, 0, 0]}>
          {/* The faces, then the edge all round. */}
          <meshStandardMaterial attach="material-0" color={art.body} emissive={art.body} emissiveIntensity={0.35} roughness={0.6} />
          <meshStandardMaterial attach="material-1" color={art.edge} emissive={art.edge} emissiveIntensity={0.6} roughness={0.4} />
        </mesh>
      ))}
      <mesh geometry={body}>
        <meshStandardMaterial color="#0c0a09" emissive="#0c0a09" emissiveIntensity={0.5} roughness={0.35} />
      </mesh>
      <mesh position={[0, 1.875, 0.304]}>
        <planeGeometry args={[INNER, 0.31]} />
        <meshBasicMaterial map={sign} toneMapped={false} />
      </mesh>
      <Screen {...art.screen} />
      <mesh position={[0, 0.41, 0.304]}>
        <planeGeometry args={[INNER, 0.77]} />
        <meshStandardMaterial map={front} emissiveMap={front} emissive="#ffffff" emissiveIntensity={0.55} roughness={0.7} />
      </mesh>
      <mesh position={[0, APRON.y, APRON.z + 0.004]} rotation={[APRON.tilt, 0, 0]}>
        <planeGeometry args={[INNER, APRON.length]} />
        <meshBasicMaterial color="#0c0a09" />
      </mesh>
      {/* Coin door: two slots that glow, and a lock */}
      <mesh position={[0, 0.5, 0.31]}>
        <boxGeometry args={[0.32, 0.28, 0.02]} />
        <meshStandardMaterial color="#1c1917" emissive="#1c1917" emissiveIntensity={0.5} roughness={0.5} />
      </mesh>
      {[-0.07, 0.07].map((x) => (
        <mesh key={x} position={[x, 0.56, 0.322]}>
          <boxGeometry args={[0.06, 0.07, 0.006]} />
          <meshBasicMaterial color="#dc2626" />
        </mesh>
      ))}
      <mesh position={[0.1, 0.44, 0.325]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.018, 0.018, 0.012, 16]} />
        <meshStandardMaterial color="#d4d4d8" emissive="#d4d4d8" emissiveIntensity={0.4} />
      </mesh>
      {/* The controls, on the slope in front of the screen */}
      <group position={[0, DECK.y, DECK.z]} rotation={[DECK.tilt, 0, 0]}>
        <mesh position={[0, 0, 0.004]}>
          <planeGeometry args={[INNER, DECK.length]} />
          <meshBasicMaterial map={deck} />
        </mesh>
        {art.buttons.map(([x, y, color]) => (
          <mesh key={x} position={[x, y, 0.014]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.026, 0.03, 0.028, 18]} />
            <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.45} />
          </mesh>
        ))}
        <mesh position={[0, 0, 0.04]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.009, 0.009, 0.08, 10]} />
          <meshStandardMaterial color="#a1a1aa" emissive="#a1a1aa" emissiveIntensity={0.3} />
        </mesh>
        <mesh position={[0, 0, 0.1]}>
          <sphereGeometry args={[0.038, 18, 14]} />
          <meshStandardMaterial color="#dc2626" emissive="#dc2626" emissiveIntensity={0.45} roughness={0.25} />
        </mesh>
      </group>
    </group>
  );
}
