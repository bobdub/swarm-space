/**
 * What there is to tell about the ship right now: where she is, how the day's
 * tasks stand, what she is short of and who is aboard. Read from the flight,
 * the day and the clock at the moment someone asks; it changes nothing.
 */
import { getEarthPoseTime } from '@/lib/brain/earth';
import { getMapLandmarks } from '@/lib/brain/mapLandmarks';
import { totalCookedServings } from '@/lib/world/cooking';
import { bearingTo, sayBearing, saySight, sightOf } from './crew';
import type { RavenFlight } from './flight';
import { CHECK_IN, TASKS, shipClock, shipMealsLeft, listState, taskState, type DayPart, type ShipDay, type TaskId } from './shipDay';
import { SUPPLIES, SUPPLY_LOW } from './supplies';
import { WORLDS } from './worlds';

export interface TaskNews { id: TaskId; label: string; when: string; where: string; state: ReturnType<typeof taskState> }

export interface ShipNews {
  underWay: boolean;
  /** Where she is, in a sentence. */
  place: string;
  /** The way to what is near, or to the worlds when she is off the Earth. */
  ways: string[];
  /** Where the navigator is taking her. */
  course: string | null;
  /** The village's hour, 14:20. */
  time: string;
  part: DayPart;
  /** Ship's day, from 1; 0 while she is at home. */
  day: number;
  /** The crew's list: done when any of them did it. */
  tasks: TaskNews[];
  /** The morning check-in, beside the seven. */
  checkIn: TaskNews | null;
  /** Percent left. */
  supplies: { name: string; left: number; low: boolean }[];
  food: number;
  /** The other people aboard, and who is flying her. */
  others: string[];
  pilot: string | null;
}

const far = (m: number) => (m < 1000 ? `${Math.max(0, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`);

/** How many places besides the village are told. */
const WAYS_ON_EARTH = 2;
/** How many of the worlds nearest her are told, beside the Earth and the Moon. */
const NEAREST_WORLDS = 2;

function placeOf(raven: RavenFlight): { place: string; ways: string[] } {
  const here = raven.world();
  const { height, landed, space, speed } = raven.readout();
  const pose = raven.now().pose;
  if (space || here.id !== 'earth') {
    const others = Object.values(WORLDS).filter((w) => space || w.id !== here.id);
    const all = others.map((w) => ({ w, s: sightOf(pose, w) })).sort((a, b) => a.s.metres - b.s.metres);
    // The two nearest, and always the way back to the Earth and the Moon.
    const ways = all.filter(({ w }, i) => i < NEAREST_WORLDS || w.id === 'earth' || w.id === 'moon');
    return {
      place: space ? `We are out in space, ${far(ways[0].s.metres)} from ${ways[0].w.called}`
        : landed ? `We are standing on ${here.called}` : `We are flying over ${here.called}, ${far(height)} up`,
      ways: ways.map(({ w, s }) => saySight(w.called[0].toUpperCase() + w.called.slice(1), s)),
    };
  }
  const ways = getMapLandmarks()
    .filter((l) => l.kind !== 'land')
    .map((l) => ({ l, b: bearingTo(pose, l.n) }))
    .sort((a, b) => a.b.metres - b.b.metres);
  const home = ways.find((w) => w.l.kind === 'home');
  const near = ways.filter((w) => w !== home).slice(0, WAYS_ON_EARTH);
  return {
    place: raven.voyage() === null ? 'We are at home, beside the village jetty'
      : landed ? 'We are down on the Earth'
      : `We are flying over the Earth, ${far(height)} up${speed < 0.5 ? ', holding still' : ` at ${Math.round(speed * 3.6)} km/h`}`,
    ways: [...(home ? [home] : []), ...near].map(({ l, b }) => `${l.kind === 'home' ? 'The village' : l.label}: ${sayBearing(b)}`),
  };
}

export function readNews(raven: RavenFlight, today: ShipDay | null, nameOf: (id: string) => string, now = getEarthPoseTime()): ShipNews {
  const clock = shipClock(now);
  const since = raven.voyage();
  const day = since !== null && today?.since === since ? today : null;
  const minutes = Math.floor(clock.hour * 60);
  const news = (t: { id: TaskId; label: string; when: string; where: string }): TaskNews => ({ id: t.id, label: t.label, when: t.when, where: t.where, state: listState(day!, t.id, clock.part) });
  const pilot = raven.pilot(now);
  const crew = raven.crew.aboard();
  return {
    ...placeOf(raven),
    underWay: since !== null,
    course: raven.crew.course()?.name ?? null,
    time: `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`,
    part: clock.part,
    day: day?.day ?? 0,
    tasks: day ? TASKS.map(news) : [],
    checkIn: day ? news(CHECK_IN) : null,
    supplies: SUPPLIES.map((s) => {
      const level = raven.level(s.id, now);
      return { name: s.name, left: Math.ceil(level * 100), low: level <= SUPPLY_LOW };
    }),
    food: (day ? shipMealsLeft(day) : 0) + raven.pot.bowls() + totalCookedServings(),
    others: crew.filter((m) => !m.self).map((m) => nameOf(m.id)),
    pilot: pilot === null ? null : crew.find((m) => m.id === pilot)?.self ? 'you' : nameOf(pilot),
  };
}
