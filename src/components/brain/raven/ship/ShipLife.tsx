/**
 * ShipLife — what you can do aboard: walk up to someone and talk, or up to
 * the bridge's log stand and read it. The words hang in the air beside whoever
 * is speaking; walk away and they stop. Nothing here takes the controls.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import type { Line } from '@/lib/raven/crew';
import { usePrefs } from '@/lib/raven/prefs';
import { CREW_SPOTS, LOG_SCREEN, roomAt, type AboardCrewId } from '@/lib/raven/ship/shipLayout';
import { talkLines } from '@/lib/raven/talk';
import { nextTalk } from '@/lib/raven/talkCount';
import type { Voyage } from '@/lib/raven/voyage';
import { headHeight } from './crewParts';

type Spot = { id: AboardCrewId | 'log'; name: string; x: number; y: number; z: number };

const SPOTS: readonly Spot[] = [
  ...CREW_SPOTS.map((c) => ({ id: c.id, name: c.name, x: c.x, y: c.y + headHeight(c.id), z: c.z })),
  { id: 'log', name: 'Ship log', x: LOG_SCREEN.x, y: 2.05, z: LOG_SCREEN.z },
];
/** How close (m) you must stand, in the same room. */
const REACH_M = 2.6;
const HOLD_M = 0.4;
/** The open log closes once you are this far (m) from its stand. */
const LOG_LEAVE_M = 4.5;

/** Over the speaker, but never off the edge of a narrow screen or under a phone's joystick. */
const onScreen = (o: THREE.Object3D, camera: THREE.Camera, size: { width: number; height: number }) => {
  const p = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).project(camera);
  const keep = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
  const foot = size.width < 768 ? 330 : 140;
  return [keep(((p.x + 1) / 2) * size.width, 132, size.width - 132), keep(((1 - p.y) / 2) * size.height, 140, Math.max(140, size.height - foot))];
};

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export interface ShipLifeProps {
  /** The player's feet in the ship frame, or null when they are not aboard. */
  whereAmI: () => { x: number; y: number; z: number } | null;
  voyage: Voyage | null;
  logOpen: boolean;
  onOpenLog: () => void;
  onCloseLog: () => void;
  /** True while the player's hands are full (building, placing). */
  busy: boolean;
}

export function ShipLife({ whereAmI, voyage, logOpen, onOpenLog, onCloseLog, busy }: ShipLifeProps) {
  const [near, setNear] = useState<Spot | null>(null);
  const [said, setSaid] = useState<Line[] | null>(null);
  const [prefs] = usePrefs();
  const group = useRef<THREE.Group>(null);
  const { look, turn } = useMemo(() => ({ look: new THREE.Vector3(), turn: new THREE.Quaternion() }), []);

  useFrame(({ camera }) => {
    const me = whereAmI();
    if (logOpen && (!me || Math.hypot(me.x - LOG_SCREEN.x, me.z - LOG_SCREEN.z) > LOG_LEAVE_M)) onCloseLog();
    let best: Spot | null = null;
    let bestD = REACH_M;
    const room = me && roomAt(me.x, me.z);
    // Which way you are looking, in the ship frame.
    if (group.current) camera.getWorldDirection(look).applyQuaternion(group.current.getWorldQuaternion(turn).invert());
    if (me && room && !busy && !logOpen && group.current) {
      for (const s of SPOTS) {
        // Whoever you are already facing keeps a little slack, so the prompt never flickers at the edge.
        const held = s.id === near?.id;
        const d = Math.hypot(me.x - s.x, me.z - s.z) - (held ? HOLD_M : 0);
        if (d >= bestD || roomAt(s.x, s.z) !== room) continue;
        // Only what you are facing, so E never answers for something behind.
        // Measured from you, not from the camera hanging back over your shoulder.
        const facing = (look.x * (s.x - me.x) + look.z * (s.z - me.z)) / (Math.hypot(look.x, look.z) * Math.hypot(me.x - s.x, me.z - s.z) || 1);
        if (facing < (held ? 0.3 : 0.6)) continue;
        best = s;
        bestD = d;
      }
    }
    if (best?.id !== near?.id) {
      setNear(best);
      setSaid(null);
    }
  });

  const act = useCallback(() => {
    if (!near) return;
    if (near.id === 'log') onOpenLog();
    else if (voyage) setSaid(talkLines(near.id, voyage, nextTalk(near.id), prefs));
  }, [near, voyage, prefs, onOpenLog]);

  useEffect(() => {
    if (!near) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== 'e' || isTyping(e.target)) return;
      act();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [near, act]);

  const label = !near ? '' : near.id === 'log' ? 'Read the ship log' : said ? 'Go on' : `Talk to ${near.name}`;
  return (
    <group ref={group}>
      {near && (
        <Html position={[near.x, near.y, near.z]} center calculatePosition={onScreen} zIndexRange={[20, 0]}>
          <div className="flex w-max max-w-[15.5rem] select-none flex-col items-center gap-2 text-center text-[15px] leading-snug text-[#f6ecd9]">
            {said && (
              <div role="status" className="rounded-xl border border-[#6b5230] bg-[#1a130d]/90 px-3 py-2 text-left">
                {said.length ? said.map((l, i) => (
                  <p key={i} className={i ? 'mt-1.5' : ''}><strong className="text-[#ffc56a]">{l.speaker}</strong> {l.text}</p>
                )) : <p>{near.name} nods. Crew dialogue is off in the ship log’s settings.</p>}
              </div>
            )}
            <button
              type="button"
              onClick={act}
              onPointerDown={(e) => e.stopPropagation()}
              className="min-h-11 rounded-lg border border-[#6b5230] bg-[#2d241a]/95 px-3.5 py-2 font-semibold text-[#ffd9a0]"
            >
              {label} <kbd className="ml-1.5 hidden rounded border border-[#ffd9a0]/60 px-1.5 text-xs sm:inline">E</kbd>
            </button>
          </div>
        </Html>
      )}
    </group>
  );
}
