/**
 * The Raven · private 3D cabin (Voyage 1).
 *
 * `RavenCabin` renders inside the current Canvas as a private HUD layer with
 * its own camera, so there is still one renderer and the shared village keeps
 * running underneath. Nothing here is replicated to peers and the player's
 * public body is never moved. The main camera is snapshotted on mount and
 * restored on unmount, which covers leaving, errors and route changes.
 *
 * Look: dark curved metal, overlapping plates and amber instrument light,
 * after the bridge and hull references in The-Raven-DWMW-Game-Art pack. The
 * props follow the slipper story: Bob asleep on the only clean towel, one
 * slipper under the bunk, Edworthy's list unrolled across the floor, the other
 * slipper under his flask, Dan's flower, the star chart on the cabin door.
 * Every prop can be clicked; the ship log offers the same looks as buttons.
 *
 * `RavenAboard` is the HTML layer shown while aboard: it blocks clicks from
 * reaching world tools, keeps call status visible with a mute toggle, and
 * hosts the ship log as its children.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MutableRefObject, type ReactNode } from "react"
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber"
import { Hud, PerspectiveCamera } from "@react-three/drei"
import { CanvasTexture, SRGBColorSpace, Shape, TextureLoader, VideoTexture, type Group, type Quaternion, type Texture, type Vector3 } from "three"
import { CHART_SLOTS, cabinScene, type CabinScene } from "../../../lib/raven/boarding"
import { giverFor } from "../../../lib/raven/crew"
import { SHIP_VIEW, clipFor, portraitFor, type PortraitClip } from "../../../lib/raven/portraits"
import type { CrewId, LookTarget } from "../../../lib/raven/talk"
import { chapterOpen, nextGoal, type Rank, type RavenCabinProps, type StarColour } from "../../../lib/raven/voyage"
import { catalogueQuest } from "../../../lib/raven/questCatalogue"
import { TAVERN_BOUNDS, TAVERN_START, TavernRoom } from "./RavenTavern"
import { BRIDGE_BOUNDS, BRIDGE_START, BridgeRoom } from "./RavenBridge"
import { GALLEY_BOUNDS, GALLEY_START, GalleyRoom } from "./RavenGalley"

/** Harder jobs hang bigger on the cabin door. Unranked stars are the middle size. */
const RANK_SCALE = { 1: 0.8, 2: 1, 3: 1.3 } as const
const STAR_COLOURS: Record<StarColour, string> = { green: "#5fe08a", silver: "#d9dde8", gold: "#ffcf4a" }

const AMBER = "#e9a94c"
const METAL = "#1d1813"
const PLATE = "#2a221a"
const RIB = "#3a2e22"

export type RoomId = "cabin" | "tavern" | "bridge" | "galley"

export type CabinPick =
  | { kind: "look"; target: LookTarget }
  | { kind: "talk"; crew: CrewId }
  | { kind: "room"; room: RoomId }
  /** The brass key turns in Botty's chest in the control room. */
  | { kind: "openChest" }

/** Walking limits for a room's view. */
type Bounds = { minX: number; maxX: number; minZ: number; maxZ: number }

/** A direction held on the keyboard or the on-screen pad. */
export type WalkDir = "up" | "down" | "left" | "right"

export interface RavenCabinViewProps extends RavenCabinProps {
  /** A prop or crew member was clicked. The ship log shows what was found. */
  onPick?: (pick: CabinPick) => void
  /** Player's motion setting. Off: props jump to their new state, nothing loops. */
  motion?: boolean
  /** Which room to show. The tavern once its chapter is open; the control room and galley once Voyage 2 begins. */
  room?: RoomId
  /** Held directions; in rooms you can walk around, they move the view. */
  walk?: MutableRefObject<Set<WalkDir>>
}

export function RavenCabin({ voyage, onPick, motion = true, room = "cabin", walk }: RavenCabinViewProps) {
  const scene = useMemo(() => cabinScene(voyage), [voyage])
  const next = nextGoal(voyage)
  // Call the hook every render: behind `motion &&` it was skipped while motion
  // was off, so switching motion on changed the hook order and crashed the cabin.
  const reducedMotion = usePrefersReducedMotion()
  const animate = motion && !reducedMotion
  useRestoreCamera()
  // Widen the view on portrait phones so the bunk, desk and hatch stay in frame.
  const aspect = useThree((s) => s.size.width / Math.max(1, s.size.height))
  const fov = aspect >= 1.2 ? 62 : Math.min(100, 72 / aspect)
  const size = useThree((s) => s.size)
  const inset = aboardInset(size.width, size.height, useBarHeight())
  const pick = onPick ?? (() => {})
  const giver = next ? giverFor(next) : "Captain Otto"
  const giverId = (portraitFor(giver)?.id ?? catalogueQuest(next ?? "")?.giverId ?? "otto") as CrewId
  const tavern = room === "tavern" && chapterOpen(voyage, "tavern")
  if (tavern) {
    return (
      <Hud renderPriority={1}>
        <OffsetCamera key="tavern" fov={fov} inset={inset} width={size.width} height={size.height} start={TAVERN_START} walk={walk} bounds={TAVERN_BOUNDS} />
        <TavernRoom scene={scene} animate={animate} pick={pick} />
      </Hud>
    )
  }
  if (scene.roomsOpen && (room === "bridge" || room === "galley")) {
    const bridge = room === "bridge"
    return (
      <Hud renderPriority={1}>
        <OffsetCamera
          key={room}
          fov={fov}
          inset={inset}
          width={size.width}
          height={size.height}
          start={bridge ? BRIDGE_START : GALLEY_START}
          walk={walk}
          bounds={bridge ? BRIDGE_BOUNDS : GALLEY_BOUNDS}
        />
        {bridge ? <BridgeRoom scene={scene} animate={animate} pick={pick} tavernOpen={chapterOpen(voyage, "tavern")} /> : <GalleyRoom scene={scene} animate={animate} pick={pick} />}
      </Hud>
    )
  }
  return (
    <Hud renderPriority={1}>
      <OffsetCamera key="cabin" fov={fov} inset={inset} width={size.width} height={size.height} />
      <CabinRoom scene={scene} animate={animate} pick={pick} />
      <Pickable onPick={() => pick({ kind: "talk", crew: giverId })}>
        <CrewScreen who={giver} clipKey={next ?? "done"} animate={animate} />
      </Pickable>
    </Hud>
  )
}

/**
 * Space the ship log takes over the canvas while aboard: a column on the right
 * on wide screens, a sheet at the bottom on phones. Shared with RavenAboard's
 * layout so the cabin's centre always sits in the part you can see.
 */
export function aboardInset(width: number, height: number, top = 0): { right: number; bottom: number; top: number } {
  if (width >= WIDE) return { right: Math.min(SIDE_MAX, Math.round(width * 0.4)), bottom: 0, top }
  return { right: 0, bottom: Math.round(height * SHEET), top }
}

/** Height of the "Aboard The Raven" bar, measured by RavenAboard and read by the cabin camera. */
const barHeight = {
  value: 64,
  listeners: new Set<() => void>(),
  set(h: number) {
    if (Math.abs(h - this.value) < 1) return
    this.value = h
    this.listeners.forEach((fn) => fn())
  },
}
function useBarHeight() {
  return useSyncExternalStore(
    (fn) => {
      barHeight.listeners.add(fn)
      return () => barHeight.listeners.delete(fn)
    },
    () => barHeight.value,
  )
}
const WIDE = 900
const SIDE_MAX = 440
const SHEET = 0.5

const WALK_SPEED = 2.2

/**
 * The cabin camera, shifted with a view offset so the room is centred in the
 * visible area. With `walk`, held directions move it around the room (forward,
 * back and sideways), kept inside the room's bounds.
 */
function OffsetCamera({
  fov,
  inset,
  width,
  height,
  start = [0, 1.85, 5.3],
  walk,
  bounds = TAVERN_BOUNDS,
}: {
  fov: number
  inset: { right: number; bottom: number; top: number }
  width: number
  height: number
  start?: [number, number, number]
  walk?: MutableRefObject<Set<WalkDir>>
  bounds?: Bounds
}) {
  const ref = useRef<import("three").PerspectiveCamera>(null)
  useFrame((_, dt) => {
    const cam = ref.current
    const held = walk?.current
    if (!cam || !held) return
    // Read by scripts/voyage2-check.cjs to confirm walking works. Local and harmless.
    ;(window as { __ravenCameraZ?: number }).__ravenCameraZ = cam.position.z
    if (!held.size) return
    const dx = (held.has("right") ? 1 : 0) - (held.has("left") ? 1 : 0)
    const dz = (held.has("down") ? 1 : 0) - (held.has("up") ? 1 : 0)
    const len = Math.hypot(dx, dz) || 1
    const step = WALK_SPEED * Math.min(dt, 0.1)
    const b = bounds
    cam.position.x = Math.max(b.minX, Math.min(b.maxX, cam.position.x + (dx / len) * step))
    cam.position.z = Math.max(b.minZ, Math.min(b.maxZ, cam.position.z + (dz / len) * step))
  })
  useLayoutEffect(() => {
    const cam = ref.current
    if (!cam) return
    // A virtual image bigger by the inset, of which we draw the part that is not covered.
    // Covered at the top by the bar and at the bottom by the sheet: centre on what is left.
    const extraY = inset.bottom - inset.top
    cam.setViewOffset(width + inset.right, height + Math.abs(extraY), inset.right, Math.max(0, extraY), width, height)
    cam.updateProjectionMatrix()
  }, [width, height, inset.right, inset.bottom, inset.top, fov])
  return <PerspectiveCamera ref={ref} makeDefault position={start} fov={fov} rotation={[walk ? -0.2 : -0.16, 0, 0]} />
}

/** Snapshot the shared camera on boarding and put it back exactly on exit. */
function useRestoreCamera() {
  const camera = useThree((s) => s.camera)
  const saved = useRef<{ position: Vector3; quaternion: Quaternion; zoom: number } | null>(null)
  useLayoutEffect(() => {
    saved.current = { position: camera.position.clone(), quaternion: camera.quaternion.clone(), zoom: camera.zoom }
    return () => {
      const s = saved.current
      if (!s) return
      camera.position.copy(s.position)
      camera.quaternion.copy(s.quaternion)
      camera.zoom = s.zoom
      camera.updateProjectionMatrix()
    }
  }, [camera])
}

/** A clickable part of the cabin. Shows a pointer and never lets the click fall through. */
export function Pickable({ onPick, children }: { onPick: () => void; children: ReactNode }) {
  const over = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    document.body.style.cursor = "pointer"
  }
  const out = () => {
    document.body.style.cursor = ""
  }
  useEffect(() => out, [])
  return (
    <group
      onClick={(e) => {
        e.stopPropagation()
        onPick()
      }}
      onPointerOver={over}
      onPointerOut={out}
    >
      {children}
    </group>
  )
}

/** Moves a group towards a target position: eased with motion on, in one step with it off. */
function Ease({ to, animate, children, speed = 3 }: { to: [number, number, number]; animate: boolean; children: ReactNode; speed?: number }) {
  const ref = useRef<Group>(null)
  const first = useRef(true)
  useFrame((_, dt) => {
    const g = ref.current
    if (!g) return
    if (first.current || !animate) {
      g.position.set(...to)
      first.current = false
      return
    }
    const k = 1 - Math.exp(-speed * dt)
    g.position.x += (to[0] - g.position.x) * k
    g.position.y += (to[1] - g.position.y) * k
    g.position.z += (to[2] - g.position.z) * k
  })
  return <group ref={ref}>{children}</group>
}

function CabinRoom({ scene, animate, pick }: { scene: CabinScene; animate: boolean; pick: (p: CabinPick) => void }) {
  const look = (target: LookTarget) => () => pick({ kind: "look", target })
  return (
    <group name="raven-cabin">
      <color attach="background" args={["#0a0806"]} />
      <ambientLight intensity={0.9} color="#f0d9b5" />
      <hemisphereLight args={["#ffe2b0", "#2a1c10", 0.6]} />
      <pointLight position={[0, 2.7, 0.4]} intensity={10} distance={10} decay={1.6} color="#ffd9a0" />
      <pointLight position={[0, 1.4, 2.8]} intensity={4} distance={7} decay={1.6} color="#ffe6c0" />
      <Shell />
      <Pickable onPick={look("bunk")}>
        <Bunk lit={scene.bunkLight} />
      </Pickable>
      <Pickable onPick={look("slipper")}>
        {scene.slipperUnderBunk && <Slipper position={[-0.85, 0.05, -0.2]} rotation={0.6} flower={scene.flower === "bunk"} animate={animate} />}
      </Pickable>
      <Pickable onPick={look("chart")}>
        <CabinDoor stars={scene.chart} ranks={scene.chartRanks} />
      </Pickable>
      <Pickable onPick={look("porthole")}>
        <Porthole view={scene.porthole} blooms={scene.blooms} animate={animate} />
      </Pickable>
      <Pickable onPick={look("desk")}>
        <Desk listRolled={scene.listRolled} animate={animate} />
      </Pickable>
      <Pickable onPick={look("slipper")}>
        {scene.slipperOnDesk && <Slipper position={[1.25, 0.88, -1.3]} rotation={-0.4} flower={scene.flower === "desk"} animate={animate} />}
      </Pickable>
      <Pickable onPick={scene.roomsOpen ? () => pick({ kind: "room", room: "galley" }) : look("hatch")}>
        <GalleyHatch open={scene.galleyOpen} animate={animate} />
      </Pickable>
      {scene.roomsOpen && (
        <>
          {/* Voyage 2: signs over the cabin door and the hatch to the rooms beyond */}
          <Pickable onPick={() => pick({ kind: "room", room: "bridge" })}>
            <DoorSign text="CONTROL ROOM" position={[-0.25, 2.42, -1.94]} />
          </Pickable>
          <Pickable onPick={() => pick({ kind: "room", room: "galley" })}>
            <group position={[2.25, 0, -0.35]} rotation-y={-Math.PI / 3.2}>
              <DoorSign text="GALLEY" position={[0, 2.42, 0.04]} />
            </group>
          </Pickable>
        </>
      )}
      <Pickable onPick={() => pick({ kind: "look", target: "screen" })}>
        <EpisodeScreen />
      </Pickable>
      <Pickable onPick={look("towel")}>
        <TowelBench />
      </Pickable>
      <Pickable onPick={() => pick({ kind: "talk", crew: "bob" })}>
        <Ease to={scene.bobMoved ? [-1.75, 0.6, 1.1] : [-1.75, 0.6, 0.4]} animate={animate} speed={1.5}>
          <Bob animate={animate} />
        </Ease>
      </Pickable>
      {scene.lantern && (
        <Pickable onPick={look("lantern")}>
          <HangingLantern animate={animate} />
        </Pickable>
      )}
      {scene.pawPrints && <PawTrail from={[-1.4, 0.012, 1.1]} to={[-0.25, 0.012, -1.6]} colour="#3d6b4a" />}
      {scene.pawTrail &&
        // Out of the cabin door, so into the control room; there they carry on to the tavern door.
        (scene.roomsOpen ? (
          <Pickable onPick={() => pick({ kind: "room", room: "bridge" })}>
            <PawTrail from={[0.5, 0.014, 2.8]} to={[-0.25, 0.014, -1.6]} colour="#5fe08a" glow />
          </Pickable>
        ) : (
          <PawTrail from={[0.5, 0.014, 2.8]} to={[-0.25, 0.014, -1.6]} colour="#5fe08a" glow />
        ))}
    </group>
  )
}

/** Amber lettering on a dark plate, drawn once. */
function useSignTexture(text: string): CanvasTexture {
  const tex = useMemo(() => {
    const c = document.createElement("canvas")
    c.width = 512
    c.height = 96
    const g = c.getContext("2d")!
    g.fillStyle = "#140e08"
    g.fillRect(0, 0, 512, 96)
    g.strokeStyle = AMBER
    g.lineWidth = 4
    g.strokeRect(4, 4, 504, 88)
    g.fillStyle = "#ffc56a"
    g.font = "bold 52px sans-serif"
    g.textAlign = "center"
    g.textBaseline = "middle"
    g.fillText(text, 256, 52)
    const t = new CanvasTexture(c)
    t.colorSpace = SRGBColorSpace
    return t
  }, [text])
  useEffect(() => () => tex.dispose(), [tex])
  return tex
}

/** A light somebody sent: a small lantern on a hook from the ceiling, between the door and the bunk. */
function HangingLantern({ animate }: { animate: boolean }) {
  const swing = useRef<Group>(null)
  useFrame(({ clock }) => {
    if (swing.current) swing.current.rotation.z = animate ? Math.sin(clock.getElapsedTime() * 1.1) * 0.05 : 0
  })
  return (
    <group ref={swing} position={[-1.0, 2.75, -1.2]} name="lantern">
      <mesh position={[0, -0.18, 0]}>
        <cylinderGeometry args={[0.008, 0.008, 0.36, 6]} />
        <meshStandardMaterial color={AMBER} metalness={0.8} roughness={0.3} />
      </mesh>
      {[-0.38, -0.64].map((y) => (
        <mesh key={y} position={[0, y, 0]}>
          <cylinderGeometry args={y > -0.5 ? [0.05, 0.12, 0.06, 8] : [0.12, 0.12, 0.04, 8]} />
          <meshStandardMaterial color="#6b5230" metalness={0.8} roughness={0.35} />
        </mesh>
      ))}
      <mesh position={[0, -0.51, 0]}>
        <cylinderGeometry args={[0.09, 0.09, 0.2, 12]} />
        <meshBasicMaterial color="#ffcf6a" transparent opacity={0.9} toneMapped={false} />
      </mesh>
      <pointLight position={[0, -0.5, 0.2]} intensity={2} distance={2.5} color="#ffcf6a" />
    </group>
  )
}

/**
 * A DWMW screen with a play mark. By default the one on the cabin's port wall,
 * above the towels, which opens the screening wall in the ship log. The one in
 * the tavern plays over the whole window.
 */
export function EpisodeScreen({
  position = [-1.9, 1.72, 0.2],
  rotationY = Math.PI / 2 - 0.75,
  scale = 0.72,
}: {
  position?: [number, number, number]
  rotationY?: number
  scale?: number
}) {
  const still = useMemo(() => {
    const t = new TextureLoader().load("/raven/scenes/raven-hull.webp")
    t.colorSpace = SRGBColorSpace
    return t
  }, [])
  useEffect(() => () => still.dispose(), [still])
  const play = useMemo(() => {
    const s = new Shape()
    s.moveTo(-0.09, -0.12)
    s.lineTo(0.13, 0)
    s.lineTo(-0.09, 0.12)
    s.closePath()
    return s
  }, [])
  return (
    <group position={position} rotation-y={rotationY} scale={scale} name="episode-screen">
      <mesh position={[0, 0, -0.02]}>
        <boxGeometry args={[1.2, 0.72, 0.03]} />
        <meshStandardMaterial color={RIB} metalness={0.6} roughness={0.4} />
      </mesh>
      <mesh>
        <planeGeometry args={[1.1, 0.62]} />
        <meshBasicMaterial map={still} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0, 0.01]}>
        <circleGeometry args={[0.2, 28]} />
        <meshBasicMaterial color="#140e08" transparent opacity={0.75} />
      </mesh>
      <mesh position={[0, 0, 0.02]}>
        <shapeGeometry args={[play]} />
        <meshBasicMaterial color="#ffc56a" toneMapped={false} />
      </mesh>
      <DoorSign text="WATCH DWMW" position={[0, 0.48, 0.01]} />
    </group>
  )
}

/** A lit sign over a doorway, naming the room beyond. */
export function DoorSign({ text, position }: { text: string; position: [number, number, number] }) {
  const map = useSignTexture(text)
  return (
    <mesh position={position} name={`sign-${text.toLowerCase().replace(/\s+/g, "-")}`}>
      <planeGeometry args={[0.95, 0.18]} />
      <meshBasicMaterial map={map} toneMapped={false} />
    </mesh>
  )
}

/** A ship's door in plated metal with a sign on it naming the room beyond. */
export function ShipDoor({ position, rotationY = 0, sign }: { position: [number, number, number]; rotationY?: number; sign: string }) {
  return (
    <group position={position} rotation-y={rotationY} name="ship-door">
      <mesh position={[0, 1.08, 0]}>
        <boxGeometry args={[1.05, 2.15, 0.06]} />
        <meshStandardMaterial color={RIB} metalness={0.6} roughness={0.4} />
      </mesh>
      <mesh position={[0, 1.06, 0.035]}>
        <planeGeometry args={[0.9, 2.0]} />
        <meshStandardMaterial color="#2f261d" metalness={0.45} roughness={0.55} />
      </mesh>
      <mesh position={[0.32, 1.0, 0.06]}>
        <boxGeometry args={[0.05, 0.25, 0.03]} />
        <meshStandardMaterial color={AMBER} metalness={0.8} roughness={0.3} />
      </mesh>
      {/* At eye level on the door itself, so phones show it below the top bar */}
      <DoorSign text={sign} position={[0, 1.7, 0.05]} />
    </group>
  )
}

/** Dark metal walls with overlapping plates, curved ribs and amber strip lights. */
function Shell() {
  return (
    <group name="shell">
      <mesh rotation-x={-Math.PI / 2}>
        <planeGeometry args={[5, 10]} />
        <meshStandardMaterial color="#2a2018" roughness={0.85} />
      </mesh>
      {/* Floor plates */}
      {[-2, -1, 0, 1, 2].map((x) => (
        <mesh key={x} rotation-x={-Math.PI / 2} position={[x, 0.004, 0.5]}>
          <planeGeometry args={[0.03, 6]} />
          <meshBasicMaterial color="#2c241b" />
        </mesh>
      ))}
      {/* Enclosure: the cabin is a closed room, so nothing of the village shows through */}
      <mesh position={[0, 1.6, 1.8]}>
        <boxGeometry args={[5, 3.4, 10]} />
        <meshStandardMaterial color={METAL} side={1} metalness={0.4} roughness={0.7} />
      </mesh>
      <mesh position={[0, 1.6, -2]}>
        <planeGeometry args={[5, 3.4]} />
        <meshStandardMaterial color={METAL} metalness={0.45} roughness={0.6} />
      </mesh>
      {/* Overlapping wall plates, like flight feathers */}
      {Array.from({ length: 6 }, (_, i) => (
        <mesh key={i} position={[-2.1 + i * 0.84, 1.3, -1.985]} rotation-z={0.05}>
          <planeGeometry args={[0.9, 2.4]} />
          <meshStandardMaterial color={i % 2 ? PLATE : "#241d16"} metalness={0.5} roughness={0.55} />
        </mesh>
      ))}
      {[-2.48, 2.48].map((x) => (
        <mesh key={x} position={[x, 1.5, 0.5]} rotation-y={x < 0 ? Math.PI / 2 : -Math.PI / 2}>
          <planeGeometry args={[7, 3]} />
          <meshStandardMaterial color="#211b15" metalness={0.45} roughness={0.6} />
        </mesh>
      ))}
      {/* Ribs arching over the cabin */}
      {[-1.9, -0.2, 1.5].map((z) => (
        <mesh key={z} position={[0, 0.9, z]} scale={[1, 0.8, 1]}>
          <torusGeometry args={[2.45, 0.07, 6, 40, Math.PI]} />
          <meshStandardMaterial color={RIB} metalness={0.6} roughness={0.4} />
        </mesh>
      ))}
      {/* Amber strip lights along the walls */}
      {[-2.46, 2.46].map((x) => (
        <mesh key={x} position={[x, 0.35, 1.5]} rotation-y={x < 0 ? Math.PI / 2 : -Math.PI / 2}>
          <planeGeometry args={[6.5, 0.04]} />
          <meshBasicMaterial color={AMBER} toneMapped={false} />
        </mesh>
      ))}
      <mesh position={[0, 2.95, -1.97]}>
        <planeGeometry args={[4.8, 0.04]} />
        <meshBasicMaterial color={AMBER} toneMapped={false} />
      </mesh>
      {/* Small amber instrument lights on the back wall */}
      {Array.from({ length: 9 }, (_, i) => (
        <mesh key={i} position={[-2.2 + i * 0.55, 0.6 + (i % 3) * 0.05, -1.96]}>
          <circleGeometry args={[0.025, 8]} />
          <meshBasicMaterial color={i % 4 === 0 ? "#ff6b4a" : AMBER} toneMapped={false} />
        </mesh>
      ))}
    </group>
  )
}

function Bunk({ lit }: { lit: boolean }) {
  return (
    <group position={[-1.72, 0, -1.2]} name="bunk">
      <mesh position={[0, 0.25, 0]}>
        <boxGeometry args={[1.45, 0.5, 1.5]} />
        <meshStandardMaterial color="#2b231b" metalness={0.5} roughness={0.5} />
      </mesh>
      <mesh position={[0, 0.58, 0]}>
        <boxGeometry args={[1.38, 0.16, 1.4]} />
        <meshStandardMaterial color="#6b4a3a" roughness={0.9} />
      </mesh>
      {/* Pillow */}
      <mesh position={[-0.42, 0.72, -0.1]}>
        <boxGeometry args={[0.45, 0.14, 0.9]} />
        <meshStandardMaterial color="#e8dcc4" roughness={0.9} />
      </mesh>
      {/* Blanket: over the bunk until the player is up, then thrown back */}
      <mesh position={lit ? [0.45, 0.7, 0] : [0.12, 0.74, 0]} rotation-z={lit ? 0.12 : 0}>
        <boxGeometry args={lit ? [0.45, 0.12, 1.42] : [1.0, 0.14, 1.42]} />
        <meshStandardMaterial color="#8c2f2a" roughness={0.95} />
      </mesh>
      {/* Bunk light */}
      <mesh position={[0, 1.95, -0.7]}>
        <boxGeometry args={[0.5, 0.1, 0.12]} />
        <meshStandardMaterial color={lit ? "#ffd98a" : "#3a2e22"} emissive={lit ? "#ffb347" : "#000000"} emissiveIntensity={lit ? 2 : 0} />
      </mesh>
      {lit && <pointLight position={[0, 1.7, -0.3]} intensity={3} distance={3} color="#ffc773" />}
    </group>
  )
}

/** A slipper: maroon sole, cream lining. With the flower story, a stem and petals grow out of it. */
function Slipper({ position, rotation, flower, animate }: { position: [number, number, number]; rotation: number; flower: boolean; animate: boolean }) {
  const bloom = useRef<Group>(null)
  useFrame(({ clock }) => {
    if (bloom.current && animate) bloom.current.rotation.y = Math.sin(clock.getElapsedTime() * 0.8) * 0.25
  })
  return (
    <group position={position} rotation-y={rotation} name="slipper">
      <mesh scale={[1.6, 0.35, 0.8]}>
        <sphereGeometry args={[0.1, 16, 10]} />
        <meshStandardMaterial color="#8e2d3a" roughness={0.8} />
      </mesh>
      <mesh position={[0.07, 0.03, 0]} scale={[1, 0.6, 0.85]}>
        <sphereGeometry args={[0.075, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial color="#b23a48" roughness={0.8} />
      </mesh>
      <mesh position={[-0.05, 0.03, 0]} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[0.055, 14]} />
        <meshStandardMaterial color="#f1e4c8" />
      </mesh>
      {flower && (
        <group ref={bloom} position={[-0.04, 0.03, 0]} name="flower">
          <mesh position={[0, 0.14, 0]}>
            <cylinderGeometry args={[0.008, 0.01, 0.28, 6]} />
            <meshStandardMaterial color="#3f8a3a" />
          </mesh>
          {Array.from({ length: 6 }, (_, i) => {
            const a = (i * Math.PI) / 3
            return (
              <mesh key={i} position={[Math.cos(a) * 0.045, 0.29, Math.sin(a) * 0.045]} rotation-x={-Math.PI / 2}>
                <circleGeometry args={[0.035, 10]} />
                <meshStandardMaterial color={i % 2 ? "#f28fb5" : "#ffb347"} side={2} emissive="#ff9a5a" emissiveIntensity={0.25} />
              </mesh>
            )
          })}
          <mesh position={[0, 0.295, 0]}>
            <sphereGeometry args={[0.022, 10, 8]} />
            <meshStandardMaterial color="#ffd166" emissive="#ffb347" emissiveIntensity={0.6} />
          </mesh>
        </group>
      )}
    </group>
  )
}

function starShape(r: number) {
  const s = new Shape()
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5
    const rad = i % 2 ? r * 0.45 : r
    const x = Math.cos(a) * rad
    const y = Math.sin(a) * rad
    if (i === 0) s.moveTo(x, y)
    else s.lineTo(x, y)
  }
  s.closePath()
  return s
}

/** The cabin door, covered in paper star charts. The new chart hangs at eye level. */
function CabinDoor({ stars, ranks }: { stars: StarColour[]; ranks: (Rank | null)[] }) {
  const shape = useMemo(() => starShape(0.07), [])
  return (
    <group position={[-0.25, 0, -1.97]} name="chart">
      {/* Door frame and leaf */}
      <mesh position={[0, 1.1, 0]}>
        <boxGeometry args={[1.2, 2.25, 0.04]} />
        <meshStandardMaterial color={RIB} metalness={0.6} roughness={0.4} />
      </mesh>
      <mesh position={[0, 1.08, 0.025]}>
        <planeGeometry args={[1.05, 2.1]} />
        <meshStandardMaterial color="#2f261d" metalness={0.4} roughness={0.6} />
      </mesh>
      {/* Older charts pinned around the edges, slightly crooked */}
      {[[-0.32, 0.55, 0.08], [0.33, 0.6, -0.06], [-0.3, 1.95, -0.05]].map(([x, y, r], i) => (
        <mesh key={i} position={[x, y, 0.03]} rotation-z={r}>
          <planeGeometry args={[0.36, 0.44]} />
          <meshStandardMaterial color="#d8c9a6" />
        </mesh>
      ))}
      {/* Today's chart at eye level */}
      <group position={[0.05, 1.35, 0.035]}>
        <mesh>
          <planeGeometry args={[0.86, 0.86]} />
          <meshStandardMaterial color="#efe3c6" />
        </mesh>
        {Array.from({ length: CHART_SLOTS }, (_, i) => {
          const colour = stars[i]
          const x = -0.3 + (i % 5) * 0.15
          const y = 0.25 - Math.floor(i / 5) * 0.22
          return (
            <mesh key={i} position={[x, y, 0.005]} scale={RANK_SCALE[ranks[i] ?? 2]}>
              <shapeGeometry args={[shape]} />
              <meshStandardMaterial
                color={colour ? STAR_COLOURS[colour] : "#d3c4a0"}
                emissive={colour ? STAR_COLOURS[colour] : "#000000"}
                emissiveIntensity={colour ? 0.7 : 0}
              />
            </mesh>
          )
        })}
      </group>
      {/* Handle */}
      <mesh position={[0.42, 1.0, 0.05]}>
        <boxGeometry args={[0.04, 0.22, 0.04]} />
        <meshStandardMaterial color={AMBER} metalness={0.8} roughness={0.3} />
      </mesh>
    </group>
  )
}

/** Porthole: the village far below while in orbit; the course chosen changes it for good. */
/** Voyage 2, Flower-Song: each quest's bloom, its colour and its place on the porthole frame (angle). */
const BLOOMS: Record<string, { colour: string; angle: number }> = {
  "q-flower-notice": { colour: "#ffb347", angle: Math.PI * 0.85 }, // amber poppy
  "q-flower-line": { colour: "#6f8cff", angle: Math.PI * 0.15 }, // bluebell
  "q-flower-rest": { colour: "#ffd23f", angle: Math.PI * 1.25 }, // sunflower
  "q-flower-water": { colour: "#f5f0ff", angle: Math.PI * 1.75 }, // water lily
  "q-flower-air": { colour: "#9be37a", angle: Math.PI * 1.5 }, // clover
  "q-flower-right": { colour: "#e2324f", angle: Math.PI * 0.5 }, // rose
}

function Porthole({ view, blooms = [], animate }: { view: CabinScene["porthole"]; blooms?: string[]; animate: boolean }) {
  const swaying = useRef<Group>(null)
  useFrame(({ clock }) => {
    if (swaying.current) swaying.current.rotation.z = animate ? Math.sin(clock.getElapsedTime() * 0.8) * 0.03 : 0
  })
  const orbitSky = useMemo(() => portholeSky(false), [])
  const tavernSky = useMemo(() => portholeSky(true), [])
  useEffect(() => () => {
    orbitSky.dispose()
    tavernSky.dispose()
  }, [orbitSky, tavernSky])
  return (
    <group position={[0.95, 1.95, -1.96]} name="porthole">
      <mesh>
        <circleGeometry args={[0.42, 40]} />
        <meshBasicMaterial color="#05040a" />
      </mesh>
      <mesh position={[0, 0, 0.005]} rotation-z={0}>
        <circleGeometry args={[0.42, 48]} />
        <meshBasicMaterial map={view === "tavern" ? tavernSky : orbitSky} toneMapped={false} />
      </mesh>
      {/* Frame: riveted amber-brass ring */}
      <mesh position={[0, 0, 0.012]}>
        <ringGeometry args={[0.42, 0.53, 40]} />
        <meshStandardMaterial color="#6b5230" metalness={0.8} roughness={0.35} />
      </mesh>
      {Array.from({ length: 12 }, (_, i) => {
        const a = (i * Math.PI) / 6
        return (
          <mesh key={i} position={[Math.cos(a) * 0.475, Math.sin(a) * 0.475, 0.016]}>
            <circleGeometry args={[0.012, 6]} />
            <meshBasicMaterial color={AMBER} />
          </mesh>
        )
      })}
      {/* Flower course: blooms ring the porthole */}
      {view === "flower" &&
        Array.from({ length: 14 }, (_, i) => {
          const a = (i * Math.PI) / 7
          return (
            <group key={i} position={[Math.cos(a) * 0.58, Math.sin(a) * 0.58, 0.03]}>
              <mesh>
                <circleGeometry args={[0.055, 10]} />
                <meshStandardMaterial color={["#f28fb5", "#ffb347", "#e64a6b", "#ffd166"][i % 4]} emissive="#ff9a5a" emissiveIntensity={0.2} />
              </mesh>
              <mesh position={[0, 0, 0.002]}>
                <circleGeometry args={[0.018, 8]} />
                <meshBasicMaterial color="#5a3a10" />
              </mesh>
            </group>
          )
        })}
      {/* Flower-Song: one big bloom per quest done; three or more make a garden */}
      <group ref={swaying} name="porthole-blooms">
        {blooms.map((id) => {
          const b = BLOOMS[id]
          if (!b) return null
          return (
            <group key={id} position={[Math.cos(b.angle) * 0.6, Math.sin(b.angle) * 0.6, 0.05]}>
              {Array.from({ length: 6 }, (_, k) => (
                <mesh key={k} position={[Math.cos((k * Math.PI) / 3) * 0.06, Math.sin((k * Math.PI) / 3) * 0.06, 0]}>
                  <circleGeometry args={[0.055, 10]} />
                  <meshStandardMaterial color={b.colour} emissive={b.colour} emissiveIntensity={0.25} />
                </mesh>
              ))}
              <mesh position={[0, 0, 0.003]}>
                <circleGeometry args={[0.04, 10]} />
                <meshBasicMaterial color="#6a3f12" />
              </mesh>
            </group>
          )
        })}
        {blooms.length >= 3 &&
          Array.from({ length: 10 }, (_, i) => {
            const a = (i * Math.PI) / 5 + 0.3
            return (
              <mesh key={`vine${i}`} position={[Math.cos(a) * 0.72, Math.sin(a) * 0.72, 0.04]} rotation-z={a}>
                <circleGeometry args={[0.06, 3]} />
                <meshStandardMaterial color="#4f9a45" />
              </mesh>
            )
          })}
      </group>
      {view === "flower" &&
        Array.from({ length: 7 }, (_, i) => {
          const a = (i * Math.PI * 2) / 7 + 0.2
          return (
            <mesh key={`leaf${i}`} position={[Math.cos(a) * 0.66, Math.sin(a) * 0.66, 0.025]} rotation-z={a}>
              <circleGeometry args={[0.04, 3]} />
              <meshStandardMaterial color="#3f8a3a" />
            </mesh>
          )
        })}
    </group>
  )
}

/**
 * The view out of the porthole, painted once: deep space with amber stars, the
 * curve of the planet below and the village lights. Drawn in 2D so it is
 * clipped to the round glass. The tavern course picks out its warm light.
 */
function portholeSky(tavern: boolean): CanvasTexture {
  const c = document.createElement("canvas")
  c.width = c.height = 256
  const g = c.getContext("2d")
  if (g) {
    const bg = g.createRadialGradient(150, 70, 10, 128, 128, 180)
    bg.addColorStop(0, "#2a1a3a")
    bg.addColorStop(1, "#05040a")
    g.fillStyle = bg
    g.fillRect(0, 0, 256, 256)
    for (let i = 0; i < 70; i++) {
      const x = (i * 97) % 256
      const y = (i * 61) % 170
      g.fillStyle = i % 5 ? "#fff1d6" : "#ffb347"
      g.fillRect(x, y, i % 7 ? 1.5 : 2.5, i % 7 ? 1.5 : 2.5)
    }
    const planet = g.createLinearGradient(0, 170, 0, 256)
    planet.addColorStop(0, "#2f6a8f")
    planet.addColorStop(1, "#0d2234")
    g.fillStyle = planet
    g.beginPath()
    g.arc(128, 470, 300, 0, Math.PI * 2)
    g.fill()
    g.strokeStyle = "rgba(160,210,255,0.5)"
    g.lineWidth = 3
    g.stroke()
    const lights = [[100, 186], [118, 182], [132, 180], [146, 183], [160, 188]]
    lights.forEach(([x, y], i) => {
      g.fillStyle = tavern && i === 2 ? "#ff8a2a" : "#ffd98a"
      g.beginPath()
      g.arc(x, y, tavern && i === 2 ? 5 : 2.5, 0, Math.PI * 2)
      g.fill()
    })
  }
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  return t
}

/** Desk with Edworthy's flask and his list: unrolled across the floor, or rolled up once work starts. */
function Desk({ listRolled, animate }: { listRolled: boolean; animate: boolean }) {
  const scroll = useRef<Group>(null)
  const unroll = useRef(listRolled ? 0 : 1)
  useFrame((_, dt) => {
    const target = listRolled ? 0 : 1
    unroll.current = animate ? unroll.current + (target - unroll.current) * (1 - Math.exp(-2 * dt)) : target
    if (scroll.current) {
      const u = Math.max(0.001, unroll.current)
      scroll.current.scale.set(1, u, u)
      scroll.current.visible = u > 0.02
    }
  })
  return (
    <group position={[1.68, 0, -1.45]} name="desk">
      <mesh position={[0, 0.8, 0]}>
        <boxGeometry args={[1.3, 0.08, 0.75]} />
        <meshStandardMaterial color="#4a3324" roughness={0.7} />
      </mesh>
      {[-0.58, 0.58].map((x) => (
        <mesh key={x} position={[x, 0.4, 0]}>
          <boxGeometry args={[0.07, 0.8, 0.65]} />
          <meshStandardMaterial color="#2e2017" />
        </mesh>
      ))}
      {/* Lamp */}
      <mesh position={[0.5, 1.05, -0.2]}>
        <coneGeometry args={[0.14, 0.2, 14, 1, true]} />
        <meshStandardMaterial color="#6b5230" emissive="#ffb347" emissiveIntensity={0.9} side={2} />
      </mesh>
      <mesh position={[0.5, 0.92, -0.2]}>
        <cylinderGeometry args={[0.015, 0.015, 0.22, 6]} />
        <meshStandardMaterial color="#6b5230" />
      </mesh>
      <pointLight position={[0.45, 1.0, -0.05]} intensity={2} distance={2.4} color="#ffc773" />
      {/* Edworthy's flask */}
      <mesh position={[-0.45, 0.93, -0.15]}>
        <cylinderGeometry args={[0.06, 0.06, 0.18, 14]} />
        <meshStandardMaterial color="#c9ccd4" metalness={0.9} roughness={0.2} />
      </mesh>
      {/* The list, rolled */}
      <mesh position={[-0.05, 0.88, 0.2]} rotation-z={Math.PI / 2}>
        <cylinderGeometry args={[listRolled ? 0.06 : 0.035, listRolled ? 0.06 : 0.035, 0.5, 14]} />
        <meshStandardMaterial color="#efe3c6" />
      </mesh>
      {/* The list, unrolled: over the desk edge, down and across the floor towards you */}
      <group ref={scroll} position={[-0.05, 0, 0.38]}>
        <mesh position={[0, 0.42, 0]}>
          <planeGeometry args={[0.3, 0.84]} />
          <meshStandardMaterial color="#efe3c6" side={2} />
        </mesh>
        <mesh position={[-0.1, 0.006, 0.8]} rotation-x={-Math.PI / 2} rotation-z={0.15}>
          <planeGeometry args={[0.3, 1.6]} />
          <meshStandardMaterial color="#efe3c6" side={2} />
        </mesh>
        {/* Lines of handwriting */}
        {Array.from({ length: 12 }, (_, i) => (
          <mesh key={i} position={[(i % 2) * 0.02 - 0.02 - i * 0.017, 0.008, 0.1 + i * 0.13]} rotation-x={-Math.PI / 2} rotation-z={0.15}>
            <planeGeometry args={[0.2 - (i % 3) * 0.04, 0.01]} />
            <meshBasicMaterial color="#5a4632" />
          </mesh>
        ))}
      </group>
    </group>
  )
}

/** The galley hatch on the right wall. Robert's spell briefly brings back yesterday's washing-up. */
function GalleyHatch({ open, animate }: { open: boolean; animate: boolean }) {
  const [flicker, setFlicker] = useState(false)
  const was = useRef(open)
  useEffect(() => {
    if (open && !was.current && animate) {
      setFlicker(true)
      const t = setTimeout(() => setFlicker(false), 2600)
      was.current = open
      return () => clearTimeout(t)
    }
    was.current = open
  }, [open, animate])
  const plates = useRef<Group>(null)
  useFrame(({ clock }) => {
    if (plates.current) plates.current.visible = flicker && Math.sin(clock.getElapsedTime() * 18) > -0.3
  })
  return (
    <group position={[2.25, 0, -0.35]} rotation-y={-Math.PI / 3.2} name="hatch">
      <mesh position={[0, 1.1, 0]}>
        <boxGeometry args={[1.2, 2.25, 0.05]} />
        <meshStandardMaterial color={RIB} metalness={0.6} roughness={0.4} />
      </mesh>
      <mesh position={[0, 1.08, 0.02]}>
        <planeGeometry args={[1.0, 2.05]} />
        <meshBasicMaterial color={open ? "#2a1a0c" : "#0c0a08"} />
      </mesh>
      {open && <pointLight position={[0, 1.4, -0.5]} intensity={2.5} distance={3.5} color="#ffb347" />}
      <Ease to={open ? [0.98, 1.08, 0.05] : [0, 1.08, 0.05]} animate={animate} speed={2.5}>
        <mesh>
          <boxGeometry args={[0.98, 2.04, 0.05]} />
          <meshStandardMaterial color="#3d3126" metalness={0.55} roughness={0.45} />
        </mesh>
        <mesh position={[-0.32, 0, 0.03]}>
          <boxGeometry args={[0.05, 0.3, 0.03]} />
          <meshStandardMaterial color={AMBER} metalness={0.8} roughness={0.3} />
        </mesh>
        {!open && (
          <mesh position={[0, 0.5, 0.03]} rotation-z={0.5}>
            <planeGeometry args={[0.5, 0.06]} />
            <meshBasicMaterial color="#c0532f" />
          </mesh>
        )}
      </Ease>
      {/* Yesterday's washing-up, back for a moment */}
      <group ref={plates} position={[0, 0, 0.5]} visible={false}>
        {Array.from({ length: 6 }, (_, i) => (
          <mesh key={i} position={[(i % 2) * 0.05, 0.06 + i * 0.05, 0]}>
            <cylinderGeometry args={[0.18, 0.16, 0.03, 20]} />
            <meshStandardMaterial color="#d9d3c2" />
          </mesh>
        ))}
        <mesh position={[0.3, 0.12, 0.05]}>
          <cylinderGeometry args={[0.06, 0.05, 0.14, 12]} />
          <meshStandardMaterial color="#8d6a4a" />
        </mesh>
      </group>
    </group>
  )
}

/** A bench with the only clean towel and, underneath it all along, a second towel. */
function TowelBench() {
  return (
    <group position={[-1.75, 0, 0.75]} name="towels">
      <mesh position={[0, 0.25, 0]}>
        <boxGeometry args={[0.7, 0.5, 1.6]} />
        <meshStandardMaterial color="#2b231b" metalness={0.5} roughness={0.5} />
      </mesh>
      <mesh position={[0, 0.53, -0.35]}>
        <boxGeometry args={[0.55, 0.06, 0.6]} />
        <meshStandardMaterial color="#f3ecdf" roughness={1} />
      </mesh>
      <mesh position={[0, 0.53, 0.35]}>
        <boxGeometry args={[0.55, 0.06, 0.6]} />
        <meshStandardMaterial color="#c7dbe8" roughness={1} />
      </mesh>
    </group>
  )
}

/** Bob the Green Cat, curled up. Ears, tail and the direction of her stare carry the joke. */
export function Bob({ animate }: { animate: boolean }) {
  const body = useRef<Group>(null)
  const tail = useRef<Group>(null)
  useFrame(({ clock }) => {
    if (!animate) return
    const t = clock.getElapsedTime()
    if (body.current) body.current.scale.y = 1 + Math.sin(t * 1.6) * 0.04
    if (tail.current) tail.current.rotation.y = Math.sin(t * 0.9) * 0.25
  })
  const fur = "#5fae3a"
  return (
    <group name="bob" rotation-y={Math.PI / 5}>
      <group ref={body}>
        <mesh position={[0, 0.12, 0]} scale={[1.25, 0.75, 1]}>
          <sphereGeometry args={[0.2, 18, 14]} />
          <meshStandardMaterial color={fur} roughness={1} />
        </mesh>
      </group>
      <mesh position={[0.2, 0.2, 0.08]}>
        <sphereGeometry args={[0.12, 16, 12]} />
        <meshStandardMaterial color={fur} roughness={1} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[0.22, 0.32, 0.08 + s * 0.065]} rotation-x={s * 0.25}>
          <coneGeometry args={[0.04, 0.09, 4]} />
          <meshStandardMaterial color="#4c9430" roughness={1} />
        </mesh>
      ))}
      {/* Closed eyes: two short dark arcs */}
      {[-1, 1].map((s) => (
        <mesh key={`eye${s}`} position={[0.31, 0.22, 0.08 + s * 0.045]} rotation-y={Math.PI / 2}>
          <planeGeometry args={[0.035, 0.008]} />
          <meshBasicMaterial color="#1a2a10" />
        </mesh>
      ))}
      <mesh position={[0.315, 0.19, 0.08]}>
        <sphereGeometry args={[0.012, 8, 6]} />
        <meshStandardMaterial color="#e8879a" />
      </mesh>
      <group ref={tail} position={[-0.22, 0.08, 0]}>
        <mesh rotation-x={Math.PI / 2} position={[0.05, 0, 0.12]}>
          <torusGeometry args={[0.16, 0.035, 8, 16, Math.PI]} />
          <meshStandardMaterial color="#4c9430" roughness={1} />
        </mesh>
      </group>
    </group>
  )
}

/** A line of small paw prints across the floor. */
export function PawTrail({ from, to, colour, glow = false }: { from: [number, number, number]; to: [number, number, number]; colour: string; glow?: boolean }) {
  const steps = 9
  const angle = Math.atan2(to[0] - from[0], to[2] - from[2])
  return (
    <group name="paw-prints">
      {Array.from({ length: steps }, (_, i) => {
        const t = (i + 0.5) / steps
        const side = i % 2 ? 0.06 : -0.06
        const x = from[0] + (to[0] - from[0]) * t + Math.cos(angle) * side
        const z = from[2] + (to[2] - from[2]) * t - Math.sin(angle) * side
        return (
          <group key={i} position={[x, from[1], z]} rotation-y={angle}>
            <mesh rotation-x={-Math.PI / 2}>
              <circleGeometry args={[0.04, 10]} />
              <meshBasicMaterial color={colour} toneMapped={!glow} transparent opacity={glow ? 0.95 : 0.7} />
            </mesh>
            {[-0.035, 0, 0.035].map((dx) => (
              <mesh key={dx} rotation-x={-Math.PI / 2} position={[dx, 0, 0.055]}>
                <circleGeometry args={[0.014, 8]} />
                <meshBasicMaterial color={colour} toneMapped={!glow} transparent opacity={glow ? 0.95 : 0.7} />
              </mesh>
            ))}
          </group>
        )
      })}
    </group>
  )
}

/**
 * The intercom screen on the back wall: whoever gives the next task, playing
 * their clip (or their still with reduced motion). Crew without a portrait yet
 * show the view from the bridge. If media cannot load the screen stays dark;
 * it never throws, so a missing file cannot push the player off the ship.
 */
export function CrewScreen({
  who,
  clipKey,
  animate,
  position = [-1.72, 1.55, -1.95],
  rotationY = 0,
}: {
  who: string
  clipKey: string
  animate: boolean
  position?: [number, number, number]
  rotationY?: number
}) {
  const portrait = portraitFor(who)
  const clip = portrait ? clipFor(portrait, clipKey) : SHIP_VIEW
  const texture = useClipTexture(clip, animate)
  return (
    <group position={position} rotation-y={rotationY} name="crew-screen" userData={{ crew: portrait?.id ?? null }}>
      <mesh position={[0, 0, -0.01]}>
        <boxGeometry args={[0.92, 0.56, 0.03]} />
        <meshStandardMaterial color="#3a2a14" metalness={0.6} roughness={0.4} emissive="#e0a64a" emissiveIntensity={0.15} />
      </mesh>
      <mesh position={[0, 0, 0.01]}>
        <planeGeometry args={[0.8, 0.45]} />
        {texture ? <meshBasicMaterial map={texture} toneMapped={false} /> : <meshBasicMaterial color="#07051a" />}
      </mesh>
      <pointLight position={[0, 0, 0.4]} intensity={0.8} distance={1.6} color="#ffcf8a" />
    </group>
  )
}

/** A texture for a clip: the playing video, or the still. Null until loaded or if loading fails. */
function useClipTexture(clip: PortraitClip, animate: boolean): Texture | null {
  const [texture, setTexture] = useState<Texture | null>(null)
  useEffect(() => {
    let live = true
    let tex: Texture | null = null
    let video: HTMLVideoElement | null = null
    const ready = (t: Texture) => {
      if (!live || tex) return t.dispose()
      t.colorSpace = SRGBColorSpace
      tex = t
      setTexture(t)
    }
    if (animate && clip.video) {
      video = document.createElement("video")
      video.muted = true
      video.loop = true
      video.playsInline = true
      video.setAttribute("playsinline", "")
      video.crossOrigin = "anonymous"
      video.preload = "auto"
      video.src = clip.video
      const v = video
      v.addEventListener("loadeddata", () => ready(new VideoTexture(v)), { once: true })
      v.play().catch(() => {
        // Autoplay refused: fall back to the still.
        if (live && !tex) new TextureLoader().load(clip.still, ready, undefined, () => {})
      })
    } else {
      new TextureLoader().load(clip.still, ready, undefined, () => {})
    }
    return () => {
      live = false
      setTexture(null)
      tex?.dispose()
      if (video) {
        video.pause()
        video.removeAttribute("src")
        video.load()
      }
    }
  }, [clip.video, clip.still, animate])
  return texture
}

function usePrefersReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)"
  const [reduced] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches)
  return reduced
}

export interface CallStatus {
  /** What the call is doing, e.g. "In call with 2 crew". Shown verbatim. */
  label: string
  muted: boolean
  onToggleMute: () => void
}

export interface RavenAboardProps {
  onLeave: () => void
  /** Where the player is, in the bar. Defaults to “Aboard The Raven”. */
  title?: string
  /** In a room other than the cabin: go back to it. Shown in the bar, so the way back is always in view. */
  onCabin?: () => void
  call?: CallStatus
  /** The ship log (RavenPanel). */
  children?: ReactNode
}

/**
 * HTML layer while aboard. Escape or the button leaves. Pointer and wheel
 * events stop here so nothing reaches the world tools underneath.
 */
export function RavenAboard({ onLeave, title = "Aboard The Raven", onCabin, call, children }: RavenAboardProps) {
  const leaveRef = useRef(onLeave)
  leaveRef.current = onLeave
  const leaveButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") leaveRef.current()
    }
    window.addEventListener("keydown", onKey)
    leaveButton.current?.focus({ preventScroll: true })
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()
  const view = useWindowSize()
  const bar = useRef<HTMLDivElement>(null)
  const top = useBarHeight()
  useLayoutEffect(() => {
    const el = bar.current
    if (!el) return
    const measure = () => barHeight.set(el.getBoundingClientRect().height)
    measure()
    if (typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const inset = aboardInset(view.width, view.height, top)
  const panelPlace: CSSProperties = inset.right
    ? { top, right: 0, bottom: 0, width: inset.right, borderRadius: "12px 0 0 0" }
    : { left: 0, right: 0, bottom: 0, height: inset.bottom, borderRadius: "12px 12px 0 0" }
  const block = { onPointerDown: stop, onPointerUp: stop, onClick: stop, onWheel: stop, onContextMenu: stop }

  // The overlay itself lets pointer events through to the cabin (its props are
  // clickable); only the bar and the log catch them, so nothing reaches world tools.
  return (
    <div role="region" aria-label="Aboard The Raven" style={overlayStyle}>
      <div ref={bar} style={barStyle} {...block}>
        <strong style={{ fontSize: 17, color: "#e9a94c" }}>{title}</strong>
        <span style={{ flex: 1 }} />
        {call && (
          <span style={callStyle} role="status" aria-live="polite">
            <span aria-hidden style={{ color: call.muted ? "#e0565f" : "#5fe08a" }}>●</span> {call.label}
            {call.muted ? " · muted" : ""}
            <button type="button" style={buttonStyle} aria-pressed={call.muted} onClick={call.onToggleMute}>
              {call.muted ? "Unmute" : "Mute"}
            </button>
          </span>
        )}
        {onCabin && (
          <button type="button" style={buttonStyle} onClick={onCabin}>
            Back to cabin
          </button>
        )}
        <button ref={leaveButton} type="button" style={{ ...buttonStyle, ...leaveStyle }} onClick={onLeave}>
          Leave the ship
        </button>
      </div>
      {children && (
        <div data-raven-log="" style={{ ...panelStyle, ...panelPlace }} {...block}>
          {children}
        </div>
      )}
    </div>
  )
}

const overlayStyle: CSSProperties = {
  position: "absolute",
  inset: 0,
  display: "flex",
  flexDirection: "column",
  font: "15px system-ui, sans-serif",
  color: "#ece8f7",
  zIndex: 30,
  pointerEvents: "none",
}

const barStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 8,
  padding: "10px 12px",
  minHeight: 64,
  boxSizing: "border-box",
  background: "rgba(18,14,11,0.92)",
  borderBottom: "1px solid #4a3a26",
  color: "#f6ecd9",
  pointerEvents: "auto",
}

const callStyle: CSSProperties = { display: "inline-flex", alignItems: "center", gap: 6, color: "#d2bf9f" }

const buttonStyle: CSSProperties = {
  font: "inherit",
  minHeight: 44,
  minWidth: 44,
  padding: "8px 14px",
  borderRadius: 8,
  border: "1px solid #6b5230",
  background: "#2d241a",
  color: "#f6ecd9",
  cursor: "pointer",
}

const leaveStyle: CSSProperties = { background: "#5fe08a", color: "#0b2414", border: "none", fontWeight: 600 }

const panelStyle: CSSProperties = {
  position: "absolute",
  boxSizing: "border-box",
  padding: 12,
  overflow: "auto",
  overscrollBehavior: "contain",
  background: "rgba(18,14,11,0.94)",
  borderTop: "1px solid #4a3a26",
  borderLeft: "1px solid #4a3a26",
  color: "#f6ecd9",
  pointerEvents: "auto",
  touchAction: "auto",
}

function useWindowSize() {
  const get = () => ({ width: typeof window === "undefined" ? 1280 : window.innerWidth, height: typeof window === "undefined" ? 800 : window.innerHeight })
  const [size, setSize] = useState(get)
  useEffect(() => {
    const on = () => setSize(get())
    window.addEventListener("resize", on)
    return () => window.removeEventListener("resize", on)
  }, [])
  return size
}
