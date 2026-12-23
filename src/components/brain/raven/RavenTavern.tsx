/**
 * The Raven · stand-in tavern (Voyage 2, “Under the floorboard”).
 *
 * The Green Cat & Red Dragon already exists in Swarm Space. This repository
 * cannot touch it, so this room stands in for it in the same private HUD layer
 * as the cabin: nothing here is replicated, and the player's public body is
 * never moved. When The Raven moves into the Brain, this room is replaced by
 * the real venue and the floorboard, crew and clues are placed there.
 *
 * Look: after `tavern-hearth.webp` in the art pack. Timber floor and beams, a
 * stone hearth with a roaring fire and a dragon skull above it, round tables,
 * the bar. The third board from the hearth warms as clues are found and comes
 * up at the finale, with the brass key in the gap.
 *
 * The first room you can walk around: arrows, WASD or the on-screen pad move
 * the view (see `WalkCamera` in RavenCabin.tsx).
 */
import { useRef } from "react"
import { useFrame } from "@react-three/fiber"
import type { Group, Mesh, MeshStandardMaterial, PointLight } from "three"
import type { CabinScene } from "../../../lib/raven/boarding"
import { Bob, CrewScreen, DoorSign, EpisodeScreen, Pickable, PawTrail, type CabinPick } from "./RavenCabin"

const WOOD = "#5a3a22"
const WOOD_DARK = "#3a2414"
const PLANK = ["#6b4528", "#5e3c22", "#73492a", "#61401f"]
const STONE = "#6d655c"

/** Rows of floorboards from the hearth wall towards the door; the third is the one. */
const BOARD_DEPTH = 0.45
const HEARTH_Z = -3
export const FLOORBOARD_Z = HEARTH_Z + BOARD_DEPTH * 2.5

/** Where the player can walk: x and z limits for the view. */
export const TAVERN_BOUNDS = { minX: -2.6, maxX: 2.2, minZ: -0.8, maxZ: 5.2 }
export const TAVERN_START: [number, number, number] = [0, 1.7, 4.6]

export function TavernRoom({ scene, animate, pick }: { scene: CabinScene; animate: boolean; pick: (p: CabinPick) => void }) {
  return (
    <group name="raven-tavern">
      <color attach="background" args={["#120a05"]} />
      <ambientLight intensity={0.7} color="#ffd9a8" />
      <hemisphereLight args={["#ffcf8a", "#2a1408", 0.55]} />
      <pointLight position={[0, 2.8, 1.5]} intensity={6} distance={12} decay={1.5} color="#ffcf8a" />
      <Walls />
      <Floor clues={scene.tavernClues} lifted={scene.floorboardLifted} animate={animate} pick={pick} />
      <Pickable onPick={() => pick({ kind: "look", target: "hearth" })}>
        <Hearth animate={animate} />
      </Pickable>
      <Table position={[-1.9, 0, 1.2]} />
      <Table position={[1.2, 0, 2.8]} />
      <Bar />
      <Pickable onPick={() => pick({ kind: "talk", crew: "bob" })}>
        {/* On a table until the clues start; then sitting by the third board, which is warm. */}
        <group position={scene.tavernClues ? [0.95, 0.01, FLOORBOARD_Z + 0.15] : [-1.75, 0.79, 1.2]}>
          <Bob animate={animate} />
        </group>
      </Pickable>
      {/* The crew, on screens until they have 3D models */}
      <Pickable onPick={() => pick({ kind: "talk", crew: "mike" })}>
        <CrewScreen who="Mike" clipKey="tavern" animate={animate} position={[-1.5, 1.45, -2.2]} rotationY={0.35} />
      </Pickable>
      <Pickable onPick={() => pick({ kind: "talk", crew: "robert" })}>
        <CrewScreen who="Robert" clipKey="tavern" animate={animate} position={[1.75, 1.45, -2.2]} rotationY={-0.35} />
      </Pickable>
      <Pickable onPick={() => pick({ kind: "talk", crew: "edworthy" })}>
        <CrewScreen who="Lord Edworthy" clipKey="tavern" animate={animate} position={[3.2, 1.75, 0.9]} rotationY={-Math.PI / 2 + 0.6} />
      </Pickable>
      {/* The tavern's own screen: one click fills the window with an episode */}
      <Pickable onPick={() => pick({ kind: "look", target: "tavernScreen" })}>
        <EpisodeScreen position={[-3.1, 1.75, -0.6]} rotationY={Math.PI / 2 - 0.6} scale={0.85} />
      </Pickable>
      {/* Bob's paw prints from the door, which leads back to the control room */}
      <PawTrail from={[-2.2, 0.014, -1.6]} to={[0.2, 0.014, FLOORBOARD_Z + 0.5]} colour="#5fe08a" glow />
      <Pickable onPick={() => pick({ kind: "room", room: "bridge" })}>
        <Door />
      </Pickable>
    </group>
  )
}

function Walls() {
  return (
    <group name="tavern-walls">
      {/* Enclosure so nothing of the village shows through */}
      <mesh position={[0, 1.7, 1.5]}>
        <boxGeometry args={[7, 3.6, 9.2]} />
        <meshStandardMaterial color={WOOD_DARK} side={1} roughness={0.9} />
      </mesh>
      {/* Timber wall boards */}
      {Array.from({ length: 14 }, (_, i) => (
        <mesh key={i} position={[-3.25 + i * 0.5, 1.7, HEARTH_Z - 0.01]}>
          <planeGeometry args={[0.48, 3.6]} />
          <meshStandardMaterial color={i % 2 ? "#4a2e19" : "#43291a"} roughness={0.9} />
        </mesh>
      ))}
      {/* Beams overhead */}
      {[-2, 0, 2, 4].map((z) => (
        <mesh key={z} position={[0, 3.25, z]}>
          <boxGeometry args={[7, 0.22, 0.22]} />
          <meshStandardMaterial color={WOOD_DARK} roughness={0.9} />
        </mesh>
      ))}
      {/* Lanterns */}
      {[-2, 2].map((x) => (
        <group key={x} position={[x, 2.75, 0.5]}>
          <mesh>
            <boxGeometry args={[0.16, 0.24, 0.16]} />
            <meshBasicMaterial color="#ffc56a" toneMapped={false} />
          </mesh>
          <pointLight intensity={2.5} distance={5} decay={1.6} color="#ffc56a" />
        </group>
      ))}
    </group>
  )
}

function Floor({ clues, lifted, animate, pick }: { clues: number; lifted: boolean; animate: boolean; pick: (p: CabinPick) => void }) {
  const rows = 19
  const board = useRef<Group>(null)
  const glow = useRef<MeshStandardMaterial>(null)
  const key = useRef<Mesh>(null)
  // The board comes up on a hinge at its near edge, tilting towards you; with motion off it is simply up.
  useFrame(({ clock }, dt) => {
    const g = board.current
    if (g) {
      const target = lifted ? 1.15 : 0
      g.rotation.x = animate ? g.rotation.x + (target - g.rotation.x) * (1 - Math.exp(-2 * dt)) : target
    }
    if (glow.current) glow.current.emissiveIntensity = clues && !lifted ? 0.12 * Math.min(clues, 3) + (animate ? Math.sin(clock.getElapsedTime() * 2) * 0.05 : 0) : 0
    if (key.current && animate) key.current.rotation.y = clock.getElapsedTime() * 1.2
  })
  return (
    <group name="tavern-floor">
      {Array.from({ length: rows }, (_, i) => {
        const z = HEARTH_Z + BOARD_DEPTH * (i + 0.5)
        if (i === 2) return null
        return (
          <mesh key={i} rotation-x={-Math.PI / 2} position={[0, 0, z]}>
            <planeGeometry args={[7, BOARD_DEPTH - 0.02]} />
            <meshStandardMaterial color={PLANK[i % PLANK.length]} roughness={0.85} />
          </mesh>
        )
      })}
      {/* The third board from the hearth */}
      <Pickable onPick={() => pick({ kind: "look", target: "floorboard" })}>
        <group position={[0, 0.01, FLOORBOARD_Z + BOARD_DEPTH / 2]}>
          <group ref={board} name="floorboard">
            <mesh rotation-x={-Math.PI / 2} position={[0, 0, -BOARD_DEPTH / 2]}>
              <planeGeometry args={[1.6, BOARD_DEPTH - 0.02]} />
              <meshStandardMaterial ref={glow} color="#7a4e2c" emissive="#ffb347" emissiveIntensity={0} roughness={0.8} side={2} />
            </mesh>
          </group>
        </group>
        {/* The rest of the row either side of the loose board */}
        {[-2.2, 2.2].map((x) => (
          <mesh key={x} rotation-x={-Math.PI / 2} position={[x, 0, FLOORBOARD_Z]}>
            <planeGeometry args={[2.6, BOARD_DEPTH - 0.02]} />
            <meshStandardMaterial color={PLANK[2]} roughness={0.85} />
          </mesh>
        ))}
        {/* The gap under it, and the brass key once it's up */}
        <mesh rotation-x={-Math.PI / 2} position={[0, -0.005, FLOORBOARD_Z]}>
          <planeGeometry args={[1.6, BOARD_DEPTH - 0.02]} />
          <meshBasicMaterial color="#0d0704" />
        </mesh>
        {lifted && (
          <group position={[0, 0.05, FLOORBOARD_Z]} name="brass-key">
            <mesh ref={key}>
              <torusGeometry args={[0.05, 0.015, 8, 16]} />
              <meshStandardMaterial color="#d9a84a" metalness={0.9} roughness={0.25} emissive="#ffb347" emissiveIntensity={0.4} />
            </mesh>
            <mesh position={[0.11, 0, 0]} rotation-z={Math.PI / 2}>
              <cylinderGeometry args={[0.012, 0.012, 0.14, 6]} />
              <meshStandardMaterial color="#d9a84a" metalness={0.9} roughness={0.25} />
            </mesh>
            <mesh position={[-0.05, 0.03, 0.1]} rotation-x={-Math.PI / 2}>
              <planeGeometry args={[0.18, 0.12]} />
              <meshStandardMaterial color="#efe6cf" />
            </mesh>
          </group>
        )}
      </Pickable>
    </group>
  )
}

/** Stone hearth with a fire that flickers when motion is on, and the dragon skull above. */
function Hearth({ animate }: { animate: boolean }) {
  const light = useRef<PointLight>(null)
  const flames = useRef<Group>(null)
  useFrame(({ clock }) => {
    if (!animate) return
    const t = clock.getElapsedTime()
    if (light.current) light.current.intensity = 9 + Math.sin(t * 7) * 1.2 + Math.sin(t * 13) * 0.8
    flames.current?.children.forEach((c, i) => {
      c.scale.y = 1 + Math.sin(t * (5 + i) + i) * 0.18
    })
  })
  return (
    <group position={[0, 0, HEARTH_Z + 0.3]} name="hearth">
      <mesh position={[0, 0.85, 0]}>
        <boxGeometry args={[2.4, 1.7, 0.6]} />
        <meshStandardMaterial color={STONE} roughness={1} />
      </mesh>
      {/* Stones */}
      {Array.from({ length: 10 }, (_, i) => (
        <mesh key={i} position={[-1.05 + (i % 5) * 0.52, 0.3 + Math.floor(i / 5) * 1.15, 0.31]}>
          <boxGeometry args={[0.42, 0.22, 0.02]} />
          <meshStandardMaterial color={i % 2 ? "#7b7268" : "#5d564e"} roughness={1} />
        </mesh>
      ))}
      <mesh position={[0, 0.55, 0.31]}>
        <planeGeometry args={[1.3, 0.85]} />
        <meshBasicMaterial color="#140804" />
      </mesh>
      <group ref={flames} position={[0, 0.2, 0.25]}>
        {[-0.3, 0, 0.3].map((x, i) => (
          <mesh key={x} position={[x, 0.22, 0]}>
            <coneGeometry args={[0.16 - i * 0.02, 0.5 + (i === 1 ? 0.15 : 0), 8]} />
            <meshBasicMaterial color={i === 1 ? "#ffd36a" : "#ff7a2a"} toneMapped={false} />
          </mesh>
        ))}
      </group>
      <pointLight ref={light} position={[0, 0.6, 0.9]} intensity={9} distance={6} decay={1.4} color="#ff9a3a" />
      {/* Mantel */}
      <mesh position={[0, 1.75, 0.1]}>
        <boxGeometry args={[2.7, 0.14, 0.75]} />
        <meshStandardMaterial color={WOOD} roughness={0.8} />
      </mesh>
      <DragonSkull />
    </group>
  )
}

function DragonSkull() {
  const bone = "#e8dcc0"
  return (
    <group position={[0, 2.35, 0.1]} name="dragon-skull">
      <mesh scale={[1.2, 0.8, 1]}>
        <sphereGeometry args={[0.32, 18, 14]} />
        <meshStandardMaterial color={bone} roughness={0.9} />
      </mesh>
      <mesh position={[0, -0.16, 0.5]} rotation-x={Math.PI / 2} scale={[1, 1, 0.6]}>
        <coneGeometry args={[0.22, 0.8, 8]} />
        <meshStandardMaterial color={bone} roughness={0.9} />
      </mesh>
      {[-1, 1].map((s) => (
        <group key={s}>
          <mesh position={[s * 0.16, 0.06, 0.24]}>
            <sphereGeometry args={[0.07, 10, 8]} />
            <meshBasicMaterial color="#1a0c05" />
          </mesh>
          <mesh position={[s * 0.26, 0.24, -0.2]} rotation={[-0.9, 0, -s * 0.35]}>
            <coneGeometry args={[0.06, 0.55, 8]} />
            <meshStandardMaterial color="#cdbf9f" roughness={0.9} />
          </mesh>
        </group>
      ))}
    </group>
  )
}

function Table({ position }: { position: [number, number, number] }) {
  return (
    <group position={position}>
      <mesh position={[0, 0.75, 0]}>
        <cylinderGeometry args={[0.6, 0.6, 0.08, 20]} />
        <meshStandardMaterial color={WOOD} roughness={0.8} />
      </mesh>
      <mesh position={[0, 0.37, 0]}>
        <cylinderGeometry args={[0.08, 0.12, 0.74, 8]} />
        <meshStandardMaterial color={WOOD_DARK} roughness={0.9} />
      </mesh>
      {[0, 2.1, 4.2].map((a) => (
        <mesh key={a} position={[Math.cos(a) * 0.85, 0.24, Math.sin(a) * 0.85]}>
          <cylinderGeometry args={[0.18, 0.18, 0.48, 10]} />
          <meshStandardMaterial color={WOOD_DARK} roughness={0.9} />
        </mesh>
      ))}
      <mesh position={[0.2, 0.86, 0.1]}>
        <cylinderGeometry args={[0.06, 0.05, 0.14, 10]} />
        <meshStandardMaterial color="#a8a29a" metalness={0.6} roughness={0.4} />
      </mesh>
    </group>
  )
}

function Bar() {
  return (
    <group position={[2.95, 0, -0.3]} name="bar">
      <mesh position={[0, 0.55, 0]}>
        <boxGeometry args={[0.7, 1.1, 2.6]} />
        <meshStandardMaterial color={WOOD} roughness={0.8} />
      </mesh>
      <mesh position={[0, 1.12, 0]}>
        <boxGeometry args={[0.85, 0.06, 2.75]} />
        <meshStandardMaterial color={WOOD_DARK} roughness={0.6} />
      </mesh>
      {[-0.9, -0.5, 0.3, 0.8].map((z, i) => (
        <mesh key={z} position={[0.1, 1.27, z]}>
          <cylinderGeometry args={[0.05, 0.06, 0.24, 8]} />
          <meshStandardMaterial color={["#3f7a3a", "#7a2a1f", "#c99a3a", "#2a4f7a"][i]} roughness={0.3} />
        </mesh>
      ))}
    </group>
  )
}

/** The way back to The Raven's control room, angled in the far left corner so it is in view from where you walk in, with a green lamp over it. */
function Door() {
  return (
    <group position={[-2.5, 0, -2.1]} rotation-y={0.7} name="tavern-door">
      <mesh position={[0, 1.05, 0]}>
        <boxGeometry args={[1.0, 2.1, 0.08]} />
        <meshStandardMaterial color="#2f1d10" roughness={0.9} />
      </mesh>
      <mesh position={[0.32, 1.0, 0.06]}>
        <sphereGeometry args={[0.05, 8, 6]} />
        <meshStandardMaterial color="#d9a84a" metalness={0.8} roughness={0.3} />
      </mesh>
      <DoorSign text="CONTROL ROOM" position={[0, 1.7, 0.06]} />
      <mesh position={[0, 2.3, 0.08]}>
        <sphereGeometry args={[0.08, 10, 8]} />
        <meshBasicMaterial color="#5fe08a" toneMapped={false} />
      </mesh>
      <pointLight position={[0, 2.2, 0.5]} intensity={1.2} distance={3} color="#5fe08a" />
    </group>
  )
}
