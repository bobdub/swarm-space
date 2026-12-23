/**
 * CrewHud — who is aboard and at which post, the panel of the post you hold,
 * the bunk you sleep in, and the way back for someone who dropped out. Says so when somebody comes
 * or goes, and when the controls change hands.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { toast } from 'sonner';
import { getEarthPoseTime } from '@/lib/brain/earth';
import { getMapLandmarks, type MapLandmark } from '@/lib/brain/mapLandmarks';
import { LIFE_MAX } from '@/lib/brain/life/lifeMetrics';
import { getLife, mendLife } from '@/lib/brain/life/lifeStore';
import { moveInput } from '@/lib/brain/moveInput';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import {
  CREW_MAX, LIFE_SUPPORT_PER_S, POSTS, bearingTo, postName, sayBearing, saySight, sightOf, type CrewMember, type PostId,
} from '@/lib/raven/ship/crew';
import { WORLDS } from '@/lib/raven/ship/worlds';
import { SLEEP_MEND_PER_S, SLEEP_S, shipClock, type ShipDayLog } from '@/lib/raven/ship/shipDay';
import { saySlept } from './ShipDayCard';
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
    : 'Something in the way below';
}

/** Where the navigator is taking her, as seen from her bow. */
export function courseLine(raven: RavenFlight): string | null {
  const c = raven.crew.course();
  if (!c) return null;
  // Out in space, and to the Moon, the way there is a line through the sky: the pilot sees it anyway in space.
  if (c.name === TO_MOON) return raven.inSpace() || raven.world().id === 'moon' ? null : saySight(TO_MOON, sightOf(raven.now().pose, WORLDS.moon));
  return raven.inSpace() || raven.world().id === 'moon' ? null : `${c.name}: ${sayBearing(bearingTo(raven.now().pose, c.n))}`;
}
/** The course that leads off the map. */
const TO_MOON = 'The Moon';

/** In space, and around the Moon: where to find the other world. */
export function skyLine(raven: RavenFlight): string | null {
  const here = raven.world();
  if (!raven.inSpace() && here.id === 'earth') return null;
  const other = here.id === 'moon' ? WORLDS.earth : WORLDS.moon;
  return saySight(`The ${other.name}`, sightOf(raven.now().pose, other));
}

interface Seen {
  aboard: boolean;
  underWay: boolean;
  canReturn: boolean;
  /** On the Moon, with no ship there and no place aboard her. */
  stranded: boolean;
  pilot: string | null;
  crew: readonly CrewMember[];
}

/** Watches the ship twice a second, mends Health while life support is worked, and tells the news. */
export function useCrewWatch(raven: RavenFlight): Seen {
  const [seen, setSeen] = useState<Seen>({ aboard: false, underWay: false, canReturn: false, stranded: false, pilot: null, crew: [] });
  const old = useRef<Seen | null>(null);
  useEffect(() => {
    old.current = null;
    let turned = raven.turnedAway();
    let last = performance.now();
    const look = () => {
      const now = performance.now();
      const dt = Math.min(2, (now - last) / 1000);
      last = now;
      const next: Seen = {
        aboard: raven.aboard() !== null, underWay: raven.voyage() !== null, canReturn: raven.canReturn(), stranded: raven.onMoon() && !raven.canReturn() && !(raven.landed() && raven.world().id === 'moon'), pilot: raven.pilot(),
        crew: raven.crew.aboard().map((m) => ({ ...m })),
      };
      if (next.aboard && next.underWay && raven.crew.manned('life') && !raven.runOut().length) mendLife(LIFE_SUPPORT_PER_S * dt);
      if (raven.turnedAway() !== turned) {
        turned = raven.turnedAway();
        toast.message('The Raven is full', { id: 'raven-full', description: 'All seven places are taken. Someone has to step off first.' });
      }
      const was = old.current;
      if (was?.aboard && next.aboard) {
        for (const m of next.crew) if (!m.self && !was.crew.some((o) => o.id === m.id)) toast.message(`${crewName(m.id)} came aboard`, { id: `raven-crew-${m.id}` });
        for (const m of was.crew) if (!m.self && !next.crew.some((o) => o.id === m.id)) toast.message(`${crewName(m.id)} left the ship`, { id: `raven-crew-${m.id}` });
        const mine = next.crew.find((m) => m.self)?.id;
        if (was.pilot !== next.pilot && was.pilot !== mine && next.pilot !== mine) {
          if (next.pilot) toast.message(`${crewName(next.pilot)} has the controls`, { id: 'raven-pilot', description: undefined });
          else if (next.underWay && was.pilot) {
            toast.message(`${crewName(was.pilot)} let go of the controls`, {
              id: 'raven-pilot', description: raven.landed() ? 'The front console is free.' : 'She is holding steady. The front console is free.',
            });
          }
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
  }, [raven]);
  return seen;
}

export function CrewCard({ seen, open, onToggle }: { seen: Seen; open: boolean; onToggle: () => void }) {
  const { crew, pilot, underWay } = seen;
  const Icon = open ? ChevronUp : ChevronDown;
  const say = (m: CrewMember) => (m.self ? 'You' : crewName(m.id));
  const flying = crew.find((m) => m.id === pilot);
  const idle = crew.filter((m) => m !== flying && !m.post && !m.bunk);
  const sleeping = crew.filter((m) => m.bunk);
  const ghosts = crew.filter((m) => m.ghost);
  const row = (key: string, name: string, who: CrewMember | undefined, doing: string) => (
    <li key={key}>
      <div className="flex justify-between gap-2">
        <span>{name}</span>
        <span className={who ? 'max-w-[7.5rem] truncate font-semibold text-[#ffc56a]' : 'text-[#a99a80]'}>{who ? say(who) : 'free'}</span>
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
            {row('pilot', 'Pilot', flying, 'At the controls')}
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

/** Places a navigator can set a course for: the Moon, and the nearest of each kind. None out in space, where both worlds are in sight. */
function places(raven: RavenFlight): Pick<MapLandmark, 'key' | 'label' | 'n'>[] {
  if (raven.inSpace() || raven.world().id === 'moon') return [];
  const { pose } = raven.now();
  const near = getMapLandmarks().map((m) => ({ m, d: bearingTo(pose, m.n).metres })).sort((a, b) => a.d - b.d);
  const seen = new Set<string>();
  const moon = { key: 'moon', label: TO_MOON, n: [0, 1, 0] as [number, number, number] };
  return [moon, ...near.filter(({ m }) => !seen.has(m.label) && seen.add(m.label)).slice(0, 8).map(({ m }) => m)];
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

  const { pose, rampLength } = raven.now();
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
        <div className="pointer-events-auto flex max-h-36 flex-wrap justify-center gap-1.5 overflow-y-auto overscroll-contain">
          {marks.map((m) => {
            const on = course?.name === m.label;
            return (
              <button
                key={m.key}
                type="button"
                aria-pressed={on}
                title={m.label === TO_MOON ? saySight(TO_MOON, sightOf(pose, WORLDS.moon)) : sayBearing(bearingTo(pose, m.n))}
                onClick={() => { raven.crew.setCourse(on ? null : m.n, m.label, getEarthPoseTime()); tick((n) => n + 1); }}
                className={`min-h-11 rounded-lg border px-3 text-xs font-semibold sm:min-h-9 ${on ? 'border-[#ffc56a] bg-[#4a3a26] text-[#ffc56a]' : 'border-[#6b5230] bg-[#2d241a]/95 text-[#ffd9a0]'}`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Keys that walk you about: pressing one gets you up. */
const WALK = /^(Key[WASD]|Arrow(Up|Down|Left|Right)|Space)$/;
/** The longest stretch (s) one look can count: a page out of sight is looked at about once a minute. */
const SLEEP_LOOK_MAX_S = 90;

/**
 * Asleep in a bunk: the shared clock passes, Health slowly mends, and you see
 * what the day has earned until you wake, after an hour or at dawn. The time slept is the time that really went by, so nothing hurries it.
 */
export function SleepPanel({ raven, day, purse, mobile }: { raven: RavenFlight; day: ShipDayLog; purse: Purse; mobile: boolean }) {
  useSyncExternalStore(purse.subscribe, purse.get);
  /** Seconds of this sleep: it goes on from a broken one, and starts again after a whole one. */
  const [asleep, setAsleep] = useState(() => { const s = day.get()?.slept ?? 0; return s < SLEEP_S ? s : 0; });
  const stay = useRef(asleep);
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
      if (raven.voyage() === null || shipClock(now).part !== 'night') return getUp();
      if (!raven.runOut().length) mendLife(SLEEP_MEND_PER_S * slept);
      day.sleep(slept, now);
      stay.current += slept;
      setAsleep(stay.current);
      if (stay.current >= SLEEP_S) {
        toast.message('You slept a whole hour', { id: 'raven-sleep', description: getLife().health < LIFE_MAX ? 'Lie down again to mend more Health.' : undefined });
        return getUp();
      }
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
      className="absolute left-1/2 z-[70] flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl border border-[#6b5230] bg-[#1a130d]/90 p-1 pl-3 text-sm text-[#f6ecd9]"
      style={{ bottom: `calc(env(safe-area-inset-bottom, 0px) + ${mobile ? '16.5rem' : '5.5rem'})` }}
    >
      <div role="status" className="tabular-nums">
        <p data-raven-total=""><strong className="text-lg text-[#ffc56a]">{purse.today(getEarthPoseTime())}</strong> practice Credits today</p>
        <p className="text-xs text-[#d2bf9f]">Asleep · {saySlept(asleep)}</p>
      </div>
      <button type="button" onClick={() => raven.getUp(getBrainPhysics())} className="min-h-11 rounded-lg bg-[#c9983f] px-3 font-semibold text-[#1a130d]">Get up</button>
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

/** The Raven went without you, and you have no place aboard: the one other way off the Moon. */
export function StrandedCard({ mobile, toVillage }: { mobile: boolean; toVillage: () => void }) {
  return (
    <div
      data-raven-stranded=""
      data-no-look="true"
      className="absolute left-1/2 z-[70] flex w-max max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-1 rounded-xl border border-[#6b5230] bg-[#1a130d]/95 p-1 pl-3 text-sm text-[#f6ecd9]"
      style={{ bottom: `calc(env(safe-area-inset-bottom, 0px) + ${mobile ? '16.5rem' : '5.5rem'})` }}
    >
      <span>The Raven has left the Moon</span>
      <button type="button" onClick={toVillage} className="ml-2 min-h-11 shrink-0 rounded-lg bg-[#c9983f] px-3 font-semibold text-[#1a130d]">Back to the village</button>
    </div>
  );
}
