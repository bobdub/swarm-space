/**
 * ShipLife — what you can do aboard: walk up to someone and talk, up to the
 * bridge's log stand and read it, take the pilot's controls, or do one of the
 * day's tasks at its station (`shipDay.ts`). The words hang in the air beside whoever
 * is speaking; walk away and they stop. Nothing here takes the controls.
 * Everything is press-and-hold, with the same ring as building, so a stray key
 * or tap never starts anything; a task takes as long as its ring.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { HoldProgressRing } from '@/components/ui/HoldProgressRing';
import { getEarthPoseTime } from '@/lib/brain/earth';
import type { Line } from '@/lib/raven/crew';
import { usePrefs } from '@/lib/raven/prefs';
import type { CrewMind, Remark } from '@/lib/raven/ship/crewMind';
import type { RavenFlight } from '@/lib/raven/ship/flight';
import { shipMealToday, type ShipDay, type ShipDayLog } from '@/lib/raven/ship/shipDay';
import { CREW_SPOTS, LOG_SCREEN, POST_SPOTS, STATIONS, roomAt, type AboardCrewId, type StationId } from '@/lib/raven/ship/shipLayout';
import { talkLines } from '@/lib/raven/talk';
import { nextTalk } from '@/lib/raven/talkCount';
import type { Voyage } from '@/lib/raven/voyage';
import { postName, type PostId } from '@/lib/raven/ship/crew';
import { crewName } from './CrewHud';
import { headHeight } from './crewParts';

type Spot = { id: AboardCrewId | StationId | PostId | 'log'; name: string; x: number; y: number; z: number; reach?: number };

const SPOTS: readonly Spot[] = [
  ...CREW_SPOTS.map((c) => ({ id: c.id, name: c.name, x: c.x, y: c.y + headHeight(c.id), z: c.z })),
  { id: 'log', name: 'Ship log', x: LOG_SCREEN.x, y: 2.05, z: LOG_SCREEN.z },
  ...STATIONS.map((s) => ({ ...s, name: '' })),
  ...POST_SPOTS.map((s) => ({ ...s, name: '' })),
];
const isPost = (id: Spot['id']): id is PostId => POST_SPOTS.some((s) => s.id === id);
const POST_S = 0.8;
/** How long (s) each station takes. */
const STATION_S: Record<StationId, number> = { pilot: 0.8, eat: 2, shower: 5, engine: 5, exercise: 8 };
const isStation = (id: Spot['id']): id is StationId => id in STATION_S;
const DOING: Record<StationId, { ask: string; done: string }> = {
  pilot: { ask: 'Hold to fly The Raven', done: '' },
  eat: { ask: 'Hold to eat from your bag', done: '' },
  shower: { ask: 'Hold to take a shower', done: 'Showered today' },
  engine: { ask: 'Hold to look after the engines', done: 'Engines looked after today' },
  exercise: { ask: 'Hold to exercise', done: 'Exercised today' },
};

/** What a station offers now. Not `ready`: words only, nothing to hold. */
function stationOffer(id: StationId, day: ShipDay | null, underWay: boolean, taken: boolean): { label: string; ready: boolean } {
  if (id === 'pilot') return taken ? { label: 'Someone else is flying her', ready: false } : { label: DOING.pilot.ask, ready: true };
  if (!underWay || !day) return { label: 'Your day aboard starts when she flies', ready: false };
  if (id === 'eat') return { label: shipMealToday(day) ? 'Hold to eat the ship’s stew' : DOING.eat.ask, ready: true };
  return day.done.includes(id) ? { label: DOING[id].done, ready: false } : { label: DOING[id].ask, ready: true };
}
/** How close (m) you must stand, in the same room. */
const REACH_M = 2.6;
const HOLD_M = 0.4;
/** The open log closes once you are this far (m) from its stand. */
const LOG_LEAVE_M = 4.5;
/** How long (s) to hold before they speak, and how fast the ring empties when you let go. */
const HOLD_S = 0.6;
const RELEASE_RATE = 2;
/** Walking off within this long (ms) of a remark tells them it did not interest you. */
const WALKED_OFF_MS = 1500;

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
  mind: CrewMind;
  logOpen: boolean;
  onOpenLog: () => void;
  onCloseLog: () => void;
  flight: RavenFlight;
  day: ShipDayLog;
  /** The station being worked this moment, or null. */
  onWork: (id: StationId | null) => void;
  /** True while the player's hands are full (building, placing). */
  busy: boolean;
}

export function ShipLife({ whereAmI, voyage, mind, logOpen, onOpenLog, onCloseLog, flight, day, onWork, busy }: ShipLifeProps) {
  const [near, setNear] = useState<Spot | null>(null);
  const [said, setSaid] = useState<Line[] | null>(null);
  const [meal, setMeal] = useState<string | null>(null);
  const today = useSyncExternalStore(day.subscribe, day.get);
  const [taken, setTaken] = useState(false);
  /** Who already has the post in front of you. */
  const [postedBy, setPostedBy] = useState<string | null>(null);
  const [underWay, setUnderWay] = useState(false);
  const working = useRef<StationId | null>(null);
  const [prefs] = usePrefs();
  const [progress, setProgress] = useState(0);
  /** `spent` once a hold has done its work, until you let go. */
  const hold = useRef({ down: false, spent: false, value: 0 });
  const remark = useRef<(Remark & { who: AboardCrewId; at: number }) | null>(null);
  const group = useRef<THREE.Group>(null);
  const { look, turn } = useMemo(() => ({ look: new THREE.Vector3(), turn: new THREE.Quaternion() }), []);

  const act = useCallback(() => {
    if (!near) return;
    if (near.id === 'log') return onOpenLog();
    if (near.id === 'pilot') { flight.takeControls(); return; }
    if (near.id === 'eat') return setMeal(day.eat(flight.crew.manned('cook')).text);
    if (isPost(near.id)) { flight.crew.take(near.id, getEarthPoseTime()); return; }
    if (isStation(near.id)) { day.complete(near.id); return; }
    if (!voyage) return;
    // Asking for more is how they learn what you like hearing about.
    if (remark.current) mind.react(remark.current.who, remark.current.topic, true);
    const noticed = prefs.dialogue ? mind.remark(near.id) : null;
    remark.current = noticed && { ...noticed, who: near.id, at: Date.now() };
    setSaid(noticed?.lines ?? talkLines(near.id, voyage, nextTalk(near.id), prefs));
    day.complete('talk');
  }, [near, voyage, mind, prefs, onOpenLog, flight, day]);

  const station = !near ? null
    : isStation(near.id) ? stationOffer(near.id, today, underWay, taken)
    : isPost(near.id) ? (postedBy ? { label: `${postName(near.id)}: ${postedBy}`, ready: false } : { label: `Hold to be the ${postName(near.id).toLowerCase()}`, ready: true })
    : null;
  const ready = !station || station.ready;

  useFrame(({ camera }, delta) => {
    const me = whereAmI();
    if (logOpen && (!me || Math.hypot(me.x - LOG_SCREEN.x, me.z - LOG_SCREEN.z) > LOG_LEAVE_M)) onCloseLog();
    let best: Spot | null = null;
    let bestD = REACH_M;
    const room = me && roomAt(me.x, me.z);
    // Which way you are looking, in the ship frame.
    if (group.current) camera.getWorldDirection(look).applyQuaternion(group.current.getWorldQuaternion(turn).invert());
    const other = flight.flownByOther();
    if (other !== taken) setTaken(other);
    const holder = near && isPost(near.id) ? flight.crew.holder(near.id) : null;
    const who = holder && !holder.self ? crewName(holder.id) : null;
    if (who !== postedBy) setPostedBy(who);
    const mine = flight.crew.myPost();
    if ((flight.voyage() !== null) !== underWay) setUnderWay(!underWay);
    if (me && room && !busy && !logOpen && !flight.piloting() && group.current) {
      for (const s of SPOTS) {
        if (s.id === mine) continue;
        // Whoever you are already facing keeps a little slack, so the prompt never flickers at the edge.
        const held = s.id === near?.id;
        const d = Math.hypot(me.x - s.x, me.z - s.z) - (held ? HOLD_M : 0);
        if (d >= Math.min(bestD, s.reach ?? REACH_M) || roomAt(s.x, s.z) !== room) continue;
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
      setMeal(null);
      const r = remark.current;
      if (r && Date.now() - r.at < WALKED_OFF_MS) mind.react(r.who, r.topic, false);
      remark.current = null;
      hold.current.value = 0;
      // A key still down from the last person does not start on the next one.
      hold.current.spent = hold.current.down;
    }
    const h = hold.current;
    const takes = !near ? HOLD_S : isStation(near.id) ? STATION_S[near.id] : isPost(near.id) ? POST_S : HOLD_S;
    const held = !!best && best.id === near?.id && ready && h.down && !h.spent;
    const now = held && near && isStation(near.id) ? near.id : null;
    if (now !== working.current) onWork(working.current = now);
    if (held) {
      h.value = Math.min(1, h.value + Math.min(delta, 0.05) / takes);
      if (h.value === 1) {
        h.spent = true;
        act();
      }
    } else if (h.value > 0) h.value = Math.max(0, h.value - (Math.min(delta, 0.05) / takes) * RELEASE_RATE);
    if (h.value !== progress) setProgress(h.value);
  });

  const press = () => { hold.current.down = true; };
  const release = () => { hold.current.down = false; hold.current.spent = false; };
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== 'e' || isTyping(e.target)) return;
      press();
    };
    const onUp = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'e') release(); };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', release);
    };
  }, []);

  const label = !near ? '' : station ? station.label : near.id === 'log' ? 'Hold to read the ship log' : said ? 'Hold for more' : `Hold to talk to ${near.name}`;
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
            {meal && <p role="status" className="rounded-xl border border-[#6b5230] bg-[#1a130d]/90 px-3 py-2">{meal}</p>}
            {!ready ? <p className="rounded-lg border border-[#6b5230]/70 bg-[#1a130d]/90 px-3 py-1.5 text-sm text-[#d2bf9f]">{label}</p> : <button
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                press();
              }}
              onPointerUp={release}
              onPointerCancel={release}
              onLostPointerCapture={release}
              onContextMenu={(e) => e.preventDefault()}
              // A screen reader or the Enter key cannot hold: their click has no pointer behind it.
              onClick={(e) => { if (e.detail === 0) act(); }}
              className="flex min-h-11 touch-none items-center gap-2 rounded-lg border border-[#6b5230] bg-[#2d241a]/95 px-3.5 py-2 font-semibold text-[#ffd9a0]"
            >
              <HoldProgressRing value={progress} />
              {label} <kbd className="hidden rounded border border-[#ffd9a0]/60 px-1.5 text-xs sm:inline">E</kbd>
            </button>}
          </div>
        </Html>
      )}
    </group>
  );
}
