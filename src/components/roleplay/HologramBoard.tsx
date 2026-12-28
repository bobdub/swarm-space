// Dev preview tools tag JSX with data-* attributes; keep R3F from choking on them.
import '@/lib/three/devAttributeShield';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { BrainCanvasBoundary } from '@/components/brain/BrainCanvasBoundary';
import { useAdaptiveFrameRate } from '@/hooks/useAdaptiveFrameRate';
import { hasWebGLSupport } from '@/lib/brain/webglSupport';
import { STYLES, type StyleId } from '@/lib/roleplay/character';
import { toPlace, type Place } from '@/lib/roleplay/globe';
import { SQUARE_COLUMNS, SQUARE_ROWS, type Square } from '@/lib/roleplay/squares';
import { CharacterToken } from './CharacterToken';

export interface BoardPiece {
  id: string;
  name: string;
  style: StyleId;
  place: Place;
  isSelf: boolean;
  isDm: boolean;
  /** Health left; null for the Dragon-Master, who has none. */
  health: number | null;
  /** The danger this piece stands in. */
  danger: { level: number; square: Square } | null;
}

interface Props {
  pieces: BoardPiece[];
  /** The Dragon-Master moves pieces; everyone else only looks around. */
  canMove: boolean;
  onMove: (id: string, place: Place, done: boolean) => void;
  /** Turn the hologram so this piece faces the viewer; a new object asks again. */
  focus: { id: string } | null;
}

const PIECE_SCALE = 0.2;
const TEAL = '#5eead4';
const CAMERA: [number, number, number] = [0, 0.7, 3.7];
/** The globe sits this far below the middle, as a share of the board's height: room for the pieces' names. */
const HEADROOM = 0.04;
/** On a board this low (a phone's) names take more of the height, and the view starts closer. */
const LOW_BOARD_PX = 340;
const LOW_HEADROOM = 0.12;
const CLOSE_UP = 0.9;
/** Pointer travel, in pixels, that still counts as a tap. */
const TAP_SLOP = 6;

export function HologramBoard(props: Props) {
  if (!hasWebGLSupport()) return <NoHologram />;
  return (
    <BrainCanvasBoundary fallback={<NoHologram />}>
      <Canvas
        frameloop="demand"
        dpr={[1, 1.5]}
        camera={{ position: CAMERA, fov: 42, near: 0.1, far: 30 }}
        gl={{ antialias: true, powerPreference: 'low-power' }}
        aria-label="Hologram gameboard"
      >
        <Scene {...props} />
      </Canvas>
    </BrainCanvasBoundary>
  );
}

function NoHologram() {
  return (
    <p className="grid h-full place-items-center px-6 text-center text-foreground/70">
      This browser can't draw the hologram. Voice, dice and the story still work.
    </p>
  );
}

function Scene({ pieces, canMove, onMove, focus }: Props) {
  const controls = useRef<OrbitControlsImpl>(null);
  const { camera, gl, size, invalidate } = useThree();
  useEffect(() => {
    const { width, height } = size;
    (camera as THREE.PerspectiveCamera).setViewOffset(width, height, 0, -height * (height < LOW_BOARD_PX ? LOW_HEADROOM : HEADROOM), width, height);
    invalidate();
  }, [camera, size, invalidate]);
  const startedLow = useRef(size.height < LOW_BOARD_PX);
  useEffect(() => {
    if (startedLow.current) { camera.position.multiplyScalar(CLOSE_UP); startedLow.current = false; }
  }, [camera]);
  const [picked, setPicked] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const pickedId = canMove && pieces.some((p) => p.id === picked) ? picked : null;
  const moveRef = useRef(onMove);
  useEffect(() => { moveRef.current = onMove; }, [onMove]);

  /** Where a screen point lands on the globe; past its edge, the nearest point of the rim. */
  const placeAt = useCallback((clientX: number, clientY: number): Place | null => {
    const box = gl.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(
      ((clientX - box.left) / box.width) * 2 - 1,
      1 - ((clientY - box.top) / box.height) * 2,
    ), camera);
    const centre = new THREE.Vector3();
    const point = ray.ray.intersectSphere(new THREE.Sphere(centre, 1), new THREE.Vector3())
      ?? ray.ray.closestPointToPoint(centre, new THREE.Vector3());
    return toPlace(point.x, point.y, point.z);
  }, [camera, gl]);

  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  // Losing the DM's seat mid-drag lets go of the piece.
  useEffect(() => { if (!canMove) stopDrag.current?.(); }, [canMove]);

  const grab = useCallback((id: string, pointerId: number, x: number, y: number) => {
    stopDrag.current?.();
    let moved = false;
    if (controls.current) controls.current.enabled = false;
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      if (!moved && Math.hypot(e.clientX - x, e.clientY - y) < TAP_SLOP) return;
      if (!moved) { moved = true; setDragging(id); setPicked(null); }
      const place = placeAt(e.clientX, e.clientY);
      if (place) moveRef.current(id, place, false);
    };
    const finish = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const place = moved ? placeAt(e.clientX, e.clientY) : null;
      stop();
      if (place && e.type === 'pointerup') moveRef.current(id, place, true);
      else if (!moved) setPicked((held) => (held === id ? null : id));
    };
    const stop = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      stopDrag.current = null;
      setDragging(null);
      if (controls.current) controls.current.enabled = true;
    };
    stopDrag.current = stop;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  }, [placeAt]);

  return (
    <>
      <ambientLight intensity={1.3} />
      <directionalLight position={[2, 4, 5]} intensity={1.6} />
      <Globe
        onTap={(x, y) => {
          if (!pickedId) return;
          const place = placeAt(x, y);
          if (place) onMove(pickedId, place, true);
          setPicked(null);
        }}
      />
      {pieces.map((p) => p.danger && <DangerSquare key={`danger-${p.id}`} row={p.danger.square.row} column={p.danger.square.column} />)}
      {pieces.map((p) => (
        <Piece
          key={p.id}
          piece={p}
          marked={p.id === pickedId || p.id === dragging}
          onGrab={canMove ? grab : undefined}
        />
      ))}
      <OrbitControls ref={controls} makeDefault enablePan={false} minDistance={1.9} maxDistance={5.5} rotateSpeed={0.6} />
      <Focus target={pieces.find((p) => p.id === focus?.id)?.place ?? null} request={focus} controls={controls} />
    </>
  );
}

const UP = new THREE.Vector3(0, 1, 0);
/** How much faster than one frame a value closes in on its target. */
const ease = (delta: number) => 1 - Math.exp(-delta * 9);

function Piece({ piece, marked, onGrab }: {
  piece: BoardPiece;
  marked: boolean;
  onGrab?: (id: string, pointerId: number, x: number, y: number) => void;
}) {
  const group = useRef<THREE.Group>(null);
  const label = useRef<HTMLDivElement>(null);
  const shown = useRef(new THREE.Vector3(...piece.place));
  const target = useMemo(() => new THREE.Vector3(...piece.place), [piece.place]);
  const work = useMemo(() => ({ x: new THREE.Vector3(), z: new THREE.Vector3(), m: new THREE.Matrix4() }), []);
  const { invalidate, gl } = useThree();
  useEffect(() => invalidate(), [target, marked, invalidate]);

  useFrame(({ camera }, delta) => {
    const g = group.current;
    if (!g) return;
    const up = shown.current;
    if (up.distanceToSquared(target) > 1e-6) {
      up.lerp(target, ease(Math.min(delta, 0.1)));
      // Straight through the centre has no direction: jump instead.
      if (up.lengthSq() < 0.01) up.copy(target);
      up.normalize();
      invalidate();
    }
    // Stand on the surface and face the viewer.
    const { x, z, m } = work;
    z.copy(camera.position).addScaledVector(up, -camera.position.dot(up));
    if (z.lengthSq() < 1e-6) z.set(0, 0, 1).addScaledVector(up, -up.z);
    x.crossVectors(up, z.normalize());
    g.quaternion.setFromRotationMatrix(m.makeBasis(x, up, z));
    g.position.copy(up);
    // Below the horizon the globe hides the piece, so its name goes too.
    if (label.current) label.current.style.opacity = up.dot(camera.position) > 0.95 ? '1' : '0';
  });

  return (
    <group ref={group} scale={marked ? PIECE_SCALE * 1.2 : PIECE_SCALE}>
      <CharacterToken style={piece.style} highlight={marked || piece.isDm} />
      <mesh
        position={[0, 0.55, 0]}
        onPointerDown={onGrab && ((e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          onGrab(piece.id, e.pointerId, e.clientX, e.clientY);
        })}
        // A tap that picks the piece must not also count as a tap on the globe under it.
        onClick={onGrab && ((e) => e.stopPropagation())}
        onPointerOver={onGrab && (() => { gl.domElement.style.cursor = 'grab'; })}
        onPointerOut={onGrab && (() => { gl.domElement.style.cursor = ''; })}
      >
        {/* A roomier shape to catch fingers; never drawn. */}
        <cylinderGeometry args={[0.55, 0.55, 1.3, 8]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <Html center position={[0, 1.2, 0]} zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
        <div
          ref={label}
          className="max-w-32 -translate-y-5 rounded-xl bg-background/80 px-2 py-0.5 text-center text-xs font-medium leading-tight transition-opacity"
          style={{ color: STYLES[piece.style].color, boxShadow: `0 0 0 1px ${STYLES[piece.style].color}66` }}
        >
          <span className="block truncate whitespace-nowrap">{piece.isDm ? '🐉 ' : ''}{piece.name}{piece.isSelf ? ' (you)' : ''}{piece.danger ? ` ⚠️ ${piece.danger.level}` : ''}</span>
          {piece.health !== null && <span className={`block whitespace-nowrap tabular-nums ${piece.health ? 'text-foreground' : 'text-destructive'}`}><span aria-hidden>♥</span><span className="sr-only">Health</span> {piece.health}</span>}
        </div>
      </Html>
    </group>
  );
}

/** Parallels and meridians as one set of line segments. */
function gridGeometry(): THREE.BufferGeometry {
  const points: number[] = [];
  const STEPS = 64;
  const at = (lat: number, lon: number) => points.push(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
  for (let row = 1; row < SQUARE_ROWS; row += 1) {
    const lat = (row / SQUARE_ROWS - 0.5) * Math.PI;
    for (let i = 0; i < STEPS; i += 1) { at(lat, (i / STEPS) * Math.PI * 2); at(lat, ((i + 1) / STEPS) * Math.PI * 2); }
  }
  for (let column = 0; column < SQUARE_COLUMNS; column += 1) {
    const lon = (column / SQUARE_COLUMNS) * Math.PI * 2;
    for (let i = 0; i < STEPS / 2; i += 1) { at((i / (STEPS / 2) - 0.5) * Math.PI, lon); at(((i + 1) / (STEPS / 2) - 0.5) * Math.PI, lon); }
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
}

/** A square with danger in it, lit red between the board's lines. */
function DangerSquare({ row, column }: Square) {
  const { invalidate } = useThree();
  const geometry = useMemo(() => {
    const width = (Math.PI * 2) / SQUARE_COLUMNS;
    const height = Math.PI / SQUARE_ROWS;
    // Three.js measures a sphere's angles down from its top, and round from -x towards +z.
    return new THREE.SphereGeometry(1.001, 8, 8, column * width + Math.PI / 2, width, (SQUARE_ROWS - 1 - row) * height, height);
  }, [row, column]);
  useEffect(() => {
    invalidate();
    return () => { geometry.dispose(); invalidate(); };
  }, [geometry, invalidate]);
  return (
    <mesh geometry={geometry} raycast={() => null}>
      <meshBasicMaterial color="#ef4444" transparent opacity={0.55} depthWrite={false} />
    </mesh>
  );
}

const GLOW = {
  vertexShader: 'varying float vRim; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vRim = dot(normalize(normalMatrix * normal), normalize(p.xyz)); gl_Position = projectionMatrix * p; }',
  fragmentShader: 'varying float vRim; uniform vec3 tint; void main() { gl_FragColor = vec4(tint, pow(clamp(vRim * 1.5, 0.0, 1.0), 2.5) * 0.55); }',
};

function Globe({ onTap }: { onTap: (clientX: number, clientY: number) => void }) {
  const grid = useMemo(gridGeometry, []);
  useEffect(() => () => grid.dispose(), [grid]);
  const uniforms = useMemo(() => ({ tint: { value: new THREE.Color(TEAL) } }), []);
  const rings = useRef<THREE.Group>(null);
  const { invalidate } = useThree();

  // The rings drift at a modest rate, slower still on a struggling device, and
  // stand still for people who ask for less motion.
  const every = useAdaptiveFrameRate(40);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => {
      if (document.hidden || !rings.current) return;
      rings.current.rotation.y = (performance.now() / 1000) * 0.12;
      invalidate();
    }, every);
    return () => window.clearInterval(timer);
  }, [every, invalidate]);

  return (
    <>
      {/* Solid core: hides whatever stands on the far side, from the pointer too. */}
      <mesh
        onPointerDown={(e) => e.stopPropagation()}
        onPointerOver={(e) => e.stopPropagation()}
        onClick={(e) => { if (e.delta <= TAP_SLOP) onTap(e.clientX, e.clientY); }}
      >
        <sphereGeometry args={[0.992, 48, 32]} />
        <meshBasicMaterial color="#0a1030" />
      </mesh>
      <lineSegments geometry={grid}>
        <lineBasicMaterial color={TEAL} transparent opacity={0.4} />
      </lineSegments>
      <mesh scale={1.16}>
        <sphereGeometry args={[1, 48, 32]} />
        <shaderMaterial
          {...GLOW}
          uniforms={uniforms}
          side={THREE.BackSide}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>
      <group ref={rings}>
        <Ring radius={1.32} tilt={[1.35, 0, 0]} color={TEAL} />
        <Ring radius={1.42} tilt={[1.75, 0.25, 0]} color="#f472b6" />
      </group>
      <group position={[0, -1.25, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        {[0.5, 0.85, 1.2].map((r) => (
          <mesh key={r}>
            <ringGeometry args={[r, r + 0.01, 64]} />
            <meshBasicMaterial color={TEAL} transparent opacity={0.28} side={THREE.DoubleSide} depthWrite={false} />
          </mesh>
        ))}
      </group>
    </>
  );
}

function Ring({ radius, tilt, color }: { radius: number; tilt: [number, number, number]; color: string }) {
  return (
    <mesh rotation={tilt}>
      <torusGeometry args={[radius, 0.004, 4, 96, Math.PI * 1.7]} />
      <meshBasicMaterial color={color} transparent opacity={0.55} depthWrite={false} />
    </mesh>
  );
}

/** Glides the camera round to a piece, seeing it a little from below its crown. */
function Focus({ target, request, controls }: {
  target: Place | null;
  request: { id: string } | null;
  controls: React.RefObject<OrbitControlsImpl>;
}) {
  const goal = useRef<THREE.Vector3 | null>(null);
  const { camera, invalidate } = useThree();
  const latest = useRef(target);
  useEffect(() => { latest.current = target; }, [target]);
  useEffect(() => {
    if (!request || !latest.current) return;
    const up = new THREE.Vector3(...latest.current);
    const down = UP.clone().negate().addScaledVector(up, up.y);
    if (down.lengthSq() < 0.01) down.set(0, 0, 1);
    goal.current = up.addScaledVector(down.normalize(), 0.6).normalize();
    invalidate();
  }, [request, invalidate]);
  useEffect(() => {
    // The viewer's own turn of the globe wins over the glide.
    const held = controls.current;
    const cancel = () => { goal.current = null; };
    held?.addEventListener('start', cancel);
    return () => held?.removeEventListener('start', cancel);
  }, [controls]);

  useFrame((_, delta) => {
    if (!goal.current) return;
    const far = camera.position.length();
    const now = camera.position.clone().normalize().lerp(goal.current, ease(Math.min(delta, 0.1)));
    if (now.lengthSq() < 0.01) now.copy(goal.current);
    camera.position.copy(now.normalize().multiplyScalar(far));
    controls.current?.update();
    if (now.distanceTo(goal.current) < 0.01) goal.current = null;
    invalidate();
  });
  return null;
}
