/**
 * The Raven · Swarm Space adapter.
 *
 * Everything Raven-specific the Brain needs lives here, so the scene only
 * calls `useRavenHost` once and mounts `RavenWorld` (inside the Canvas) and
 * `RavenLog` (as HTML beside it), both only when the switch is on.
 *
 * - The ship is part of the world: she stands in the village, her decks and
 *   walls are on the same surface registry as the jetty and the boats, and
 *   you walk aboard with the same controls. There is no boarding step, no
 *   second camera and no separate scene.
 * - The voyage is saved per Swarm Space account on this device (`useVoyage`
 *   keyed by the signed-in user id); guests get a disposable demo. The ship
 *   log on the bridge is where it is read and written.
 * - The crew learn from what the player does in the world (`crewMind.ts`), on
 *   this device only. Resetting the voyage makes them forget.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { RavenPanel } from './RavenPanel';
import { RavenShip } from './ship/RavenShip';
import { ShipLife } from './ship/ShipLife';
import { cabinScene } from '@/lib/raven/boarding';
import { usePrefs } from '@/lib/raven/prefs';
import { statusMessage } from '@/lib/raven/useShipLog';
import { useVoyage, type UseVoyage } from '@/lib/raven/useVoyage';
import { earthToShip, getRavenBerth, shipToEarth, type ShipPose } from '@/lib/raven/ship/berth';
import { CrewMind } from '@/lib/raven/ship/crewMind';
import { watchGame } from '@/lib/raven/ship/gameMoments';
import { ravenDeck } from '@/lib/raven/ship/shipDeck';
import { BODY_SHELL_RADIUS, EARTH_RADIUS, FOOT_CUSHION, getEarthPose, type Vec3 } from '@/lib/brain/earth';
import { registerDeckSurface } from '@/lib/brain/sea/deckSupport';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import type { BrainVariant } from '@/lib/brain/variants';
import { isRavenEnabled } from '@/lib/raven/flag';

export interface RavenHost {
  enabled: boolean;
  log: UseVoyage;
  /** What the crew have learned from this player. */
  mind: CrewMind;
  logOpen: boolean;
  openLog: () => void;
  closeLog: () => void;
}

/** One hook call in the scene: the switch, the save and whether the ship log is open. */
export function useRavenHost(variant: BrainVariant, userId: string | null): RavenHost {
  const enabled = useMemo(() => isRavenEnabled(variant), [variant]);
  const voyageLog = useVoyage(enabled ? userId : null);
  const mind = useMemo(() => new CrewMind(enabled ? userId : null), [enabled, userId]);
  const { reset } = voyageLog;
  const resetAll = useCallback(async () => {
    mind.forget();
    await reset();
  }, [mind, reset]);
  const log = useMemo(() => ({ ...voyageLog, reset: resetAll }), [voyageLog, resetAll]);
  const [logOpen, setLogOpen] = useState(false);
  const openLog = useCallback(() => setLogOpen(true), []);
  const closeLog = useCallback(() => setLogOpen(false), []);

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

  // The crew notice what you do anywhere in the world, aboard or not.
  useEffect(() => {
    if (!enabled) return;
    const stop = watchGame((topic) => mind.notice(topic));
    const save = () => mind.save();
    window.addEventListener('pagehide', save);
    return () => {
      stop();
      save();
      window.removeEventListener('pagehide', save);
    };
  }, [enabled, mind]);

  return { enabled, log, mind, logOpen, openLog, closeLog };
}

function shipTransform(pose: ShipPose): { position: THREE.Vector3; quaternion: THREE.Quaternion } {
  const aft = new THREE.Vector3(...pose.heading).negate();
  const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(...pose.starboard), new THREE.Vector3(...pose.up), aft);
  return {
    position: new THREE.Vector3(...shipToEarth(pose, 0, 0, 0)),
    quaternion: new THREE.Quaternion().setFromRotationMatrix(basis),
  };
}

/** Inside the Brain's Canvas: the ship, her decks and walls, and her crew. */
export function RavenWorld({ host, selfId, busy }: { host: RavenHost; selfId: string; busy: boolean }) {
  const berth = useMemo(getRavenBerth, []);
  const at = useMemo(() => berth && shipTransform(berth.pose), [berth]);
  const earthRef = useRef<THREE.Group>(null);
  const [prefs] = usePrefs();
  const { voyage } = host.log;
  const scene = useMemo(() => voyage && cabinScene(voyage), [voyage]);

  useEffect(() => (berth ? registerDeckSurface(ravenDeck(() => berth)) : undefined), [berth]);

  useFrame(() => {
    const pose = getEarthPose();
    earthRef.current?.position.set(...pose.center);
    earthRef.current?.quaternion.set(...pose.spinQuat);
  });

  const whereAmI = useCallback(() => {
    // Earth-local, as the physics last left it, so it never lags the turning planet.
    const p = selfId ? getBrainPhysics().getBody(selfId)?.local : undefined;
    if (!berth || !p) return null;
    const r = Math.hypot(p[0], p[1], p[2]) || 1;
    const k = (r - BODY_SHELL_RADIUS - FOOT_CUSHION + EARTH_RADIUS) / r;
    const feet = earthToShip(berth.pose, [p[0] * k, p[1] * k, p[2] * k] as Vec3);
    // On her deck, not under her belly.
    return feet.y > -0.5 && feet.y < 3 ? feet : null;
  }, [berth, selfId]);

  if (!berth || !at) return null;
  return (
    <group ref={earthRef}>
      <group position={at.position} quaternion={at.quaternion}>
        <RavenShip berth={berth} scene={scene} motion={prefs.motion} />
        <ShipLife whereAmI={whereAmI} voyage={voyage} mind={host.mind} logOpen={host.logOpen} onOpenLog={host.openLog} onCloseLog={host.closeLog} busy={busy} />
      </group>
    </group>
  );
}

/**
 * The ship log, opened from its stand on the bridge. It sits beside the view
 * (below it on a phone); the world carries on, and walking away closes it.
 */
export function RavenLog({ host }: { host: RavenHost }) {
  const { log, logOpen, closeLog } = host;
  useEffect(() => {
    if (!logOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeLog();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [logOpen, closeLog]);
  if (!logOpen) return null;
  const message = statusMessage(log);
  return (
    <aside
      data-no-look="true"
      data-raven-log=""
      aria-label="The Raven’s ship log"
      className="absolute inset-x-0 bottom-0 z-[80] flex h-[55%] flex-col rounded-t-xl border border-[#4a3a26] bg-[#120e0b]/95 text-[#f6ecd9] md:inset-x-auto md:bottom-3 md:right-3 md:top-20 md:h-auto md:w-[26rem] md:rounded-xl"
    >
      <div className="flex items-center justify-between border-b border-[#4a3a26] py-1 pl-4 pr-1">
        <strong className="text-[#e9a94c]">On the bridge</strong>
        <button type="button" onClick={closeLog} className="min-h-11 rounded-lg px-3 text-[#d2bf9f] hover:text-[#f6ecd9]">
          Close
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
        {message && (
          <p role={log.status === 'loading' ? 'status' : 'alert'} className="mb-2 rounded-lg bg-black/40 px-3 py-2 text-sm">
            {message}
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
            room="bridge"
            storage={log.status === 'temporary' ? 'demo' : 'private'}
            onReset={log.reset}
          />
        )}
      </div>
    </aside>
  );
}
