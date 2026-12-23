/**
 * The Raven · the galley (Voyage 2).
 *
 * Through the hatch from your cabin: a small ship's kitchen in the same dark
 * plate and amber light. A counter with a sink and a two-ring stove, a kettle,
 * a long shelf that fills up as jobs are done here (Robert's stove lights,
 * Mike's mug, Bob's list jar), Robert's orb by the bread bin, and Bob sitting
 * in the sink because it is there.
 *
 * Same private HUD layer as the cabin; you can walk around it.
 */
import { useRef } from "react"
import { useFrame } from "@react-three/fiber"
import type { Group, PointLight } from "three"
import type { CabinScene } from "../../../lib/raven/boarding"
import { Bob, CrewScreen, Pickable, ShipDoor, type CabinPick } from "./RavenCabin"

const METAL = "#1d1813"
const PLATE = "#2a221a"
const RIB = "#3a2e22"
const AMBER = "#e9a94c"
const STEEL = "#8d8a84"

const BACK_Z = -2.6

/** Where the player can walk: x and z limits for the view. */
export const GALLEY_BOUNDS = { minX: -1.6, maxX: 1.6, minZ: 0.4, maxZ: 3.6 }
export const GALLEY_START: [number, number, number] = [0, 1.7, 3.4]

export function GalleyRoom({ scene, animate, pick }: { scene: CabinScene; animate: boolean; pick: (p: CabinPick) => void }) {
  const has = (id: string) => scene.galleyFinds.includes(id)
  return (
    <group name="raven-galley">
      <color attach="background" args={["#0a0806"]} />
      <ambientLight intensity={0.85} color="#f0d9b5" />
      <hemisphereLight args={["#ffe2b0", "#2a1c10", 0.55]} />
      <pointLight position={[0, 2.6, 0]} intensity={8} distance={9} decay={1.6} color="#ffd9a0" />
      <Shell />
      <Pickable onPick={() => pick({ kind: "look", target: "galley" })}>
        <Counter />
        <Stove lit={has("q-galley-cook")} animate={animate} />
        <Shelf mug={has("q-galley-drink")} jar={has("q-galley-list")} />
        <Orb animate={animate} />
      </Pickable>
      <Pickable onPick={() => pick({ kind: "talk", crew: "bob" })}>
        <group position={[-0.85, 0.86, BACK_Z + 0.4]}>
          <Bob animate={animate} />
        </group>
      </Pickable>
      <Pickable onPick={() => pick({ kind: "talk", crew: "robert" })}>
        <CrewScreen who="Robert" clipKey="galley" animate={animate} position={[-1.05, 2.4, BACK_Z + 0.05]} />
      </Pickable>
      <Pickable onPick={() => pick({ kind: "talk", crew: "mike" })}>
        <CrewScreen who="Mike" clipKey="galley" animate={animate} position={[1.05, 2.4, BACK_Z + 0.05]} />
      </Pickable>
      <Pickable onPick={() => pick({ kind: "room", room: "cabin" })}>
        {/* Angled towards the player so it is in view from where you walk in */}
        <ShipDoor position={[-1.8, 0, -1.1]} rotationY={0.87} sign="CABIN" />
      </Pickable>
    </group>
  )
}

function Shell() {
  return (
    <group name="galley-shell">
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, 0.6]}>
        <planeGeometry args={[4.6, 7]} />
        <meshStandardMaterial color="#2a2018" roughness={0.85} />
      </mesh>
      {/* Checker tiles down the middle, a galley tradition */}
      {Array.from({ length: 24 }, (_, i) => (
        <mesh key={i} rotation-x={-Math.PI / 2} position={[-0.75 + (i % 4) * 0.5, 0.003, -1.6 + Math.floor(i / 4) * 0.5]}>
          <planeGeometry args={[0.48, 0.48]} />
          <meshStandardMaterial color={(i + Math.floor(i / 4)) % 2 ? "#3a2f24" : "#4a3d2e"} roughness={0.8} />
        </mesh>
      ))}
      <mesh position={[0, 1.6, 0.6]}>
        <boxGeometry args={[4.6, 3.3, 7]} />
        <meshStandardMaterial color={METAL} side={1} metalness={0.4} roughness={0.7} />
      </mesh>
      <mesh position={[0, 1.6, BACK_Z - 0.01]}>
        <planeGeometry args={[4.6, 3.3]} />
        <meshStandardMaterial color={METAL} metalness={0.45} roughness={0.6} />
      </mesh>
      {Array.from({ length: 5 }, (_, i) => (
        <mesh key={i} position={[-1.85 + i * 0.92, 2.2, BACK_Z]} rotation-z={0.04}>
          <planeGeometry args={[0.95, 1.6]} />
          <meshStandardMaterial color={i % 2 ? PLATE : "#241d16"} metalness={0.5} roughness={0.55} />
        </mesh>
      ))}
      {[-1.4, 0.4, 2.2].map((z) => (
        <mesh key={z} position={[0, 0.9, z]} scale={[1, 0.8, 1]}>
          <torusGeometry args={[2.25, 0.07, 6, 40, Math.PI]} />
          <meshStandardMaterial color={RIB} metalness={0.6} roughness={0.4} />
        </mesh>
      ))}
      <mesh position={[0, 2.9, BACK_Z + 0.02]}>
        <planeGeometry args={[4.4, 0.04]} />
        <meshBasicMaterial color={AMBER} toneMapped={false} />
      </mesh>
    </group>
  )
}

/** The counter along the back wall, with the sink at the left end. */
function Counter() {
  return (
    <group position={[0, 0, BACK_Z + 0.35]} name="counter">
      <mesh position={[0, 0.42, 0]}>
        <boxGeometry args={[3.8, 0.84, 0.7]} />
        <meshStandardMaterial color="#2b231b" metalness={0.5} roughness={0.5} />
      </mesh>
      <mesh position={[0, 0.86, 0]}>
        <boxGeometry args={[3.9, 0.05, 0.76]} />
        <meshStandardMaterial color="#5a4a38" roughness={0.6} />
      </mesh>
      {/* Cupboard doors and amber handles */}
      {[-1.4, -0.47, 0.47, 1.4].map((x) => (
        <group key={x}>
          <mesh position={[x, 0.42, 0.355]}>
            <planeGeometry args={[0.86, 0.7]} />
            <meshStandardMaterial color="#332a20" metalness={0.45} roughness={0.55} />
          </mesh>
          <mesh position={[x + 0.3, 0.6, 0.37]}>
            <boxGeometry args={[0.03, 0.18, 0.02]} />
            <meshStandardMaterial color={AMBER} metalness={0.8} roughness={0.3} />
          </mesh>
        </group>
      ))}
      {/* Sink */}
      <mesh position={[-0.85, 0.885, 0]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[0.7, 0.45]} />
        <meshStandardMaterial color={STEEL} metalness={0.8} roughness={0.3} />
      </mesh>
      <mesh position={[-0.85, 1.05, -0.28]}>
        <cylinderGeometry args={[0.02, 0.02, 0.3, 6]} />
        <meshStandardMaterial color={STEEL} metalness={0.8} roughness={0.3} />
      </mesh>
      {/* Bread bin */}
      <mesh position={[1.55, 1.0, -0.05]}>
        <boxGeometry args={[0.4, 0.24, 0.3]} />
        <meshStandardMaterial color="#6b4a2a" roughness={0.8} />
      </mesh>
    </group>
  )
}

/** Two rings and a kettle. Robert's job lights a ring for good. */
function Stove({ lit, animate }: { lit: boolean; animate: boolean }) {
  const flame = useRef<Group>(null)
  const glow = useRef<PointLight>(null)
  useFrame(({ clock }) => {
    if (!lit || !animate) return
    const t = clock.getElapsedTime()
    if (flame.current) flame.current.scale.y = 1 + Math.sin(t * 9) * 0.2
    if (glow.current) glow.current.intensity = 1.6 + Math.sin(t * 11) * 0.3
  })
  return (
    <group position={[0.35, 0.89, BACK_Z + 0.35]} name="stove" userData={{ lit }}>
      <mesh position={[0, 0.02, 0]}>
        <boxGeometry args={[0.9, 0.04, 0.6]} />
        <meshStandardMaterial color="#151210" metalness={0.6} roughness={0.5} />
      </mesh>
      {[-0.22, 0.22].map((x, i) => (
        <mesh key={x} position={[x, 0.045, 0]} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[0.08, 0.12, 20]} />
          {lit && i === 0 ? <meshBasicMaterial color="#4aa8ff" toneMapped={false} /> : <meshStandardMaterial color="#2a2522" />}
        </mesh>
      ))}
      {lit && (
        <group ref={flame} position={[-0.22, 0.05, 0]}>
          {Array.from({ length: 8 }, (_, i) => (
            <mesh key={i} position={[Math.cos((i / 8) * Math.PI * 2) * 0.1, 0.03, Math.sin((i / 8) * Math.PI * 2) * 0.1]}>
              <coneGeometry args={[0.015, 0.06, 5]} />
              <meshBasicMaterial color="#7cc4ff" toneMapped={false} />
            </mesh>
          ))}
          <pointLight ref={glow} position={[0, 0.2, 0.1]} intensity={1.6} distance={1.5} color="#7cc4ff" />
        </group>
      )}
      {/* The kettle, on the right ring */}
      <group position={[0.22, 0.05, 0]}>
        <mesh position={[0, 0.11, 0]}>
          <cylinderGeometry args={[0.1, 0.13, 0.2, 16]} />
          <meshStandardMaterial color="#b0442c" metalness={0.4} roughness={0.4} />
        </mesh>
        <mesh position={[0.13, 0.15, 0]} rotation-z={-0.9}>
          <cylinderGeometry args={[0.015, 0.025, 0.14, 6]} />
          <meshStandardMaterial color="#b0442c" metalness={0.4} roughness={0.4} />
        </mesh>
        <mesh position={[0, 0.26, 0]} rotation-x={Math.PI / 2}>
          <torusGeometry args={[0.07, 0.012, 6, 14, Math.PI]} />
          <meshStandardMaterial color="#1a1410" />
        </mesh>
      </group>
    </group>
  )
}

/** The long shelf: tins from the start, then whatever the jobs here bring. */
function Shelf({ mug, jar }: { mug: boolean; jar: boolean }) {
  return (
    <group position={[0, 1.75, BACK_Z + 0.15]} name="shelf" userData={{ mug, jar }}>
      <mesh>
        <boxGeometry args={[3.4, 0.05, 0.28]} />
        <meshStandardMaterial color="#5a4a38" roughness={0.7} />
      </mesh>
      {[-1.4, -1.15].map((x, i) => (
        <mesh key={x} position={[x, 0.13, 0]}>
          <cylinderGeometry args={[0.08, 0.08, 0.22, 12]} />
          <meshStandardMaterial color={i ? "#7a6a3a" : "#3f5a6a"} metalness={0.5} roughness={0.4} />
        </mesh>
      ))}
      {mug && (
        <group position={[0.1, 0.1, 0]} name="mug">
          <mesh>
            <cylinderGeometry args={[0.07, 0.06, 0.15, 14]} />
            <meshStandardMaterial color="#e8dcc0" roughness={0.5} />
          </mesh>
          <mesh position={[0.08, 0, 0]} rotation-x={Math.PI / 2}>
            <torusGeometry args={[0.04, 0.012, 6, 12]} />
            <meshStandardMaterial color="#e8dcc0" roughness={0.5} />
          </mesh>
        </group>
      )}
      {jar && (
        <group position={[0.9, 0.14, 0]} name="list-jar">
          <mesh>
            <cylinderGeometry args={[0.09, 0.09, 0.24, 14]} />
            <meshStandardMaterial color="#cfe3e0" transparent opacity={0.45} roughness={0.1} />
          </mesh>
          <mesh position={[0, -0.02, 0]} rotation-z={0.2}>
            <boxGeometry args={[0.1, 0.16, 0.005]} />
            <meshStandardMaterial color="#efe6cf" />
          </mesh>
          <mesh position={[0, 0.13, 0]}>
            <cylinderGeometry args={[0.095, 0.095, 0.03, 14]} />
            <meshStandardMaterial color={AMBER} metalness={0.7} roughness={0.3} />
          </mesh>
        </group>
      )}
    </group>
  )
}

/** Robert's orb, by the bread bin. It shows the galley, mostly. */
function Orb({ animate }: { animate: boolean }) {
  const ref = useRef<Group>(null)
  useFrame(({ clock }) => {
    if (ref.current && animate) ref.current.position.y = 1.22 + Math.sin(clock.getElapsedTime() * 1.3) * 0.02
  })
  return (
    <group ref={ref} position={[1.15, 1.22, BACK_Z + 0.35]} name="orb">
      <mesh>
        <sphereGeometry args={[0.12, 20, 16]} />
        <meshStandardMaterial color="#8a6ad8" emissive="#6a3fd0" emissiveIntensity={0.7} transparent opacity={0.85} roughness={0.1} />
      </mesh>
      <pointLight intensity={0.8} distance={1.4} color="#a88aff" />
    </group>
  )
}
