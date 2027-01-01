/**
 * CrewHud — who is aboard and at which post, the panel of the post you hold,
 * the bunk you sleep in, and the way back for someone who dropped out. Says in the chat when somebody
 * comes or goes, and in a pop-up when the controls change hands.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { toast } from 'sonner';
import { GameAction } from '@/components/brain/hud/ActionDock';
import { getEarthPoseTime } from '@/lib/brain/earth';
import { getMapLandmarks, type MapLandmark } from '@/lib/brain/mapLandmarks';
import { mendLife } from '@/lib/brain/life/lifeStore';
import { moveInput } from '@/lib/brain/moveInput';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import {
  CREW_MAX, LIFE_SUPPORT_PER_S, POSTS, bearingTo, postName, sayBearing, saySight, sightOf, type CrewMember, type PostId,
} from '@/lib/raven/ship/crew';
import { CrewNews } from '@/lib/raven/ship/crewNews';
import { WORLDS, WORLD_IDS, courseName, worldNamed, type World } from '@/lib/raven/ship/worlds';
import { type ShipDayLog } from '@/lib/raven/ship/shipDay';
import { sayAsleep } from './ShipDayCard';
import type { ShipPose } from '@/lib/raven/ship/berth';
import type { Purse } from '@/lib/raven/ship/purse';
import type { PilotNote, RavenFlight } from '@/lib/raven/ship/flight';

const LOOK_MS = 500;

/** Names outlast the avatar, so we can still say who dropped out. */
const names = new Map<string, string>();
export function crewName(id: string): string {
  const said = getBrainPhysics().getBody(`peer-${id}`)?.meta?.username;
  if (typeof said === 'string' && said) names.set(id, said);
  return names.get(id) ?? 'Someone';
}

/** What the lookout calls out about the ground below. */
export function groundCall(why: PilotNote): string {
  return why === null ? 'Good ground to land on below'
    : why === 'wet' ? 'Water below'
    : why === 'steep' ? 'Too steep to land below'
    : why === 'hot' ? 'Lava below'
    : 'Something in the way below';
}

/** Where the navigator is taking her, as seen from her bow. */
export function courseLine(raven: RavenFlight): string | null {
  const c = raven.crew.course();
  if (!c) return null;
  // Out in space, and near another world, the pilot's line (`skyLine`) says the way there.
  if (raven.inSpace() || raven.world().id !== 'earth') return null;
  const world = worldNamed(c.name);
  return world ? saySight(c.name, sightOf(raven.now().pose, world)) : `${c.name}: ${sayBearing(bearingTo(raven.now().pose, c.n))}`;
}
/** Worlds have no place on the Earth: any direction will do for one. */
const NOWHERE: [number, number, number] = [0, 1, 0];

/** The world she stands on or flies low over. Out in space there is none. */
const here = (raven: RavenFlight): World | null => (raven.inSpace() ? null : raven.world());
/** Where she is bound for off the Earth: the course if it leads to a world, else home, or from near home the Moon. */
function bound(raven: RavenFlight): World {
  const set = worldNamed(raven.crew.course()?.name);
  if (set && set !== here(raven)) return set;
  const near = raven.world().id;
  return near === 'earth' ? WORLDS.moon : WORLDS.earth;
}
/** In space, and around any world but the Earth: where to find the one she is bound for. */
export function skyLine(raven: RavenFlight): string | null {
  if (here(raven)?.id === 'earth') return null;
  const to = bound(raven);
  return saySight(courseName(to), sightOf(raven.now().pose, to));
}
/** Set her course for the next world along. */
export function nextWorld(raven: RavenFlight): void {
  const from = here(raven);
  const all = WORLD_IDS.map((id) => WORLDS[id]).filter((w) => w !== from);
  const to = all[(all.indexOf(bound(raven)) + 1) % all.length];
  raven.crew.setCourse(NOWHERE, courseName(to), getEarthPoseTime(), raven.piloting());
}

interface Seen {
  aboard: boolean;
  underWay: boolean;
  canReturn: boolean;
  /** The world you were left on, with no ship there and no place aboard her. */
  stranded: string | null;
  pilot: string | null;
  /** Where the autopilot is taking her. */
  auto: string | null;
  anchored: boolean;
  crew: readonly CrewMember[];
}

/** Watches the ship twice a second, mends Health while life support is worked, and tells the news. `onNews` gets who came and went, for the chat; keep it the same between renders. */
export function useCrewWatch(raven: RavenFlight, onNews: (text: string) => void): Seen {
  const [seen, setSeen] = useState<Seen>({ aboard: false, underWay: false, canReturn: false, stranded: null, pilot: null, auto: null, anchored: false, crew: [] });
  const old = useRef<Seen | null>(null);
  useEffect(() => {
    old.current = null;
    const news = new CrewNews();
    let turned = raven.turnedAway();
    let last = performance.now();
    const look = () => {
      const now = performance.now();
      const dt = Math.min(2, (now - last) / 1000);
      last = now;
      const on = raven.walkingOn();
      const next: Seen = {
        aboard: raven.aboard() !== null, underWay: raven.voyage() !== null, canReturn: raven.canReturn(), stranded: on && !raven.canReturn() && !(raven.landed() && raven.world() === on) ? on.called : null, pilot: raven.pilot(), auto: raven.autopilot()?.name ?? null, anchored: raven.anchored(),
        crew: raven.crew.aboard().map((m) => ({ ...m })),
      };
      if (next.aboard && next.underWay && raven.crew.manned('life') && !raven.runOut().length) mendLife(LIFE_SUPPORT_PER_S * dt);
      if (raven.turnedAway() !== turned) {
        turned = raven.turnedAway();
        toast.message('The Raven is full', { id: 'raven-full', description: 'All seven places are taken. Someone has to step off first.' });
      }
      if (raven.flewHome()) toast.message('The Raven flew home to Earth', { id: 'raven-anchor', description: 'None of her crew was online for five minutes.' });
      const was = old.current;
      if (was?.aboard && next.aboard && next.underWay && was.anchored !== next.anchored) {
        toast.message(next.anchored ? 'The anchor is down' : 'The anchor is up', {
          id: 'raven-anchor', description: next.anchored ? 'She waits here while any of her crew is online in SWARM.' : 'Left empty for five minutes, she flies home.',
        });
      }
      for (const { id, came } of news.look(next.aboard ? next.crew.filter((m) => !m.self).map((m) => m.id) : null, now)) {
        onNews(`${crewName(id)} ${came ? 'came aboard' : 'left the ship'}.`);
      }
      if (was?.aboard && next.aboard) {
        const mine = next.crew.find((m) => m.self)?.id;
        if (was.pilot !== next.pilot && was.pilot !== mine && next.pilot !== mine) {
          if (next.pilot) toast.message(`${crewName(next.pilot)} has the controls`, { id: 'raven-pilot', description: undefined });
          else if (next.underWay && was.pilot) {
            toast.message(`${crewName(was.pilot)} let go of the controls`, {
              id: 'raven-pilot', description: raven.landed() ? 'The front console is free.' : next.auto ? `The autopilot is taking her to ${inWords(next.auto)}. The front console is free.` : 'She is holding steady. The front console is free.',
            });
          }
        }
        if (next.underWay && next.auto !== was.auto) {
          const lost = raven.nowhereToLand();
          const say = (what: string, description?: string) => toast.message(what, { id: 'raven-auto', description });
          if (next.auto) say(`Autopilot on: ${next.auto}`, next.pilot !== null && next.pilot === mine ? 'She lands by herself. Leave the controls if you like, or steer to take over.' : 'She flies and lands by herself.');
          else if (raven.landed()) say(`The autopilot has landed her: ${was.auto}`);
          else if (lost) say(`No place to land near ${inWords(lost)}`, 'The autopilot is off and she hovers. Take the controls, or choose another place.');
          else say('Autopilot off', next.pilot === null ? 'She is holding steady. The front console is free.' : undefined);
        }
      }
      for (const m of next.crew) {
        if (m.self) continue;
        const name = crewName(m.id);
        if (next.aboard && m.ghost && !was?.crew.some((o) => o.id === m.id && o.ghost)) {
          toast.message(`${name} is a ghost`, { id: `raven-ghost-${m.id}`, description: 'A meal brings them back. Share food in the stew pot if there is none.' });
        }
      }
      old.current = next;
      setSeen((s) => (JSON.stringify(s) === JSON.stringify(next) ? s : next));
    };
    look();
    const id = window.setInterval(look, LOOK_MS);
    return () => window.clearInterval(id);
  }, [raven, onNews]);
  return seen;
}

/** The name of a course in the middle of a sentence: "the Moon", "Nest". */
const inWords = (name: string): string => worldNamed(name)?.called ?? name;

export function CrewCard({ seen, open, onToggle }: { seen: Seen; open: boolean; onToggle: () => void }) {
  const { crew, pilot, auto, underWay } = seen;
  const Icon = open ? ChevronUp : ChevronDown;
  const say = (m: CrewMember) => (m.self ? 'You' : crewName(m.id));
  const flying = crew.find((m) => m.id === pilot);
  const idle = crew.filter((m) => m !== flying && !m.post && !m.bunk);
  const sleeping = crew.filter((m) => m.bunk);
  const ghosts = crew.filter((m) => m.ghost);
  const row = (key: string, name: string, who: CrewMember | undefined, doing: string, nobody = 'free') => (
    <li key={key}>
      <div className="flex justify-between gap-2">
        <span>{name}</span>
        <span className={who ? 'max-w-[7.5rem] truncate font-semibold text-[#ffc56a]' : 'text-[#a99a80]'}>{who ? say(who) : nobody}</span>
      </div>
      {who && underWay && <span className="block text-xs text-[#d2bf9f]">{doing}</span>}
    </li>
  );
  return (
    <section data-no-look="true" data-raven-crew="" aria-label="The Raven’s crew" className="rounded-xl border border-[#4a3a26] bg-[#120e0b]/85">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-11 w-full items-center justify-between px-3">
        <strong className="text-[#e9a94c]">Crew</strong>
        <span className="flex items-center gap-1 tabular-nums">{crew.length} of {CREW_MAX}<Icon className="h-4 w-4" /></span>
      </button>
      {open && (
        <div className="px-3 pb-3">
          <ul className="space-y-1.5">
            {row('pilot', 'Pilot', flying, auto ? `Autopilot to ${inWords(auto)}` : 'At the controls', auto ? 'autopilot' : undefined)}
            {POSTS.map((p) => row(p.id, p.name, crew.find((m) => m.post === p.id), p.doing))}
          </ul>
          {ghosts.length > 0 && (
            <p className="mt-2 border-t border-[#4a3a26] pt-2 text-xs text-[#a5e3ea]">{ghosts.length > 1 ? 'Ghosts' : 'Ghost'}, until fed: {ghosts.map(say).join(', ')}</p>
          )}
          {sleeping.length > 0 && (
            <p className="mt-2 border-t border-[#4a3a26] pt-2 text-xs text-[#d2bf9f]">Asleep: {sleeping.map(say).join(', ')}</p>
          )}
          {idle.length > 0 && (
            <p className="mt-2 border-t border-[#4a3a26] pt-2 text-xs text-[#d2bf9f]">Also aboard: {idle.map(say).join(', ')}</p>
          )}
        </div>
      )}
    </section>
  );
}

/** Places to set a course for: the other worlds, and over the Earth her berth and the nearest of each kind. */
export function places(raven: RavenFlight): Pick<MapLandmark, 'key' | 'label' | 'n'>[] {
  const at = here(raven);
  const worlds = WORLD_IDS.filter((id) => id !== at?.id).map((id) => ({ key: id, label: courseName(WORLDS[id]), n: NOWHERE }));
  if (at?.id !== 'earth') return worlds;
  const { pose } = raven.now();
  // Home is where she stands beside the village, not the middle of it.
  const near = getMapLandmarks().map((m) => (m.kind === 'home' ? { ...m, n: raven.berth.pose.up } : m)).map((m) => ({ m, d: bearingTo(pose, m.n).metres })).sort((a, b) => a.d - b.d);
  const seen = new Set<string>();
  const kinds = near.filter(({ m }) => !seen.has(m.label) && seen.add(m.label)).map(({ m }) => m);
  const home = kinds.filter((m) => m.kind === 'home');
  return [...worlds, ...home, ...kinds.filter((m) => m.kind !== 'home').slice(0, 8 - home.length)];
}

function sayPlace(pose: ShipPose, { label, n }: Pick<MapLandmark, 'label' | 'n'>): string {
  const world = worldNamed(label);
  return world ? saySight(label, sightOf(pose, world)) : sayBearing(bearingTo(pose, n));
}

/** A finger that moved further than this (px) was scrolling. */
const TAP_PX = 10;

/** A button for each place there is to go. `on`: the one she is bound for. */
export function PlacePicks({ raven, marks, on, onPick }: { raven: RavenFlight; marks: ReturnType<typeof places>; on?: string; onPick: (m: ReturnType<typeof places>[number]) => void }) {
  /** A press, not a click: a phone makes no click for a second finger. It counts when let go where it began, so the list can still be scrolled. */
  const pressed = useRef<{ id: number; x: number; y: number } | null>(null);
  const { pose } = raven.now();
  return (
    <div data-no-look="true" className="pointer-events-auto flex max-h-36 flex-wrap justify-center gap-1.5 overflow-y-auto overscroll-contain">
      {marks.map((m) => (
        <button
          key={m.key}
          type="button"
          aria-pressed={on === m.label}
          title={sayPlace(pose, m)}
          onPointerDown={(e) => { if (e.button <= 0) pressed.current = { id: e.pointerId, x: e.clientX, y: e.clientY }; }}
          onPointerUp={(e) => {
            const p = pressed.current;
            if (p?.id !== e.pointerId) return;
            pressed.current = null;
            if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > TAP_PX) return;
            onPick(m);
            e.currentTarget.blur();
          }}
          onPointerCancel={(e) => { if (pressed.current?.id === e.pointerId) pressed.current = null; }}
          // A click with no pointer behind it is a key or a screen reader.
          onClick={(e) => { if (e.detail === 0) onPick(m); }}
          className={`min-h-11 rounded-lg border px-3 text-xs font-semibold sm:min-h-9 ${on === m.label ? 'border-[#ffc56a] bg-[#4a3a26] text-[#ffc56a]' : 'border-[#6b5230] bg-[#2d241a]/95 text-[#ffd9a0]'}`}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

/** The panel of the post you hold, in the pilot's own place on the screen. */
export function PostPanel({ raven, post, underWay, mobile }: { raven: RavenFlight; post: PostId; underWay: boolean; mobile: boolean }) {
  const [, tick] = useState(0);
  const [marks, setMarks] = useState<ReturnType<typeof places>>([]);
  useEffect(() => {
    const look = () => {
      if (post === 'navigator') setMarks(places(raven));
      tick((n) => (n + 1) & 0xffff);
    };
    look();
    const id = window.setInterval(look, 1000);
    return () => window.clearInterval(id);
  }, [raven, post]);

  const { rampLength } = raven.now();
  const course = raven.crew.course();
  const state = !underWay ? 'Waiting for a pilot'
    : post === 'navigator' ? skyLine(raven) ?? courseLine(raven) ?? 'No course set'
    : post === 'lookout' ? (rampLength > 0 ? 'On the ground' : raven.inSpace() ? 'Nothing below but stars' : groundCall(raven.groundBelow()))
    : POSTS.find((p) => p.id === post)!.doing;
  return (
    <div
      data-raven-post={post}
      data-no-look="true"
      className="pointer-events-none absolute left-1/2 z-[70] flex w-[min(20rem,calc(100vw-2rem))] -translate-x-1/2 flex-col items-center gap-1.5 text-center text-sm text-[#f6ecd9]"
      style={{ bottom: `calc(env(safe-area-inset-bottom, 0px) + ${mobile ? '16.5rem' : '5.5rem'})` }}
    >
      <p role="status" className="rounded-lg bg-[#1a130d]/85 px-3 py-1.5"><strong className="text-[#ffc56a]">{postName(post)}</strong> · {state}</p>
      {post === 'navigator' && underWay && (
        <PlacePicks
          raven={raven} marks={marks} on={course?.name}
          onPick={(m) => { raven.crew.setCourse(course?.name === m.label ? null : m.n, m.label, getEarthPoseTime()); tick((n) => n + 1); }}
        />
      )}
    </div>
  );
}

/** Keys that walk you about: pressing one gets you up. */
const WALK = /^(Key[WASD]|Arrow(Up|Down|Left|Right)|Space)$/;
/** The longest stretch (s) one look can count: a page out of sight is looked at about once a minute. */
export const SLEEP_LOOK_MAX_S = 90;

/**
 * Asleep in a bunk: the shared clock passes, Health slowly mends, and you see
 * what the day has earned. Nothing wakes you: you sleep until you get up, and
 * whatever the ship or your stomach lacks goes on costing you more than sleep
 * gives back, whether the page is in view or not (`useSurvival`). The time slept is the time that really went by, so nothing hurries it.
 */
export function SleepPanel({ raven, day, purse, mobile }: { raven: RavenFlight; day: ShipDayLog; purse: Purse; mobile: boolean }) {
  useSyncExternalStore(purse.subscribe, purse.get);
  const [asleep, setAsleep] = useState(0);
  useEffect(() => {
    const getUp = () => raven.getUp(getBrainPhysics());
    let last = getEarthPoseTime();
    let lastReal = performance.now();
    const look = () => {
      const now = getEarthPoseTime();
      const real = performance.now();
      const slept = Math.max(0, Math.min(now - last, (real - lastReal) / 1000, SLEEP_LOOK_MAX_S));
      last = now;
      lastReal = real;
      if (raven.voyage() === null) return getUp();
      day.sleep(slept, now);
      setAsleep((s) => s + slept);
      if (Math.hypot(moveInput.fwd, moveInput.right) > 0.5) getUp();
    };
    const id = window.setInterval(look, LOOK_MS);
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if (!e.repeat && !typing && !e.metaKey && !e.ctrlKey && !e.altKey && WALK.test(e.code)) getUp();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('keydown', onKey);
    };
  }, [raven, day]);
  return (
    <div
      data-raven-sleep=""
      data-no-look="true"
      className="absolute left-1/2 z-[70] flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl border border-[#6b5230] bg-[#1a130d]/90 px-3 py-1.5 text-sm text-[#f6ecd9]"
      style={{ bottom: `calc(env(safe-area-inset-bottom, 0px) + ${mobile ? '16.5rem' : '5.5rem'})` }}
    >
      <div role="status" className="tabular-nums">
        <p data-raven-total=""><strong className="text-lg text-[#ffc56a]">{purse.today(getEarthPoseTime())}</strong> Credits today</p>
        <p className="text-xs text-[#d2bf9f]">Asleep · {sayAsleep(asleep)}</p>
      </div>
      <GameAction label="Get up" text="Get up" testId="raven-get-up" onPress={() => raven.getUp(getBrainPhysics())} />
    </div>
  );
}

/** For someone who dropped out while she was under way. */
export function ReturnCard({ raven, mobile }: { raven: RavenFlight; mobile: boolean }) {
  return (
    <div
      data-raven-return=""
      data-no-look="true"
      className="absolute left-1/2 z-[70] flex w-max max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-1 rounded-xl border border-[#6b5230] bg-[#1a130d]/95 p-1 pl-3 text-sm text-[#f6ecd9]"
      style={{ bottom: `calc(env(safe-area-inset-bottom, 0px) + ${mobile ? '16.5rem' : '5.5rem'})` }}
    >
      <span>The Raven is still under way</span>
      <button type="button" onClick={() => raven.comeBack()} className="ml-2 min-h-11 shrink-0 rounded-lg bg-[#c9983f] px-3 font-semibold text-[#1a130d]">Go back aboard</button>
      <button type="button" aria-label="Stay here" onClick={() => raven.forgetPlace()} className="flex h-11 w-11 shrink-0 items-center justify-center text-[#d2bf9f]"><X className="h-4 w-4" /></button>
    </div>
  );
}

/** The Raven went without you, and you have no place aboard: the one other way off a world. */
export function StrandedCard({ world, mobile, toVillage }: { world: string; mobile: boolean; toVillage: () => void }) {
  return (
    <div
      data-raven-stranded=""
      data-no-look="true"
      className="absolute left-1/2 z-[70] flex w-max max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-1 rounded-xl border border-[#6b5230] bg-[#1a130d]/95 p-1 pl-3 text-sm text-[#f6ecd9]"
      style={{ bottom: `calc(env(safe-area-inset-bottom, 0px) + ${mobile ? '16.5rem' : '5.5rem'})` }}
    >
      <span>The Raven has left {world}</span>
      <button type="button" onClick={toVillage} className="ml-2 min-h-11 shrink-0 rounded-lg bg-[#c9983f] px-3 font-semibold text-[#1a130d]">Back to the village</button>
    </div>
  );
}
