/**
 * The Raven · dock beacon for the Brain village (Voyage 1, task 4).
 *
 * Lobby-only. Draws a boarding beacon and a miniature of The Raven at a
 * local-space anchor, and checks proximity against that same anchor. Boarding
 * needs an explicit tap on the prompt or the E key: walking into range never
 * boards on its own.
 */
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react"
import { useFrame, useThree } from "@react-three/fiber"
import { Html } from "@react-three/drei"
import type { Group, Mesh, Vector3 } from "three"
import { DOCK_RADIUS, boardingReason, inRange, type Anchor, type BoardingContext } from "../../../lib/raven/boarding"

export interface RavenDockProps {
  onBoard: () => void
  /** Dock position in the village's local space (x, z). */
  anchor?: Anchor
  radius?: number
  /** Player's world position. Defaults to the active camera. */
  player?: RefObject<Vector3 | null>
  /** Everything except range, which the dock measures itself. */
  status?: Omit<BoardingContext, "atDock">
  /** Reports range changes so the scene can pass `atDock` to its own checks. */
  onRangeChange?: (atDock: boolean) => void
  reducedMotion?: boolean
  /** False while aboard or in a menu: hides the prompt and ignores E. */
  active?: boolean
  /** Size of The Raven above the dock. 1 is the old 2 m model; the default makes her about 38 m long. */
  shipScale?: number
  /** Height of the ship's keel above the dock, in metres. High enough to clear the village. */
  shipHeight?: number
  /** Where The Raven hovers, relative to the dock (x, z metres), so a host can keep her clear of the jetty, boats and paths. */
  shipOffset?: Anchor
  /** Which way her beak points, in radians around the vertical axis. */
  shipHeading?: number
}

/** Ship-sized by default: about 38 m from beak to engines (bobdub, 20 December 2026). */
export const RAVEN_SHIP_SCALE = 18
export const RAVEN_SHIP_HEIGHT = 22

const LOBBY: Omit<BoardingContext, "atDock"> = { lobby: true, onBoat: false, placing: false }

export function RavenDock({
  onBoard,
  anchor = [6, -4],
  radius = DOCK_RADIUS,
  player,
  status = LOBBY,
  onRangeChange,
  reducedMotion = false,
  active = true,
  shipScale = RAVEN_SHIP_SCALE,
  shipHeight = RAVEN_SHIP_HEIGHT,
  shipOffset = [0, 0],
  shipHeading = 0,
}: RavenDockProps) {
  const camera = useThree((s) => s.camera)
  const [atDock, setAtDock] = useState(false)
  const ring = useRef<Mesh>(null)
  const ship = useRef<Group>(null)

  useFrame(({ clock }) => {
    const p = player?.current ?? camera.position
    const near = inRange([p.x, p.z], anchor, radius)
    if (near !== atDock) {
      setAtDock(near)
      onRangeChange?.(near)
    }
    if (reducedMotion) return
    const t = clock.getElapsedTime()
    if (ring.current) ring.current.scale.setScalar(1 + 0.08 * Math.sin(t * 2))
    if (ship.current) ship.current.position.y = shipHeight + 0.12 * shipScale * Math.sin(t * 0.6)
  })

  const context: BoardingContext = { ...status, atDock }
  const reason = boardingReason(context)
  const board = () => {
    if (!boardingReason(context)) onBoard()
  }

  // E key boards only while allowed. The listener is re-bound with fresh state
  // and removed on unmount, so repeated mounts never stack handlers.
  const boardRef = useRef(board)
  boardRef.current = board
  useEffect(() => {
    if (!status.lobby || !active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.key.toLowerCase() !== "e") return
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      boardRef.current()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [status.lobby, active])

  if (!status.lobby) return null

  return (
    <group position={[anchor[0], 0, anchor[1]]} name="raven-dock">
      {/* Dock boards */}
      <mesh position={[0, 0.05, 0]} receiveShadow>
        <boxGeometry args={[3.2, 0.1, 2.2]} />
        <meshStandardMaterial color="#6b4f35" />
      </mesh>
      {/* Range ring, drawn at the same anchor the proximity check uses */}
      <mesh ref={ring} rotation-x={-Math.PI / 2} position={[0, 0.12, 0]}>
        <ringGeometry args={[radius - 0.12, radius, 48]} />
        <meshBasicMaterial color={atDock ? "#5fe08a" : "#8b84ad"} transparent opacity={0.7} />
      </mesh>
      {/* Beacon post and lamp, emissive so it reads at night */}
      <mesh position={[-1.2, 0.7, 0.8]}>
        <cylinderGeometry args={[0.06, 0.08, 1.3, 8]} />
        <meshStandardMaterial color="#2c2450" />
      </mesh>
      <mesh position={[-1.2, 1.45, 0.8]}>
        <sphereGeometry args={[0.16, 16, 12]} />
        <meshStandardMaterial color="#5fe08a" emissive="#5fe08a" emissiveIntensity={atDock ? 2.5 : 1.2} />
      </mesh>
      <pointLight position={[-1.2, 1.6, 0.8]} color="#5fe08a" intensity={atDock ? 3 : 1.5} distance={6} />
      {/* The Raven herself, hovering over the dock at full size, with a faint
          amber beam down to the beacon so it is clear where to board. */}
      <group ref={ship} position={[shipOffset[0], shipHeight, shipOffset[1]]} rotation-y={shipHeading} scale={shipScale}>
        <RavenMiniature />
      </group>
      <mesh position={[shipOffset[0], shipHeight / 2, shipOffset[1]]}>
        <cylinderGeometry args={[0.35 * shipScale * 0.1, radius * 0.9, shipHeight, 24, 1, true]} />
        <meshBasicMaterial color="#ffb347" transparent opacity={0.08} depthWrite={false} side={2} toneMapped={false} />
      </mesh>
      {active && <Html position={[0, 2.8, 0]} center zIndexRange={[20, 0]}>
        <div style={promptStyle}>
          {reason ? (
            <span role="status">{reason}</span>
          ) : (
            <button type="button" onClick={board} style={boardButtonStyle}>
              Board The Raven <kbd style={kbdStyle}>E</kbd>
            </button>
          )}
        </div>
      </Html>}
    </group>
  )
}

/**
 * The Raven in miniature, after the hull reference: a dark, low hull of
 * overlapping plates, the curve of a hooked beak, an amber eye and twin amber
 * engine glows. Simple original geometry; reads as a silhouette by day and
 * by its amber lights at night.
 */
export function RavenMiniature() {
  const hull = "#191512"
  const plate = "#2a221b"
  const amber = "#ffb347"
  return (
    <group scale={1.05} rotation-y={Math.PI / 6} name="raven-miniature">
      {/* Long low hull */}
      <mesh scale={[1.6, 0.42, 0.55]}>
        <sphereGeometry args={[0.6, 24, 16]} />
        <meshStandardMaterial color={hull} metalness={0.55} roughness={0.45} />
      </mesh>
      {/* Overlapping feather plates along the back */}
      {Array.from({ length: 6 }, (_, i) => (
        <mesh key={i} position={[0.55 - i * 0.24, 0.2, 0]} rotation-z={-0.25} scale={[1, 0.25, 0.9]}>
          <sphereGeometry args={[0.22, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <meshStandardMaterial color={i % 2 ? plate : hull} metalness={0.6} roughness={0.4} />
        </mesh>
      ))}
      {/* Head and hooked beak */}
      <mesh position={[0.95, 0.06, 0]} scale={[1, 0.7, 0.7]}>
        <sphereGeometry args={[0.26, 16, 12]} />
        <meshStandardMaterial color={hull} metalness={0.55} roughness={0.45} />
      </mesh>
      <mesh position={[1.3, -0.02, 0]} rotation-z={-Math.PI / 2 - 0.35}>
        <coneGeometry args={[0.13, 0.55, 12]} />
        <meshStandardMaterial color={plate} metalness={0.6} roughness={0.35} />
      </mesh>
      <mesh position={[1.52, -0.14, 0]} rotation-z={-0.9}>
        <coneGeometry args={[0.05, 0.16, 8]} />
        <meshStandardMaterial color={plate} metalness={0.6} roughness={0.35} />
      </mesh>
      {/* Amber eye on each side */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[1.04, 0.12, s * 0.15]}>
          <sphereGeometry args={[0.045, 12, 8]} />
          <meshStandardMaterial color={amber} emissive={amber} emissiveIntensity={2.5} toneMapped={false} />
        </mesh>
      ))}
      {/* Swept wings */}
      {[-1, 1].map((s) => (
        <mesh key={`w${s}`} position={[-0.2, -0.05, s * 0.55]} rotation-y={s * 0.5} scale={[1, 0.08, 1]}>
          <boxGeometry args={[0.9, 0.5, 0.55]} />
          <meshStandardMaterial color={plate} metalness={0.55} roughness={0.45} />
        </mesh>
      ))}
      {/* Rows of small amber windows */}
      {Array.from({ length: 7 }, (_, i) => (
        <mesh key={`win${i}`} position={[0.6 - i * 0.2, -0.02, 0.33]}>
          <boxGeometry args={[0.06, 0.025, 0.01]} />
          <meshBasicMaterial color={amber} toneMapped={false} />
        </mesh>
      ))}
      {/* Twin engines */}
      {[-1, 1].map((s) => (
        <mesh key={`e${s}`} position={[-0.98, 0, s * 0.14]} rotation-z={Math.PI / 2}>
          <cylinderGeometry args={[0.09, 0.12, 0.16, 12]} />
          <meshStandardMaterial color={amber} emissive={amber} emissiveIntensity={2} toneMapped={false} />
        </mesh>
      ))}
    </group>
  )
}

const promptStyle: CSSProperties = {
  font: "15px system-ui, sans-serif",
  color: "#ece8f7",
  background: "rgba(26,20,48,0.92)",
  border: "1px solid #332a52",
  borderRadius: 10,
  padding: "8px 12px",
  width: "max-content",
  maxWidth: 240,
  textAlign: "center",
}

const boardButtonStyle: CSSProperties = {
  font: "inherit",
  fontWeight: 600,
  minHeight: 44,
  minWidth: 44,
  padding: "8px 14px",
  borderRadius: 8,
  border: "none",
  background: "#5fe08a",
  color: "#0b2414",
  cursor: "pointer",
}

const kbdStyle: CSSProperties = {
  marginLeft: 6,
  padding: "0 6px",
  borderRadius: 4,
  border: "1px solid #0b2414",
  fontSize: 12,
}
