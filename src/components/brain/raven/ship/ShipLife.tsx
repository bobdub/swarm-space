/**
 * ShipLife — what you can do aboard: walk up to someone and talk, up to the
 * bridge's log stand and read it, take the pilot's controls, share food for
 * the stew pot, do one of the day's tasks at its station (`shipDay.ts`), lie
 * down in a bunk, read Dan's book.fate, drop the anchor, or press the button by the back door: home to the village or, in
 * space, outside on a rope (`Ropes.tsx`). The words hang in the air beside whoever
 * is speaking; walk away and they stop. Nothing here takes the controls.
 * Everything is press-and-hold, with the same ring as building, so a stray key
 * or tap never starts anything; a task takes as long as its ring.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { GameAction } from '@/components/brain/hud/ActionDock';
import { getEarthPoseTime } from '@/lib/brain/earth';
import { getLife, heldFood } from '@/lib/brain/life/lifeStore';
import type { Line } from '@/lib/raven/crew';
import { usePrefs } from '@/lib/raven/prefs';
import type { CrewMind, Remark } from '@/lib/raven/ship/crewMind';
import { inCompany, isRavenAnchored, isRavenInSpace, subscribeRaven, type RavenFlight } from '@/lib/raven/ship/flight';
import { shipClock, shipMealToday, taskState, type DayPart, type ShipDay, type ShipDayLog } from '@/lib/raven/ship/shipDay';
import { POT_FOODS, POT_MAX_BOWLS, type StewPot } from '@/lib/raven/ship/stewPot';
import { BUNK_SPOTS, CREW_SPOTS, EPISODE_SCREEN, LOG_SCREEN, POST_SPOTS, STATIONS, TAVERN_DOOR, roomAt, type AboardCrewId, type BunkId, type StationId } from '@/lib/raven/ship/shipLayout';
import { talkLines } from '@/lib/raven/talk';
import { nextTalk } from '@/lib/raven/talkCount';
import type { Voyage } from '@/lib/raven/voyage';
import { postName, type PostId } from '@/lib/raven/ship/crew';
import { crewName } from './CrewHud';
import type { ScreenState } from './EpisodeFilm';
import { headHeight } from './crewParts';

type Spot = { id: AboardCrewId | StationId | PostId | BunkId | 'log' | 'tavern' | 'screen'; name: string; x: number; y: number; z: number; reach?: number };

const SPOTS: readonly Spot[] = [
  // Bob is wherever she lies (`bobCat.ts`).
  ...CREW_SPOTS.filter((c) => c.id !== 'bob').map((c) => ({ id: c.id, name: c.name, x: c.x, y: c.y + headHeight(c.id), z: c.z })),
  { id: 'log', name: 'Ship log', x: LOG_SCREEN.x, y: 2.05, z: LOG_SCREEN.z },
  // A step in from the hull, so it counts as in the room.
  { id: 'tavern', name: 'Tavern door', x: TAVERN_DOOR.x - 0.2, y: 1.5, z: TAVERN_DOOR.z, reach: 1.9 },
  { id: 'screen', name: 'DWMW screen', x: EPISODE_SCREEN.x, y: 1, z: EPISODE_SCREEN.z + 0.1 },
  ...STATIONS.map((s) => ({ ...s, name: '' })),
  ...POST_SPOTS.map((s) => ({ ...s, name: '' })),
  ...BUNK_SPOTS.map(({ id, x, y, z, reach }) => ({ id, x, y, z, reach, name: '' })),
];
const isPost = (id: Spot['id']): id is PostId => POST_SPOTS.some((s) => s.id === id);
const isBunk = (id: Spot['id']): id is BunkId => BUNK_SPOTS.some((s) => s.id === id);
const POST_S = 0.8;
/** How long (s) each station takes. */
const STATION_S: Record<StationId, number> = { pilot: 0.8, eat: 2, morning: 1.2, shower: 5, engine: 5, exercise: 8, water: 1.5, stew: 0.6, home: 1.2, calendar: 1.2, anchor: 1.2 };
const isStation = (id: Spot['id']): id is StationId => id in STATION_S;
interface Offer { label: string; ready: boolean }
const offer = (label: string): Offer => ({ label, ready: true });
/** Words only, nothing to hold. */
const closed = (label: string): Offer => ({ label, ready: false });
const NOT_YET = closed('Your day aboard starts when she flies');

/** What a station offers now, and why not when it doesn't. */
function stationOffer(id: StationId, day: ShipDay | null, underWay: boolean, taken: boolean, part: DayPart, bowls: number, mates: boolean, calendar: 'open' | 'you' | 'crew', inSpace: boolean, aloft: boolean, anchored: boolean): Offer {
  if (id === 'pilot') return taken ? closed('Someone else is flying her') : offer('Hold to fly The Raven');
  if (id === 'home') return inSpace ? offer('Hold to go outside') : aloft ? closed('Spacewalks start in space. The tavern door is the way off') : offer('Hold to go back to the village');
  if (id === 'anchor') return anchored ? offer('Hold to raise the anchor') : !underWay ? closed('She is home and needs no anchor')
    : aloft && !inSpace ? closed('The anchor drops in space or on the ground') : offer('Hold to drop the anchor');
  if (id === 'stew') return offer(`Hold to share your food · ${bowls} in the pot`);
  if (!underWay || !day) return NOT_YET;
  if (id === 'eat') {
    if (part !== 'morning' && !getLife().ghost) return closed('The galley opens again in the morning');
    return offer(shipMealToday(day) || bowls > 0 ? 'Hold to eat ship’s stew' : 'Hold to eat from your bag');
  }
  if (getLife().ghost) return closed('You are a ghost. Eat in the galley first');
  if (id === 'calendar') {
    if (calendar !== 'open') return closed(calendar === 'you' ? 'You checked off today' : 'Today is already checked off');
    return offer(mates ? 'Hold to check off today' : 'Hold to check off today · the reward needs a crewmate');
  }
  const state = taskState(day, id, part);
  switch (id) {
    case 'morning': return state === 'done' ? closed('Checked in this morning') : state !== 'open' ? closed('Check in here in the morning')
      : mates ? offer('Hold to check in for the morning') : closed('The morning reward needs a crewmate aboard');
    case 'shower': return state === 'open' ? offer('Hold to take a shower') : closed(state === 'done' ? 'Showered today' : state === 'later' ? 'Showers open in the morning' : 'Showers are before midday');
    case 'water': return state === 'open' ? offer('Hold to drink water') : closed('You have had your water today');
    case 'engine': return state === 'open' ? offer('Hold to look after the engines') : closed('Engines looked after today');
    case 'exercise':
      return state === 'open' ? offer('Hold to exercise')
        : closed(state === 'done' ? 'Exercised today' : part === 'night' || part === 'early' ? 'The gym is closed for the night' : state === 'later' ? 'Eat breakfast before you exercise' : 'No exercise today without breakfast');
  }
}
const PLACES = { log: 'Hold to read the ship log', tavern: 'Hold to go to the tavern', screen: 'Hold to watch DWMW' };

function bunkOffer(sleeper: string | null, underWay: boolean): Offer {
  return sleeper ? closed(`${sleeper} is asleep here`) : !underWay ? NOT_YET : offer('Hold to sleep');
}

/** The food in your bag that can go in the pot, one tap at a time. */
function ShareFood({ pot, bowls }: { pot: StewPot; bowls: number }) {
  const mine = POT_FOODS.map((f) => ({ ...f, held: heldFood(f.id) })).filter((f) => f.held >= f.needs);
  return (
    <div data-raven-pot="" className="w-60 rounded-xl border border-[#6b5230] bg-[#1a130d]/95 p-2.5">
      <p role="status" className="mb-2 text-sm"><strong className="text-[#ffc56a]">Stew pot</strong> · {bowls} {bowls === 1 ? 'bowl' : 'bowls'}</p>
      {bowls >= POT_MAX_BOWLS ? <p className="text-sm text-[#d2bf9f]">The pot is full.</p>
        : !mine.length ? <p className="text-sm text-[#d2bf9f]">You have no food in your bag for the pot.</p> : (
          <div className="flex max-h-40 flex-wrap justify-center gap-1.5 overflow-y-auto overscroll-contain">
            {mine.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-label={`Put ${f.needs} ${f.label} in the pot, you have ${f.held}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => pot.share(f.id, getEarthPoseTime())}
                className="min-h-11 rounded-lg border border-[#6b5230] bg-[#2d241a] px-2.5 text-xs font-semibold text-[#ffd9a0] active:bg-[#4a3a26]"
              >
                {f.icon} {f.needs} {f.label} <span className="font-normal text-[#d2bf9f]">of {f.held}</span>
              </button>
            ))}
          </div>
        )}
    </div>
  );
}

/** How close (m) you must stand, in the same room. */
const REACH_M = 2.6;
const HOLD_M = 0.4;
/** Between two within reach: how far (m) off to the side counts against one, and how much the one already offered is favoured. */
const ASIDE_M = 1.2;
const KEEP_M = 0.15;
/** The open log closes once you are this far (m) from its stand. */
const LOG_LEAVE_M = 4.5;
const SCREEN_ROOM = roomAt(EPISODE_SCREEN.x, EPISODE_SCREEN.z);
/** How long (s) to hold before they speak, and how fast the ring empties when you let go. */
const HOLD_S = 0.6;
const SECOND_S = 0.8;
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
  /** Dan opens book.fate for you. */
  onOpenBook: () => void;
  onCloseLog: () => void;
  /** Go through the door to the tavern. */
  onTavern: () => void;
  /** Ship's news, for the chat. */
  onNews: (text: string) => void;
  /** The bunk room's DWMW screen, and turning it on, off or up to the whole window. */
  screen: ScreenState;
  setScreen: (screen: ScreenState) => void;
  flight: RavenFlight;
  day: ShipDayLog;
  /** The station being worked this moment, or null. */
  onWork: (id: StationId | null) => void;
  /** The button by the back door: to the village, or out on a rope. */
  onHome: () => void;
  /** True while the player's hands are full (building, placing). */
  busy: boolean;
}

export function ShipLife({ whereAmI, voyage, mind, logOpen, onOpenLog, onOpenBook, onCloseLog, onTavern, onNews, screen, setScreen, flight, day, onWork, onHome, busy }: ShipLifeProps) {
  const [near, setNear] = useState<Spot | null>(null);
  const [said, setSaid] = useState<Line[] | null>(null);
  const [meal, setMeal] = useState<string | null>(null);
  const today = useSyncExternalStore(day.subscribe, day.get);
  const bowls = useSyncExternalStore(flight.pot.subscribe, flight.pot.bowls);
  const inSpace = useSyncExternalStore(subscribeRaven, isRavenInSpace);
  const aloft = useSyncExternalStore(subscribeRaven, () => !flight.landed());
  const anchored = useSyncExternalStore(subscribeRaven, isRavenAnchored);
  const [sharing, setSharing] = useState(false);
  const [part, setPart] = useState<DayPart>('morning');
  const [taken, setTaken] = useState(false);
  const [mates, setMates] = useState(false);
  const [calendar, setCalendar] = useState<'open' | 'you' | 'crew'>('open');
  /** Who already has the post or bunk in front of you. */
  const [postedBy, setPostedBy] = useState<string | null>(null);
  const [underWay, setUnderWay] = useState(false);
  const working = useRef<StationId | null>(null);
  const [prefs] = usePrefs();
  const [progress, setProgress] = useState(0);
  /** `spent` once a hold has done its work, until you let go. */
  const hold = useRef({ down: false, spent: false, value: 0 });
  /** Whether what is held is the second thing (Q): shooing Bob or reading Dan's book, not talking to them. */
  const [second, setSecond] = useState(false);
  const remark = useRef<(Remark & { who: AboardCrewId; at: number }) | null>(null);
  const group = useRef<THREE.Group>(null);
  const { look, turn } = useMemo(() => ({ look: new THREE.Vector3(), turn: new THREE.Quaternion() }), []);

  const act = useCallback(() => {
    if (!near) return;
    if (near.id === 'log') return onOpenLog();
    if (near.id === 'tavern') return onTavern();
    if (near.id === 'screen') return setScreen('on');
    if (near.id === 'pilot') { flight.takeControls(); return; }
    if (near.id === 'eat') return setMeal(day.eat(getEarthPoseTime(), flight.crew.manned('cook'), flight.pot).text);
    if (near.id === 'home') return onHome();
    if (near.id === 'anchor') { if (!flight.raiseAnchor()) flight.dropAnchor(); return; }
    if (near.id === 'stew') return setSharing(true);
    if (near.id === 'calendar') { flight.calendar.check(getEarthPoseTime(), inCompany()); return; }
    if (isBunk(near.id)) { flight.lieDown(near.id); return; }
    if (isPost(near.id)) { flight.crew.take(near.id, getEarthPoseTime()); return; }
    if (isStation(near.id)) { day.complete(near.id, getEarthPoseTime()); return; }
    if (!voyage) return;
    // Asking for more is how they learn what you like hearing about.
    if (remark.current) mind.react(remark.current.who, remark.current.topic, true);
    const noticed = prefs.dialogue ? mind.remark(near.id) : null;
    remark.current = noticed && { ...noticed, who: near.id, at: Date.now() };
    setSaid(noticed?.lines ?? talkLines(near.id, voyage, nextTalk(near.id), prefs));
    day.complete('talk', getEarthPoseTime());
  }, [near, voyage, mind, prefs, onOpenLog, onTavern, setScreen, onHome, flight, day]);

  const shoo = useCallback(() => {
    const me = whereAmI();
    const to = me && flight.cat.shoo(me.x, me.z, getEarthPoseTime());
    if (to) onNews(`Bob gets up and heads for ${to.name}.`);
  }, [whereAmI, flight, onNews]);
  /** What Q does here. */
  const other = near?.id === 'bob' ? shoo : near?.id === 'dan' ? onOpenBook : null;

  const station = !near ? null
    : isStation(near.id) ? stationOffer(near.id, today, underWay, taken, part, bowls, mates, calendar, inSpace, aloft, anchored)
    : isBunk(near.id) ? bunkOffer(postedBy, underWay)
    : isPost(near.id) ? (postedBy ? closed(`${postName(near.id)}: ${postedBy}`) : offer(`Hold to be the ${postName(near.id).toLowerCase()}`))
    : null;
  const ready = !station || station.ready;

  useFrame(({ camera }, delta) => {
    const me = whereAmI();
    if (logOpen && (!me || Math.hypot(me.x - LOG_SCREEN.x, me.z - LOG_SCREEN.z) > LOG_LEAVE_M)) onCloseLog();
    let best: Spot | null = null;
    let bestScore = Infinity;
    const room = me && roomAt(me.x, me.z);
    // Walking out on the film turns it off.
    if (screen !== 'off' && room !== SCREEN_ROOM) setScreen('off');
    // Which way you are looking, in the ship frame.
    if (group.current) camera.getWorldDirection(look).applyQuaternion(group.current.getWorldQuaternion(turn).invert());
    const flown = flight.flownByOther();
    if (flown !== taken) setTaken(flown);
    const company = inCompany();
    if (company !== mates) setMates(company);
    const page = flight.calendar.today(getEarthPoseTime());
    if (page !== calendar) setCalendar(page);
    const holder = near && (isPost(near.id) || isBunk(near.id)) ? flight.crew.holder(near.id) : null;
    const who = holder && !holder.self ? crewName(holder.id) : null;
    if (who !== postedBy) setPostedBy(who);
    const hours = shipClock(getEarthPoseTime()).part;
    if (hours !== part) setPart(hours);
    const mine = flight.crew.myPost();
    if ((flight.voyage() !== null) !== underWay) setUnderWay(!underWay);
    if (me && room && !busy && !logOpen && !flight.piloting() && !flight.crew.myBunk() && group.current) {
      const cat = flight.cat.at(getEarthPoseTime());
      const bob: Spot[] = cat.walking ? [] : [{ id: 'bob', name: 'Bob the Green Cat', x: cat.x, y: cat.y + headHeight('bob'), z: cat.z }];
      for (const s of [...SPOTS, ...bob]) {
        if (s.id === mine || (s.id === 'screen' && screen !== 'off')) continue;
        const held = s.id === near?.id;
        const away = Math.hypot(me.x - s.x, me.z - s.z);
        // Whoever you are already facing keeps a little slack, so the prompt never flickers at the edge.
        if (away - (held ? HOLD_M : 0) >= (s.reach ?? REACH_M) || roomAt(s.x, s.z) !== room) continue;
        // Only what you are facing, so E never answers for something behind.
        // Measured from you, not from the camera hanging back over your shoulder.
        const facing = (look.x * (s.x - me.x) + look.z * (s.z - me.z)) / (Math.hypot(look.x, look.z) * away || 1);
        if (facing < (held ? 0.3 : 0.6)) continue;
        // Side by side on the galley counter, the one straight ahead wins.
        const score = away + (1 - facing) * ASIDE_M - (held ? KEEP_M : 0);
        if (score >= bestScore) continue;
        best = s;
        bestScore = score;
      }
    }
    if (best?.id !== near?.id) {
      setNear(best);
      setSaid(null);
      setMeal(null);
      setSharing(false);
      const r = remark.current;
      if (r && Date.now() - r.at < WALKED_OFF_MS) mind.react(r.who, r.topic, false);
      remark.current = null;
      hold.current.value = 0;
      // A key still down from the last person does not start on the next one.
      hold.current.spent = hold.current.down;
    }
    const h = hold.current;
    const takes = !near ? HOLD_S : second ? SECOND_S : isStation(near.id) ? STATION_S[near.id] : isPost(near.id) || isBunk(near.id) ? POST_S : HOLD_S;
    const held = !!best && best.id === near?.id && (second ? !!other : ready) && h.down && !h.spent;
    const now = held && near && isStation(near.id) ? near.id : null;
    if (now !== working.current) onWork(working.current = now);
    if (held) {
      h.value = Math.min(1, h.value + Math.min(delta, 0.05) / takes);
      if (h.value === 1) {
        h.spent = true;
        if (second) other?.();
        else act();
      }
    } else if (h.value > 0) h.value = Math.max(0, h.value - (Math.min(delta, 0.05) / takes) * RELEASE_RATE);
    if (h.value !== progress) setProgress(h.value);
  });

  const press = (q = false) => {
    setSecond((was) => {
      if (was !== q) hold.current.value = 0;
      return q;
    });
    hold.current.down = true;
    hold.current.spent = false;
  };
  const release = () => { hold.current.down = false; hold.current.spent = false; };
  /** The finger holding the button: another one coming off the joystick must not let go of it. */
  const finger = useRef<number | null>(null);
  const lift = useCallback((e: { pointerId: number }) => {
    if (e.pointerId !== finger.current) return;
    finger.current = null;
    hold.current.down = false;
    hold.current.spent = false;
  }, []);
  const holdBind = (q = false) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      e.stopPropagation();
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
      finger.current = e.pointerId;
      press(q);
    },
    onPointerUp: lift,
    onPointerCancel: lift,
    onLostPointerCapture: lift,
  });
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || !/^[eq]$/i.test(e.key) || isTyping(e.target)) return;
      press(e.key.toLowerCase() === 'q');
    };
    const onUp = (e: KeyboardEvent) => { if (/^[eq]$/i.test(e.key)) release(); };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', release);
    // A finished task takes its button away from under the finger: the letting go is heard here.
    window.addEventListener('pointerup', lift);
    window.addEventListener('pointercancel', lift);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', release);
      window.removeEventListener('pointerup', lift);
      window.removeEventListener('pointercancel', lift);
    };
  }, [lift]);

  const label = !near ? '' : station ? station.label : near.id in PLACES ? PLACES[near.id as keyof typeof PLACES] : said ? 'Hold for more' : `Hold to talk to ${near.name}`;
  return (
    <group ref={group}>
      {/* The buttons go to the dock; Html is only the way there from inside the canvas. */}
      {screen === 'on' && <Html>
        <GameAction testId="raven-screen-max" label="Maximize DWMW" text="Maximize" order={-3} onRelease={() => setScreen('max')} />
        <GameAction testId="raven-screen-off" label="Turn off DWMW" text="Turn off" order={-2} onRelease={() => setScreen('off')} />
      </Html>}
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
            {sharing ? <ShareFood pot={flight.pot} bowls={bowls} /> : !ready ? <p className="rounded-lg border border-[#6b5230]/70 bg-[#1a130d]/90 px-3 py-1.5 text-sm text-[#d2bf9f]">{label}</p> : <GameAction
              testId="raven-act"
              label={label}
              text={label.replace(/^Hold (to |for )/, '').replace(/^./, (c) => c.toUpperCase())}
              title={`${label} (E)`}
              hold={holdBind()}
              progress={second ? 0 : progress}
              onKeyboard={act}
            />}
            {near.id === 'bob' && <GameAction
              testId="raven-shoo"
              label="Hold to shoo her off"
              text="Shoo her off"
              title="Hold to shoo her off (Q)"
              order={-1}
              hold={holdBind(true)}
              progress={second ? progress : 0}
              onKeyboard={shoo}
            />}
            {near.id === 'dan' && <GameAction
              testId="raven-book"
              label="Hold to read book.fate"
              text="Read book.fate"
              title="Hold to read book.fate (Q)"
              order={-1}
              hold={holdBind(true)}
              progress={second ? progress : 0}
              onKeyboard={onOpenBook}
            />}
          </div>
        </Html>
      )}
    </group>
  );
}
