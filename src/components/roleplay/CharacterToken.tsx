import { DoubleSide } from 'three';
import type { StyleId } from '@/lib/roleplay/character';
import { STYLES } from '@/lib/roleplay/character';

/**
 * A character's playing piece: a few plain shapes on a coloured base, about
 * one unit tall, standing on y = 0 and facing +z. No textures or shadows, so
 * a full table costs next to nothing to draw.
 */
export function CharacterToken({ style, highlight = false }: { style: StyleId; highlight?: boolean }) {
  const color = STYLES[style].color;
  return (
    <group>
      <mesh position={[0, 0.04, 0]}>
        <cylinderGeometry args={[0.36, 0.42, 0.08, 24]} />
        <meshLambertMaterial color={color} emissive={color} emissiveIntensity={0.45} />
      </mesh>
      {highlight && (
        <mesh position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.48, 0.58, 32]} />
          <meshBasicMaterial color="#ffd166" />
        </mesh>
      )}
      <Figure style={style} color={color} />
    </group>
  );
}

const SKIN = '#f0c9a4';
const DARK = '#1c2033';
const STEEL = '#c3cede';

function Body({ color, top = 0.15, bottom = 0.27 }: { color: string; top?: number; bottom?: number }) {
  return (
    <mesh position={[0, 0.34, 0]}>
      <cylinderGeometry args={[top, bottom, 0.52, 12]} />
      <meshLambertMaterial color={color} />
    </mesh>
  );
}

function Head({ color, size = 0.19 }: { color: string; size?: number }) {
  return (
    <mesh position={[0, 0.74, 0]}>
      <sphereGeometry args={[size, 16, 12]} />
      <meshLambertMaterial color={color} />
    </mesh>
  );
}

function Box({ at, size, color, turn = 0, glow = false }: {
  at: [number, number, number]; size: [number, number, number]; color: string; turn?: number; glow?: boolean;
}) {
  return (
    <mesh position={at} rotation={[0, 0, turn]}>
      <boxGeometry args={size} />
      {glow ? <meshBasicMaterial color={color} /> : <meshLambertMaterial color={color} />}
    </mesh>
  );
}

function Figure({ style, color }: { style: StyleId; color: string }) {
  switch (style) {
    case 'ninja':
      return (
        <>
          <Body color={DARK} />
          <Head color={DARK} />
          <Box at={[0, 0.76, 0.13]} size={[0.26, 0.07, 0.12]} color={SKIN} />
          <Box at={[0, 0.84, 0]} size={[0.4, 0.06, 0.36]} color={color} />
          <Box at={[0, 0.5, -0.2]} size={[0.06, 0.86, 0.05]} color={STEEL} turn={0.7} />
        </>
      );
    case 'pirate':
      return (
        <>
          <Body color="#8c3b2e" />
          <Head color={SKIN} />
          <Box at={[0.08, 0.77, 0.16]} size={[0.11, 0.09, 0.05]} color={DARK} />
          <mesh position={[0, 0.92, 0]}>
            <cylinderGeometry args={[0.16, 0.34, 0.16, 3]} />
            <meshLambertMaterial color={DARK} />
          </mesh>
          <Box at={[0, 0.93, 0.13]} size={[0.1, 0.08, 0.04]} color={color} glow />
          <Box at={[0.32, 0.45, 0.08]} size={[0.05, 0.5, 0.03]} color={STEEL} turn={-0.4} />
        </>
      );
    case 'wizard':
      return (
        <>
          <Body color="#5b43b8" bottom={0.32} />
          <Head color={SKIN} />
          <mesh position={[0, 0.6, 0.13]} rotation={[Math.PI, 0, 0]}>
            <coneGeometry args={[0.12, 0.28, 8]} />
            <meshLambertMaterial color="#f4f4fb" />
          </mesh>
          <mesh position={[0, 0.86, 0]}>
            <cylinderGeometry args={[0.31, 0.31, 0.03, 16]} />
            <meshLambertMaterial color={color} />
          </mesh>
          <mesh position={[0, 1.09, 0]}>
            <coneGeometry args={[0.19, 0.46, 12]} />
            <meshLambertMaterial color={color} />
          </mesh>
          <Box at={[0.34, 0.46, 0.05]} size={[0.04, 0.84, 0.04]} color="#8a5a34" />
          <mesh position={[0.34, 0.93, 0.05]}>
            <octahedronGeometry args={[0.08]} />
            <meshBasicMaterial color="#7df3ff" />
          </mesh>
        </>
      );
    case 'knight':
      return (
        <>
          <Body color={STEEL} top={0.19} />
          <Head color={STEEL} size={0.2} />
          <Box at={[0, 0.76, 0.17]} size={[0.24, 0.05, 0.07]} color={DARK} />
          <Box at={[0, 1, -0.02]} size={[0.06, 0.2, 0.26]} color={color} />
          <Box at={[-0.27, 0.42, 0.14]} size={[0.24, 0.34, 0.05]} color={color} />
          <Box at={[0.32, 0.55, 0.1]} size={[0.05, 0.62, 0.03]} color="#eef4ff" />
          <Box at={[0.32, 0.34, 0.1]} size={[0.18, 0.04, 0.05]} color={color} />
        </>
      );
    case 'hacker':
      return (
        <>
          <Body color="#26314a" />
          <Head color="#26314a" size={0.23} />
          <mesh position={[0, 0.72, 0.08]}>
            <sphereGeometry args={[0.17, 14, 10]} />
            <meshLambertMaterial color="#0b0f1c" />
          </mesh>
          <Box at={[0, 0.75, 0.24]} size={[0.24, 0.06, 0.03]} color={color} glow />
          <Box at={[0, 0.36, 0.36]} size={[0.36, 0.03, 0.2]} color="#4b5878" />
          <Box at={[0, 0.48, 0.45]} size={[0.36, 0.22, 0.02]} color={color} glow />
        </>
      );
    case 'dragonmaster':
      return (
        <>
          <Body color="#7a1f2b" bottom={0.33} />
          <Head color={SKIN} />
          <mesh position={[0, 0.93, 0]}>
            <cylinderGeometry args={[0.2, 0.17, 0.12, 16, 1, true]} />
            <meshLambertMaterial color={color} emissive={color} emissiveIntensity={0.4} side={DoubleSide} />
          </mesh>
          {[0, 1, 2, 3, 4].map((i) => (
            <mesh key={i} position={[Math.sin(i * 1.2566) * 0.19, 1.04, Math.cos(i * 1.2566) * 0.19]}>
              <coneGeometry args={[0.05, 0.14, 4]} />
              <meshLambertMaterial color={color} emissive={color} emissiveIntensity={0.4} />
            </mesh>
          ))}
          {[-1, 1].map((side) => (
            <group key={side} position={[0.14 * side, 0.52, -0.16]} rotation={[0, 0.35 * side, -0.75 * side]}>
              <mesh scale={[1, 1, 0.12]} position={[0, 0.26, 0]}>
                <coneGeometry args={[0.2, 0.62, 3]} />
                <meshLambertMaterial color="#b3303f" />
              </mesh>
            </group>
          ))}
          <Box at={[0, 0.42, 0.24]} size={[0.13, 0.13, 0.04]} color={color} turn={0.785} glow />
        </>
      );
    case 'cat':
      return (
        <>
          <Body color="#f3a5c5" bottom={0.25} />
          <Head color={color} size={0.23} />
          {[-1, 1].map((side) => (
            <group key={side}>
              <mesh position={[0.13 * side, 0.97, 0]}>
                <coneGeometry args={[0.08, 0.18, 4]} />
                <meshLambertMaterial color={color} />
              </mesh>
              <Box at={[0.08 * side, 0.78, 0.2]} size={[0.05, 0.08, 0.04]} color={DARK} />
            </group>
          ))}
          <Box at={[0, 0.71, 0.225]} size={[0.05, 0.035, 0.04]} color="#d6457f" />
          <mesh position={[0.2, 0.32, -0.2]} rotation={[0, 0.6, 0]}>
            <torusGeometry args={[0.18, 0.045, 8, 16, Math.PI * 1.2]} />
            <meshLambertMaterial color={color} />
          </mesh>
        </>
      );
  }
}
