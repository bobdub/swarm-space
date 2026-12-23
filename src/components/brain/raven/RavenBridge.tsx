/**
 * The Raven · the control room (Voyage 2).
 *
 * After `bridge-crew.webp` and `bridge-portal.webp` in the art pack: a wide
 * window onto open space, a long console of amber screens, Captain Otto's
 * chair with its two control sticks, dark plated walls and amber strip light.
 * Against the right wall stands Botty's old sea chest, SAFE stencilled on the
 * lid. The brass key from under the tavern floorboard opens it; inside is the
 * star book.
 *
 * Each control room job done for the first time lights one lamp on the
 * console. Same private HUD layer as the cabin; you can walk around it.
 *
 * Two doors stand either side of the console, angled so both are in view from
 * where you walk in (the camera never turns): CABIN to port, TAVERN to
 * starboard. On the tavern course, Bob's paw prints cross from one to the other.
 */
import { useEffect, useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import { CanvasTexture, SRGBColorSpace, type Group, type Mesh } from "three"
import type { CabinScene } from "../../../lib/raven/boarding"
import { Bob, CrewScreen, PawTrail, Pickable, ShipDoor, type CabinPick } from "./RavenCabin"

const METAL = "#1d1813"
const PLATE = "#2a221a"
const RIB = "#3a2e22"
const AMBER = "#e9a94c"
const BRASS = "#d9a84a"

const WINDOW_Z = -3.4

/** Where the player can walk: x and z limits for the view. */
export const BRIDGE_BOUNDS = { minX: -2.2, maxX: 2.2, minZ: 0.2, maxZ: 5.0 }
export const BRIDGE_START: [number, number, number] = [0, 1.75, 4.9]

/** How far the two doors turn from the back wall towards the player. */
const DOOR_ANGLE = 0.87

export function BridgeRoom({ scene, animate, pick, tavernOpen }: { scene: CabinScene; animate: boolean; pick: (p: CabinPick) => void; tavernOpen: boolean }) {
  const toTavern = () => pick(tavernOpen ? { kind: "room", room: "tavern" } : { kind: "look", target: "tavernDoor" })
  return (
    <group name="raven-bridge">
      <color attach="background" args={["#05040a"]} />
      <ambientLight intensity={1.0} color="#f0d9b5" />
      <hemisphereLight args={["#ffe2b0", "#1a1208", 0.5]} />
      <pointLight position={[0, 2.9, 0.5]} intensity={7} distance={11} decay={1.6} color="#ffd9a0" />
      <Shell />
      <Pickable onPick={() => pick({ kind: "look", target: "bridge" })}>
        <Window animate={animate} />
        <Console lamps={scene.bridgeLamps} animate={animate} />
        <HelmChair />
      </Pickable>
      {scene.sky.length > 0 && (
        <Pickable onPick={() => pick({ kind: "look", target: "sky" })}>
          <OwnSky sky={scene.sky} animate={animate} />
        </Pickable>
      )}
      {/* Captain Otto and Roger on the console screens until they have 3D models */}
      <Pickable onPick={() => pick({ kind: "talk", crew: "otto" })}>
        <CrewScreen who="Captain Otto" clipKey="bridge" animate={animate} position={[-1.55, 1.6, WINDOW_Z + 0.75]} rotationY={0.25} />
      </Pickable>
      <Pickable onPick={() => pick({ kind: "talk", crew: "roger" })}>
        <CrewScreen who="Roger" clipKey="bridge" animate={animate} position={[1.55, 1.6, WINDOW_Z + 0.75]} rotationY={-0.25} />
      </Pickable>
      <Pickable onPick={() => pick({ kind: "talk", crew: "bob" })}>
        {/* Bob has taken the second chair, as in the art pack */}
        <group position={[-1.1, 0.62, -1.3]}>
          <SideChair />
          <group position={[0, 0.02, 0]}>
            <Bob animate={animate} />
          </group>
        </group>
      </Pickable>
      <Pickable onPick={() => (scene.brassKey && !scene.chestOpen ? pick({ kind: "openChest" }) : pick({ kind: "look", target: "chest" }))}>
        <Chest open={scene.chestOpen} keyReady={scene.brassKey && !scene.chestOpen} animate={animate} />
      </Pickable>
      <Pickable onPick={() => pick({ kind: "room", room: "cabin" })}>
        <CornerDoor side={-1} sign="CABIN" lamp={AMBER} />
      </Pickable>
      <Pickable onPick={toTavern}>
        <CornerDoor side={1} sign="TAVERN" lamp={tavernOpen ? "#5fe08a" : null} />
      </Pickable>
      {/* Bob's paw prints: in from the cabin, round the helm, out to the tavern */}
      {scene.pawTrail && (
        <Pickable onPick={toTavern}>
          <PawTrail from={[-1.6, 0.014, -0.55]} to={[0, 0.014, 0.75]} colour="#5fe08a" glow />
          <PawTrail from={[0, 0.014, 0.75]} to={[1.6, 0.014, -0.55]} colour="#5fe08a" glow />
        </Pickable>
      )}
    </group>
  )
}

/** A ship's door set in an angled bulkhead at the port (-1) or starboard (1) end of the console, with a lamp over it. */
function CornerDoor({ side, sign, lamp }: { side: -1 | 1; sign: string; lamp: string | null }) {
  return (
    <group position={[side * 2.0, 0, -1.0]} rotation-y={-side * DOOR_ANGLE} name={`door-${sign.toLowerCase()}`}>
      {/* The bulkhead runs from the door's inner edge out to the side wall */}
      <mesh position={[side * 0.17, 1.7, -0.06]}>
        <boxGeometry args={[1.45, 3.4, 0.06]} />
        <meshStandardMaterial color={PLATE} metalness={0.5} roughness={0.55} />
      </mesh>
      <ShipDoor position={[0, 0, 0]} sign={sign} />
      <mesh position={[0, 2.3, 0.06]}>
        <sphereGeometry args={[0.06, 12, 8]} />
        {lamp ? <meshBasicMaterial color={lamp} toneMapped={false} /> : <meshStandardMaterial color="#26302a" roughness={0.6} />}
      </mesh>
      {lamp && <pointLight position={[0, 2.0, 0.8]} intensity={2.5} distance={3} color={lamp} />}
    </group>
  )
}

/** Dark plated walls, ribs and amber strip light, like the cabin but wider. */
function Shell() {
  return (
    <group name="bridge-shell">
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, 0.8]}>
        <planeGeometry args={[5.2, 9]} />
        <meshStandardMaterial color="#231b14" roughness={0.85} />
      </mesh>
      {[-1.5, -0.5, 0.5, 1.5].map((x) => (
        <mesh key={x} rotation-x={-Math.PI / 2} position={[x, 0.004, 0.8]}>
          <planeGeometry args={[0.03, 9]} />
          <meshBasicMaterial color="#2c241b" />
        </mesh>
      ))}
      <mesh position={[0, 1.7, 0.8]}>
        <boxGeometry args={[5.2, 3.6, 9]} />
        <meshStandardMaterial color={METAL} side={1} metalness={0.4} roughness={0.7} />
      </mesh>
      {[-2.58, 2.58].map((x) => (
        <group key={x}>
          {Array.from({ length: 7 }, (_, i) => (
            <mesh key={i} position={[x * 0.995, 1.5, -2.6 + i * 1.05]} rotation-y={x < 0 ? Math.PI / 2 : -Math.PI / 2}>
              <planeGeometry args={[1.0, 2.6]} />
              <meshStandardMaterial color={i % 2 ? PLATE : "#241d16"} metalness={0.5} roughness={0.55} />
            </mesh>
          ))}
          <mesh position={[x * 0.99, 0.35, 0.8]} rotation-y={x < 0 ? Math.PI / 2 : -Math.PI / 2}>
            <planeGeometry args={[8.5, 0.04]} />
            <meshBasicMaterial color={AMBER} toneMapped={false} />
          </mesh>
        </group>
      ))}
      {[-2.6, 0.9, 3.4].map((z) => (
        <mesh key={z} position={[0, 1.0, z]} scale={[1, 0.85, 1]}>
          <torusGeometry args={[2.55, 0.07, 6, 40, Math.PI]} />
          <meshStandardMaterial color={RIB} metalness={0.6} roughness={0.4} />
        </mesh>
      ))}
    </group>
  )
}

/** A field of stars, drawn once. */
function starfield(): CanvasTexture {
  const c = document.createElement("canvas")
  c.width = 1024
  c.height = 512
  const g = c.getContext("2d")!
  const grad = g.createLinearGradient(0, 0, 1024, 512)
  grad.addColorStop(0, "#05040f")
  grad.addColorStop(0.5, "#0d0a22")
  grad.addColorStop(1, "#05040f")
  g.fillStyle = grad
  g.fillRect(0, 0, 1024, 512)
  // A faint band of the galaxy, as in the art pack
  g.globalAlpha = 0.07
  g.filter = "blur(24px)"
  for (let i = 0; i < 40; i++) {
    g.fillStyle = i % 2 ? "#6b4ab0" : "#c08ad8"
    g.beginPath()
    g.ellipse(500 + i * 12, 120 + i * 2, 120, 26, -0.25, 0, Math.PI * 2)
    g.fill()
  }
  g.globalAlpha = 1
  g.filter = "none"
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let i = 0; i < 520; i++) {
    const r = rnd() < 0.93 ? 0.6 + rnd() : 1.6 + rnd()
    g.fillStyle = rnd() < 0.15 ? "#ffd98a" : "#e8ecff"
    g.beginPath()
    g.arc(rnd() * 1024, rnd() * 512, r, 0, Math.PI * 2)
    g.fill()
  }
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  return t
}

/** The wide window, its frame, and now and then an umbrella drifting by. */
function Window({ animate }: { animate: boolean }) {
  const stars = useMemo(starfield, [])
  useEffect(() => () => stars.dispose(), [stars])
  const umbrella = useRef<Group>(null)
  useFrame(({ clock }) => {
    const u = umbrella.current
    if (!u) return
    if (!animate) {
      u.visible = false
      return
    }
    // Drifts across every 40 seconds, turning slowly.
    const t = (clock.getElapsedTime() % 40) / 40
    u.visible = true
    u.position.set(-2.6 + t * 5.2, 2.3 + Math.sin(t * 6) * 0.15, WINDOW_Z - 0.18)
    u.rotation.z = t * 4
  })
  return (
    <group name="bridge-window">
      {/* Just inside the room's outer shell, behind the frame */}
      <mesh position={[0, 1.95, WINDOW_Z - 0.25]}>
        <planeGeometry args={[5.2, 3.6]} />
        <meshBasicMaterial map={stars} toneMapped={false} />
      </mesh>
      {/* Frame: a dark wall with a wide opening, and struts across it */}
      {[
        [0, 3.45, 5.2, 0.5],
        [0, 0.55, 5.2, 1.1],
        [-2.45, 1.95, 0.3, 3.4],
        [2.45, 1.95, 0.3, 3.4],
      ].map(([x, y, w, h], i) => (
        <mesh key={i} position={[x, y, WINDOW_Z]}>
          <boxGeometry args={[w, h, 0.12]} />
          <meshStandardMaterial color={RIB} metalness={0.6} roughness={0.45} />
        </mesh>
      ))}
      {[-0.85, 0.85].map((x) => (
        <mesh key={x} position={[x, 2.15, WINDOW_Z]} rotation-z={x < 0 ? -0.08 : 0.08}>
          <boxGeometry args={[0.1, 2.4, 0.1]} />
          <meshStandardMaterial color={RIB} metalness={0.6} roughness={0.45} />
        </mesh>
      ))}
      <mesh position={[0, 3.18, WINDOW_Z + 0.07]}>
        <planeGeometry args={[4.6, 0.04]} />
        <meshBasicMaterial color={AMBER} toneMapped={false} />
      </mesh>
      <group ref={umbrella} visible={false} name="umbrella">
        <mesh rotation-x={Math.PI}>
          <coneGeometry args={[0.32, 0.16, 8, 1, true]} />
          <meshBasicMaterial color="#14110f" side={2} />
        </mesh>
        <mesh position={[0, -0.25, 0]}>
          <cylinderGeometry args={[0.01, 0.01, 0.5, 4]} />
          <meshBasicMaterial color="#3a3430" />
        </mesh>
      </group>
    </group>
  )
}

/** Where the player's constellations hang in the window: x, y and size. The first takes the middle; later ones fill in around it. */
const SKY_PLACES: readonly [number, number, number][] = [
  [0, 2.64, 0.6],
  [-1.35, 2.66, 0.6],
  [1.35, 2.66, 0.6],
  [-0.42, 1.98, 0.5],
  [0.42, 1.98, 0.5],
]
/** The very first one has the window to itself. */
const FIRST_PLACE: (typeof SKY_PLACES)[number] = [0, 2.42, 0.95]

/** The player's own constellations: seven bright stars each, joined up. */
function OwnSky({ sky, animate }: { sky: CabinScene["sky"]; animate: boolean }) {
  return (
    <group position={[0, 0, WINDOW_Z - 0.2]} name="own-sky" userData={{ shapes: sky.length }}>
      {sky.map((c, i) => {
        const [x, y, size] = sky.length === 1 ? FIRST_PLACE : SKY_PLACES[i]
        return <Shape key={c.id} points={c.points} lines={c.lines} position={[x, y, 0]} size={size} animate={animate} phase={i * 1.7} />
      })}
    </group>
  )
}

function Shape({ points, lines, position, size, animate, phase }: Omit<CabinScene["sky"][number], "id"> & { position: [number, number, number]; size: number; animate: boolean; phase: number }) {
  const stars = useRef<(Mesh | null)[]>([])
  useFrame(({ clock }) => {
    if (!animate) return
    const t = clock.getElapsedTime()
    stars.current.forEach((m, i) => m?.scale.setScalar(1 + Math.sin(t * 1.3 + phase + i * 2.1) * 0.18))
  })
  const at = ([x, y]: readonly [number, number]): [number, number] => [(x / 10 - 0.5) * size, (y / 10 - 0.5) * size]
  return (
    <group position={position}>
      {/* Something to click between the stars */}
      <mesh visible={false}>
        <planeGeometry args={[size, size]} />
      </mesh>
      {lines.flatMap((path, p) =>
        path.slice(1).map((to, i) => {
          const [ax, ay] = at(points[path[i]])
          const [bx, by] = at(points[to])
          return (
            <mesh key={`${p}-${i}`} position={[(ax + bx) / 2, (ay + by) / 2, 0]} rotation-z={Math.atan2(by - ay, bx - ax)}>
              <planeGeometry args={[Math.hypot(bx - ax, by - ay), 0.008]} />
              <meshBasicMaterial color="#8fb4e8" transparent opacity={0.6} toneMapped={false} />
            </mesh>
          )
        }),
      )}
      {points.map((point, i) => (
        <mesh key={i} ref={(m) => (stars.current[i] = m)} position={[...at(point), 0.005]}>
          <circleGeometry args={[0.022, 12]} />
          <meshBasicMaterial color="#fff3cf" toneMapped={false} />
        </mesh>
      ))}
    </group>
  )
}

/** A screen face with a radar or a graph, drawn once per kind. */
function screenTexture(kind: number): CanvasTexture {
  const c = document.createElement("canvas")
  c.width = 128
  c.height = 80
  const g = c.getContext("2d")!
  g.fillStyle = "#1a0f04"
  g.fillRect(0, 0, 128, 80)
  g.strokeStyle = "#f0a840"
  g.fillStyle = "#f0a840"
  g.lineWidth = 1.5
  if (kind % 3 === 0) {
    for (const r of [10, 22, 34]) {
      g.beginPath()
      g.arc(64, 40, r, 0, Math.PI * 2)
      g.stroke()
    }
    g.beginPath()
    g.moveTo(64, 40)
    g.lineTo(96, 20)
    g.stroke()
  } else if (kind % 3 === 1) {
    g.beginPath()
    for (let x = 0; x <= 128; x += 4) g.lineTo(x, 40 + Math.sin(x / 8 + kind) * 14)
    g.stroke()
  } else {
    for (let i = 0; i < 6; i++) g.fillRect(10 + i * 19, 70 - ((i * 37 + kind * 11) % 50), 12, (i * 37 + kind * 11) % 50)
  }
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  return t
}

/** The long console under the window, its amber screens and the three job lamps. */
function Console({ lamps, animate }: { lamps: number; animate: boolean }) {
  const screens = useMemo(() => [0, 1, 2, 3, 4].map(screenTexture), [])
  useEffect(() => () => screens.forEach((t) => t.dispose()), [screens])
  const lampRefs = useRef<(Mesh | null)[]>([])
  useFrame(({ clock }) => {
    if (!animate) return
    const t = clock.getElapsedTime()
    lampRefs.current.forEach((m, i) => {
      if (m && i < lamps) m.scale.setScalar(1 + Math.sin(t * 2 + i) * 0.08)
    })
  })
  return (
    <group position={[0, 0, WINDOW_Z + 0.75]} name="console">
      <mesh position={[0, 0.5, 0]}>
        <boxGeometry args={[4.6, 1.0, 0.9]} />
        <meshStandardMaterial color="#1a1510" metalness={0.6} roughness={0.45} />
      </mesh>
      <mesh position={[0, 1.02, 0.15]} rotation-x={-0.5}>
        <boxGeometry args={[4.6, 0.06, 0.8]} />
        <meshStandardMaterial color="#2b2219" metalness={0.6} roughness={0.4} />
      </mesh>
      {screens.map((tex, i) => (
        <mesh key={i} position={[-1.7 + i * 0.85, 1.06, 0.16]} rotation-x={-0.5}>
          <planeGeometry args={[0.62, 0.38]} />
          <meshBasicMaterial map={tex} toneMapped={false} />
        </mesh>
      ))}
      {/* Small instrument lights along the front edge */}
      {Array.from({ length: 16 }, (_, i) => (
        <mesh key={i} position={[-2.1 + i * 0.28, 0.82, 0.455]}>
          <circleGeometry args={[0.02, 8]} />
          <meshBasicMaterial color={i % 5 === 0 ? "#ff6b4a" : AMBER} toneMapped={false} />
        </mesh>
      ))}
      {/* The three job lamps: dark until a control room job is done for the first time */}
      {[0, 1, 2].map((i) => (
        <group key={i} position={[-0.5 + i * 0.5, 1.2, -0.12]} name={`lamp-${i}`} userData={{ lit: i < lamps }}>
          <mesh>
            <cylinderGeometry args={[0.06, 0.07, 0.06, 12]} />
            <meshStandardMaterial color={BRASS} metalness={0.8} roughness={0.3} />
          </mesh>
          <mesh ref={(m) => (lampRefs.current[i] = m)} position={[0, 0.08, 0]}>
            <sphereGeometry args={[0.065, 14, 10]} />
            {i < lamps ? <meshBasicMaterial color="#ffc24a" toneMapped={false} /> : <meshStandardMaterial color="#3a2a14" roughness={0.6} />}
          </mesh>
          {i < lamps && <pointLight position={[0, 0.2, 0.1]} intensity={1.2} distance={1.6} color="#ffc24a" />}
        </group>
      ))}
    </group>
  )
}

/** Captain Otto's chair, facing the window, with its two control sticks. */
function HelmChair() {
  const leather = "#2a1e16"
  return (
    <group position={[0.35, 0, -1.45]} name="helm">
      <mesh position={[0, 0.5, 0]}>
        <boxGeometry args={[0.75, 0.16, 0.7]} />
        <meshStandardMaterial color={leather} roughness={0.7} />
      </mesh>
      <mesh position={[0, 0.85, 0.33]} rotation-x={-0.12}>
        <boxGeometry args={[0.75, 0.7, 0.14]} />
        <meshStandardMaterial color={leather} roughness={0.7} />
      </mesh>
      <mesh position={[0, 0.22, 0]}>
        <cylinderGeometry args={[0.08, 0.16, 0.44, 10]} />
        <meshStandardMaterial color="#14100c" metalness={0.7} roughness={0.4} />
      </mesh>
      {[-1, 1].map((s) => (
        <group key={s} position={[s * 0.52, 0, -0.1]}>
          <mesh position={[0, 0.4, 0]}>
            <boxGeometry args={[0.2, 0.8, 0.4]} />
            <meshStandardMaterial color="#1e1812" metalness={0.6} roughness={0.45} />
          </mesh>
          <mesh position={[0, 0.95, -0.05]}>
            <cylinderGeometry args={[0.035, 0.04, 0.32, 8]} />
            <meshStandardMaterial color="#14100c" metalness={0.6} roughness={0.4} />
          </mesh>
          <mesh position={[0, 1.12, -0.05]}>
            <sphereGeometry args={[0.05, 10, 8]} />
            <meshBasicMaterial color={AMBER} toneMapped={false} />
          </mesh>
        </group>
      ))}
    </group>
  )
}

function SideChair() {
  return (
    <group name="side-chair">
      <mesh position={[0, -0.06, 0]}>
        <boxGeometry args={[0.6, 0.12, 0.55]} />
        <meshStandardMaterial color="#3a2440" roughness={0.8} />
      </mesh>
      <mesh position={[0, -0.36, 0]}>
        <cylinderGeometry args={[0.06, 0.12, 0.5, 8]} />
        <meshStandardMaterial color="#14100c" metalness={0.7} roughness={0.4} />
      </mesh>
    </group>
  )
}

/** "SAFE" in Botty's stencilled capitals. */
function stencil(text: string): CanvasTexture {
  const c = document.createElement("canvas")
  c.width = 256
  c.height = 96
  const g = c.getContext("2d")!
  g.clearRect(0, 0, 256, 96)
  g.fillStyle = "#e8dcc0"
  g.font = "bold 64px monospace"
  g.textAlign = "center"
  g.textBaseline = "middle"
  g.fillText(text, 128, 50)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  return t
}

/**
 * Botty's sea chest. Locked until the brass key turns up; with the key, the
 * keyhole glows. Opened, the lid stands back and the star book shines inside.
 */
function Chest({ open, keyReady, animate }: { open: boolean; keyReady: boolean; animate: boolean }) {
  const label = useMemo(() => stencil("SAFE"), [])
  useEffect(() => () => label.dispose(), [label])
  const lid = useRef<Group>(null)
  const keyhole = useRef<Mesh>(null)
  useFrame(({ clock }, dt) => {
    const l = lid.current
    if (l) {
      const target = open ? -1.9 : 0
      l.rotation.x = animate ? l.rotation.x + (target - l.rotation.x) * (1 - Math.exp(-2.5 * dt)) : target
    }
    if (keyhole.current && keyReady && animate) keyhole.current.scale.setScalar(1 + Math.sin(clock.getElapsedTime() * 3) * 0.25)
  })
  const wood = "#5a3a22"
  const w = 1.1
  const d = 0.6
  const h = 0.5
  return (
    <group position={[1.75, 0, 0.6]} rotation-y={-Math.PI / 2 + 0.25} name="chest" userData={{ open, keyReady }}>
      <mesh position={[0, h / 2, 0]}>
        <boxGeometry args={[w, h, d]} />
        <meshStandardMaterial color={wood} roughness={0.85} />
      </mesh>
      {/* Brass corners and bands */}
      {[-1, 1].map((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`${sx}${sz}`} position={[sx * (w / 2 - 0.02), h / 2, sz * (d / 2 - 0.02)]}>
            <boxGeometry args={[0.07, h + 0.02, 0.07]} />
            <meshStandardMaterial color={BRASS} metalness={0.85} roughness={0.3} />
          </mesh>
        )),
      )}
      <mesh position={[0, h / 2, d / 2 + 0.005]}>
        <boxGeometry args={[0.18, 0.16, 0.02]} />
        <meshStandardMaterial color={BRASS} metalness={0.85} roughness={0.3} />
      </mesh>
      <mesh ref={keyhole} position={[0, h / 2 - 0.01, d / 2 + 0.017]}>
        <circleGeometry args={[0.025, 10]} />
        {keyReady ? <meshBasicMaterial color="#ffcf4a" toneMapped={false} /> : <meshBasicMaterial color="#0d0704" />}
      </mesh>
      {keyReady && <pointLight position={[0, h / 2, d / 2 + 0.3]} intensity={1.5} distance={1.8} color="#ffcf4a" />}
      {/* The lid, hinged at the back edge */}
      <group position={[0, h, -d / 2]}>
        <group ref={lid}>
          <mesh position={[0, 0.07, d / 2]}>
            <boxGeometry args={[w + 0.02, 0.14, d + 0.02]} />
            <meshStandardMaterial color="#63412a" roughness={0.8} />
          </mesh>
          <mesh position={[0, 0.145, d / 2]} rotation-x={-Math.PI / 2}>
            <planeGeometry args={[0.7, 0.26]} />
            <meshBasicMaterial map={label} transparent toneMapped={false} />
          </mesh>
        </group>
      </group>
      {open && (
        <group position={[0, h - 0.05, 0]} name="star-book">
          <mesh>
            <boxGeometry args={[0.5, 0.12, 0.38]} />
            <meshStandardMaterial color="#2b1838" roughness={0.6} emissive="#3a1f55" emissiveIntensity={0.4} />
          </mesh>
          <mesh position={[0, 0.062, 0]} rotation-x={-Math.PI / 2}>
            <circleGeometry args={[0.08, 5]} />
            <meshBasicMaterial color="#ffcf4a" toneMapped={false} />
          </mesh>
          <pointLight position={[0, 0.4, 0]} intensity={2} distance={2.2} color="#ffcf4a" />
          {/* Botty's second note */}
          <mesh position={[0.38, 0.055, 0.05]} rotation-x={-Math.PI / 2} rotation-z={0.3}>
            <planeGeometry args={[0.16, 0.11]} />
            <meshStandardMaterial color="#efe6cf" side={2} />
          </mesh>
        </group>
      )}
    </group>
  )
}
