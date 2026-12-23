/**
 * The Raven · Swarm Space adapter.
 *
 * Everything Raven-specific the Brain needs lives here, so the scene only
 * calls `useRavenHost` once and mounts `RavenWorld` (inside the Canvas) and
 * `RavenOverlay` (as HTML beside it), both only when the switch is on.
 *
 * - The dock stands on dry land a few metres inland of the village jetty, in
 *   the same Earth-local frame DockLayer uses, so it turns with the planet.
 * - The voyage is saved per Swarm Space account on this device (`useVoyage`
 *   keyed by the signed-in user id); guests get a disposable demo.
 * - Boarding never touches the voice room, peers or the player's body. While
 *   aboard, movement keys are ignored and held input is released.
 */
import { Component, useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { RavenAboard, RavenCabin, type CabinPick } from './RavenCabin';
import { RavenDock, RAVEN_SHIP_HEIGHT } from './RavenDock';
import { RavenPanel } from './RavenPanel';
import { INITIAL_BOARDING, boardingReducer, type BoardingContext } from '@/lib/raven/boarding';
import { usePrefs } from '@/lib/raven/prefs';
import { statusMessage } from '@/lib/raven/useShipLog';
import { useVoyage, type UseVoyage } from '@/lib/raven/useVoyage';
import { EARTH_RADIUS, getEarthPose, type Vec3 } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { JETTY_TOP, getVillageDockSite, starboardOf, travel, travelTangent } from '@/lib/brain/sea/dockSite';
import { moveInput } from '@/lib/brain/moveInput';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import type { BrainVariant } from '@/lib/brain/variants';
import { isRavenEnabled, setRavenAboard } from '@/lib/raven/flag';

// Room walks and the chest are handled here; only look and talk reach the panel.
type RoomId = Extract<CabinPick, { kind: 'room' }>['room'];
type Inspect = (Exclude<CabinPick, { kind: 'room' } | { kind: 'openChest' }> & { nonce: number }) | null;

export interface RavenHost {
  enabled: boolean;
  log: UseVoyage;
  aboard: boolean;
  inspect: Inspect;
  room: RoomId;
  goTo: (room: RoomId) => void;
  pick: (p: CabinPick) => void;
  board: (context: BoardingContext) => void;
  leave: () => void;
}

/** One hook call in the scene: switch, save, boarding state. */
export function useRavenHost(variant: BrainVariant, userId: string | null): RavenHost {
  const enabled = useMemo(() => isRavenEnabled(variant), [variant]);
  const log = useVoyage(enabled ? userId : null);
  const [boarding, send] = useReducer(boardingReducer, INITIAL_BOARDING);
  const [inspect, setInspect] = useState<Inspect>(null);
  const [room, setRoom] = useState<RoomId>('cabin');
  const goTo = useCallback((r: RoomId) => setRoom(r), []);
  const { dispatch } = log;
  const pick = useCallback(
    (p: CabinPick) => {
      if (p.kind === 'room') setRoom(p.room);
      else if (p.kind === 'openChest') dispatch({ type: 'openChest' });
      else setInspect({ ...p, nonce: Date.now() + Math.random() });
    },
    [dispatch],
  );
  const board = useCallback((context: BoardingContext) => {
    // A window blur makes the Brain release held keys, joystick and look drag.
    window.dispatchEvent(new Event('blur'));
    send({ type: 'board', context });
  }, []);
  const leave = useCallback(() => send({ type: 'leave' }), []);

  useEffect(() => {
    if (!boarding.aboard) setRoom('cabin');
    setRavenAboard(boarding.aboard);
    return () => setRavenAboard(false);
  }, [boarding.aboard]);

  // A new day when the player comes back to the tab.
  const { refreshDay } = log;
  useEffect(() => {
    if (!enabled) return;
    const onVisible = () => document.visibilityState === 'visible' && refreshDay();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refreshDay);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refreshDay);
    };
  }, [enabled, refreshDay]);

  return { enabled, log, aboard: boarding.aboard, inspect, room, goTo, pick, board, leave };
}

function frameQuat(up: Vec3, forward: Vec3): THREE.Quaternion {
  const u = new THREE.Vector3(...up).normalize();
  const f = new THREE.Vector3(...forward).normalize();
  const r = new THREE.Vector3().crossVectors(f, u).normalize();
  const m = new THREE.Matrix4().makeBasis(r, u, f.clone().negate());
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

/** Metres along the ground between two Earth-local unit normals. */
function arcM(a: Vec3, b: Vec3): number {
  const d = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  return Math.acos(d) * EARTH_RADIUS;
}

/** Keep-clear distances (m) from the village jetty, the path onto it and the fishing boat. */
const CLEAR_OF_JETTY_M = 14;
const CLEAR_OF_BOAT_M = 20;
const CLEAR_OF_PATH_M = 10;
/**
 * How close (m) the player must be for the dock's sign and E key to work, so
 * E elsewhere in the village (doors, boats, stands) never answers for the ship.
 */
const DOCK_SIGN_M = 9;
/** The whole dock (boards, ring, beacon) must sit on dry land. */
const DOCK_FOOTPRINT_M = 3;
/** The ship's shadow on the ground: about 40 m beak to engines, wings about 25 m across. */
const SHIP_HALF_LENGTH_M = 21;
const SHIP_HALF_BEAM_M = 13;
const SHIP_CLEAR_OF_JETTY_M = 10;
const SHIP_CLEAR_OF_BOAT_M = 20;
const SHIP_CLEAR_OF_PATH_M = 6;
/** The miniature's beak points along +X turned by π/6; this heading points it along the dock frame's −Z (inland). */
const BEAK_INLAND = Math.PI / 3;

interface DockSpot {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  /** Ship centre in the dock frame: x to the right, z negative inland. */
  shipOffset: [number, number];
  shipHeading: number;
}

/**
 * A dry spot inland of the village jetty, well to one side of the path onto
 * it, with room inland for the full-size ship to hover over open ground, beak
 * away from the water. Neither the dock nor the ship's footprint comes near
 * the jetty, its walkway or the fishing boat's berth. Decoration only: no
 * collision, physics or UQRC change.
 */
export function findDockSpot(): DockSpot | null {
  const site = getVillageDockSite();
  if (!site) return null;
  const inland: Vec3 = [-site.jettyDir[0], -site.jettyDir[1], -site.jettyDir[2]];
  const jettyPoints: Vec3[] = [];
  for (let m = 0; m <= site.jettyLength; m += 2) jettyPoints.push(travel(site.jettyStart, site.jettyDir, m));
  const pathPoints: Vec3[] = [];
  for (let m = 0; m <= 60; m += 2) pathPoints.push(travel(site.jettyStart, inland, m));
  const dry = (n: Vec3) => groundElevationAt(n) > JETTY_TOP + 0.3;
  const clear = (n: Vec3, jetty: number, boat: number, path: number) =>
    !jettyPoints.some((p) => arcM(n, p) < jetty) && arcM(n, site.boatCenter) >= boat && !pathPoints.some((p) => arcM(n, p) < path);
  /** Point `along` metres inland and `across` metres to the right of `n`. */
  const offset = (n: Vec3, t: Vec3, r: Vec3, along: number, across: number) => travel(travel(n, t, along), r, across);

  for (const back of [14, 18, 22, 26, 30, 36]) {
    for (const side of [14, -14, 18, -18, 24, -24]) {
      const n0 = travel(site.jettyStart, inland, back);
      const t0 = travelTangent(site.jettyStart, inland, back);
      const right = starboardOf(n0, t0);
      const n = travel(n0, right, side);
      if (!clear(n, CLEAR_OF_JETTY_M, CLEAR_OF_BOAT_M, CLEAR_OF_PATH_M)) continue;
      const corners = [travel(n, t0, DOCK_FOOTPRINT_M), travel(n, t0, -DOCK_FOOTPRINT_M), travel(n, right, DOCK_FOOTPRINT_M), travel(n, right, -DOCK_FOOTPRINT_M)];
      if (!dry(n) || !corners.every(dry)) continue;
      const elev = groundElevationAt(n);
      // Ship centre inland of the dock, nudged away from the walkway side.
      const away = Math.sign(side);
      for (const shipBack of [22, 28, 34]) {
        for (const shipSide of [0, 8 * away, 16 * away]) {
          let ok = true;
          for (const a of [-1, -0.5, 0, 0.5, 1]) {
            for (const b of [-1, 0, 1]) {
              const q = offset(n, t0, right, shipBack + a * SHIP_HALF_LENGTH_M, shipSide + b * SHIP_HALF_BEAM_M);
              // Over open ground, clear of the jetty, boat and path, and well below the hull.
              if (!dry(q) || !clear(q, SHIP_CLEAR_OF_JETTY_M, SHIP_CLEAR_OF_BOAT_M, SHIP_CLEAR_OF_PATH_M) || groundElevationAt(q) > elev + RAVEN_SHIP_HEIGHT - 8) {
                ok = false;
                break;
              }
            }
            if (!ok) break;
          }
          if (!ok) continue;
          const r = EARTH_RADIUS + elev;
          return {
            position: new THREE.Vector3(n[0] * r, n[1] * r, n[2] * r),
            quaternion: frameQuat(n, t0),
            shipOffset: [shipSide, -shipBack],
            shipHeading: BEAK_INLAND,
          };
        }
      }
    }
  }
  return null;
}

export interface RavenWorldProps {
  host: RavenHost;
  selfId: string;
  status: Omit<BoardingContext, 'atDock'>;
}

/** Inside the Brain's Canvas: the dock in the village, and the cabin while aboard. */
export function RavenWorld({ host, selfId, status }: RavenWorldProps) {
  const spot = useMemo(findDockSpot, []);
  const earthRef = useRef<THREE.Group>(null);
  const dockRef = useRef<THREE.Group>(null);
  const player = useRef(new THREE.Vector3(1e6, 0, 1e6));
  const world = useMemo(() => new THREE.Vector3(), []);
  const [prefs] = usePrefs();
  const [atDock, setAtDock] = useState(false);
  const [near, setNear] = useState(false);

  useFrame(() => {
    // Aboard, the on-screen joysticks must not walk the body left on the dock.
    if (host.aboard) {
      moveInput.fwd = 0;
      moveInput.right = 0;
    }
    const pose = getEarthPose();
    const g = earthRef.current;
    if (g) {
      g.position.set(pose.center[0], pose.center[1], pose.center[2]);
      g.quaternion.set(pose.spinQuat[0], pose.spinQuat[1], pose.spinQuat[2], pose.spinQuat[3]);
    }
    // The player's position in the dock's own frame, which is what RavenDock measures range in.
    const body = selfId ? getBrainPhysics().getBody(selfId) : null;
    const d = dockRef.current;
    if (body && d) {
      world.set(body.pos[0], body.pos[1], body.pos[2]);
      d.updateWorldMatrix(true, false);
      player.current.copy(d.worldToLocal(world));
      const nowNear = player.current.length() < DOCK_SIGN_M;
      if (nowNear !== near) setNear(nowNear);
    }
  });

  const board = useCallback(() => host.board({ ...status, atDock }), [host, status, atDock]);

  return (
    <>
      {spot && (
        <group ref={earthRef}>
          <group ref={dockRef} position={spot.position} quaternion={spot.quaternion}>
            <RavenDock
              onBoard={board}
              anchor={[0, 0]}
              player={player}
              status={status}
              onRangeChange={setAtDock}
              active={near && !host.aboard}
              reducedMotion={!prefs.motion}
              shipOffset={spot.shipOffset}
              shipHeading={spot.shipHeading}
            />
          </group>
        </group>
      )}
      {host.aboard && host.log.voyage && (
        <CabinBoundary onError={host.leave}>
          <RavenCabin voyage={host.log.voyage} onPick={host.pick} motion={prefs.motion} room={host.room} />
        </CabinBoundary>
      )}
    </>
  );
}

/** HTML beside the Canvas: the aboard bar and ship log. The call status is the Brain's own. */
export function RavenOverlay({ host, call }: { host: RavenHost; call?: { label: string; muted: boolean; onToggleMute: () => void } }) {
  const { log } = host;
  if (!host.aboard) {
    return null; // the dock's own sign says why boarding is refused
  }
  return (
    // Above the Brain's own HUD (joystick, run, compass sit at z-70); clicks still reach the cabin.
    <div data-no-look="true" className="pointer-events-none absolute inset-0 z-[80]">
      <RavenAboard onLeave={host.leave} call={call}>
        {statusMessage(log) && (
          <p role={log.status === 'loading' ? 'status' : 'alert'} className="pointer-events-auto m-2 rounded-lg bg-background/80 px-3 py-2 text-sm">
            {statusMessage(log)}
            {log.status === 'save-error' && (
              <button type="button" onClick={log.retry} className="ml-2 underline">
                Try again
              </button>
            )}
          </p>
        )}
        {log.voyage && (
          <RavenPanel
            voyage={log.voyage}
            onAction={log.dispatch}
            layout="aboard"
            storage={log.status === 'temporary' ? 'demo' : 'private'}
            onReset={log.reset}
            inspect={host.inspect}
            room={host.room}
            onRoom={host.goTo}
          />
        )}
      </RavenAboard>
    </div>
  );
}

/** Leaves the ship if the cabin throws, so the player is never stuck aboard. */
class CabinBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.warn('[raven] cabin failed, leaving the ship', error);
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
