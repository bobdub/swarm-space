/**
 * Star hunt: the game behind the constellations.
 *
 * Four star charts hang in the bar (The Green Cat & Red Dragon), one per
 * constellation, each with tonight's hint for its figure. A player reads the
 * charts indoors, walks outside after dark and finds the figures among the
 * ordinary stars. The sky
 * draws no figure lines and the figure's stars are only a little brighter
 * than the rest, so the chart's shape and a loose hint are what make it
 * findable. Clicking or tapping the figure in the sky, holding your gaze on
 * it, or naming it in your star log while it sits in view logs the find.
 *
 * Everything here is a pure function of the shared Earth clock and the
 * village's site, so every peer gets the same hints on the same night.
 */
import {
  EARTH_RADIUS,
  GAME_DAY_SECONDS,
  SHARED_VILLAGE_ISLAND_ANCHOR,
  getEarthLocalSiteFrame,
  getEarthPoseAt,
  quatRotate,
  type EarthPose,
} from './earth';
import { skyCadenceAt } from './skyCadence';
import { CONSTELLATIONS, chartPointDirection, constellationCentre, type ConstellationChart, type Vec3 } from './constellations';

const DEG = Math.PI / 180;

// ── Tuning: the challenge sweet spot ─────────────────────────────────
/** How far (degrees) your gaze may sit from the figure's centre and still count. */
export const FIND_CONE_DEG = 7;
/** Seconds you hold your gaze on the figure before the find is logged. */
export const FIND_HOLD_S = 2.2;
/**
 * Seconds of holding before any on-screen feedback shows. Without this a
 * player could sweep the sky and follow the ring like a metal detector.
 */
export const FIND_QUIET_S = 0.8;
/** The figure must stand at least this high (degrees) to be found. */
export const MIN_FIND_ALTITUDE_DEG = 10;
/** Stars must be at least this visible (skyCadence starOpacity). */
export const MIN_FIND_STAR_OPACITY = 0.45;
/**
 * A figure counts as "up tonight" when it stands at least
 * MIN_FIND_ALTITUDE_DEG high in the dark for this many of the night's
 * samples (48 per day, so 2 samples ≈ one game hour). Anything less is too
 * brief a window to send a player outside for.
 */
const TONIGHT_MIN_SAMPLES = 2;
const SAMPLES_PER_NIGHT = 48;
/** How far ahead the chart looks for a figure's next night up. */
const LOOKAHEAD_NIGHTS = 365;

export interface SkyPlace {
  /** Earth-local unit normal of the observer's site. */
  normal: Vec3;
}

export interface LocalSky {
  up: Vec3;
  north: Vec3;
  east: Vec3;
  /** World position of the observer (on the surface), for sky cadence. */
  pos: Vec3;
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function norm(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** The village, where the bar and its star chart stand. */
export function villagePlace(): SkyPlace {
  return { normal: getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR).normal };
}

/** Local up / north / east for an observer at `place` under `pose`. */
export function localSky(place: SkyPlace, pose: EarthPose): LocalSky {
  const up = norm(quatRotate(pose.spinQuat, place.normal));
  // North: the celestial pole (+Y) projected onto the horizon.
  const pole: Vec3 = [0, 1, 0];
  const k = dot(pole, up);
  const north = norm([pole[0] - k * up[0], pole[1] - k * up[1], pole[2] - k * up[2]]);
  const east = cross(north, up);
  const pos: Vec3 = [
    pose.center[0] + up[0] * EARTH_RADIUS,
    pose.center[1] + up[1] * EARTH_RADIUS,
    pose.center[2] + up[2] * EARTH_RADIUS,
  ];
  return { up, north, east, pos };
}

/** Altitude and azimuth (degrees; azimuth 0 = north, 90 = east) of a sky direction. */
export function altAz(dir: Vec3, sky: LocalSky): { alt: number; az: number } {
  const alt = Math.asin(Math.max(-1, Math.min(1, dot(dir, sky.up)))) / DEG;
  let az = Math.atan2(dot(dir, sky.east), dot(dir, sky.north)) / DEG;
  if (az < 0) az += 360;
  return { alt, az };
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

/** Eight-point compass word for an azimuth in degrees. */
export function compassWord(azDeg: number): string {
  return COMPASS[Math.round((((azDeg % 360) + 360) % 360) / 45) % 8];
}

// ── Nights ───────────────────────────────────────────────────────────

let noonOffsetCache: number | null = null;

/**
 * Seconds after the epoch of the village's first local noon. Nights are
 * counted noon to noon so a whole night (dusk → dawn) always belongs to one
 * night index and tonight's chart never changes in the dark.
 */
export function villageNoonOffset(): number {
  if (noonOffsetCache !== null) return noonOffsetCache;
  const place = villagePlace();
  let best = -2;
  let bestT = 0;
  const N = 240;
  for (let i = 0; i < N; i++) {
    const t = (i / N) * GAME_DAY_SECONDS;
    const pose = getEarthPoseAt(t);
    const sky = localSky(place, pose);
    const e = skyCadenceAt(sky.pos, pose).solarElevation;
    if (e > best) { best = e; bestT = t; }
  }
  noonOffsetCache = bestT;
  return bestT;
}

/** Index of the night (noon to noon at the village) that contains time `t`. */
export function nightIndexAt(t: number): number {
  return Math.floor((t - villageNoonOffset()) / GAME_DAY_SECONDS);
}

/** Where a figure stands at one moment of the night. */
/** Seconds of shared clock from `t` until the next night starts (the village's next noon). */
export function secondsUntilNextNight(t: number): number {
  const start = villageNoonOffset() + (nightIndexAt(t) + 1) * GAME_DAY_SECONDS;
  return Math.max(0, start - t);
}

export interface SkyMoment {
  /** 0 = dusk (stars come out) … 1 = dawn (stars fade). */
  phase: number;
  alt: number;
  az: number;
}

export interface NightSighting {
  chart: ConstellationChart;
  /** Night index this sighting describes. */
  night: number;
  /** Dark samples tonight (of 48) where the figure is high enough to find. */
  upSamples: number;
  /** Highest altitude reached in the dark, degrees. */
  bestAlt: number;
  /** Azimuth at that moment, degrees. */
  bestAz: number;
  /** When in the night it stands highest: 0 = dusk … 1 = dawn. */
  bestPhase: number;
  /** Where it stands as the stars come out. */
  atDusk: SkyMoment | null;
  /** Where it stands as the stars fade. */
  atDawn: SkyMoment | null;
  /** First moment it is high enough to find, if it climbs into view during the night. */
  rises: SkyMoment | null;
  /** Last moment it is high enough to find, if it sinks out of view during the night. */
  sets: SkyMoment | null;
}

/** How each constellation shows from the village on night `n`. */
export function nightSightings(n: number): NightSighting[] {
  const place = villagePlace();
  const start = villageNoonOffset() + n * GAME_DAY_SECONDS;
  const centres = CONSTELLATIONS.map(constellationCentre);
  const tracks: Array<Array<{ i: number; alt: number; az: number }>> = CONSTELLATIONS.map(() => []);
  const dark: number[] = [];
  for (let i = 0; i < SAMPLES_PER_NIGHT; i++) {
    const t = start + (i / SAMPLES_PER_NIGHT) * GAME_DAY_SECONDS;
    const pose = getEarthPoseAt(t);
    const sky = localSky(place, pose);
    if (skyCadenceAt(sky.pos, pose).starOpacity < MIN_FIND_STAR_OPACITY) continue;
    dark.push(i);
    centres.forEach((c, k) => tracks[k].push({ i, ...altAz(c, sky) }));
  }
  const first = dark[0] ?? 0;
  const span = Math.max(1, (dark[dark.length - 1] ?? 0) - first);
  const moment = (p: { i: number; alt: number; az: number }): SkyMoment => ({
    phase: (p.i - first) / span, alt: p.alt, az: p.az,
  });
  return CONSTELLATIONS.map((chart, k) => {
    const track = tracks[k];
    const s: NightSighting = {
      chart, night: n, upSamples: 0, bestAlt: -90, bestAz: 0, bestPhase: 0.5,
      atDusk: null, atDawn: null, rises: null, sets: null,
    };
    if (!track.length) return s;
    const findable = (p: { alt: number }) => p.alt >= MIN_FIND_ALTITUDE_DEG;
    for (const p of track) {
      if (findable(p)) s.upSamples++;
      if (p.alt > s.bestAlt) { s.bestAlt = p.alt; s.bestAz = p.az; s.bestPhase = moment(p).phase; }
    }
    s.atDusk = moment(track[0]);
    s.atDawn = moment(track[track.length - 1]);
    const firstUp = track.findIndex(findable);
    let lastUp = -1;
    for (let j = track.length - 1; j >= 0; j--) if (findable(track[j])) { lastUp = j; break; }
    if (firstUp > 0) s.rises = moment(track[firstUp]);
    if (lastUp >= 0 && lastUp < track.length - 1) s.sets = moment(track[lastUp]);
    return s;
  });
}

const sightingsCache = new Map<number, NightSighting[]>();

/** `nightSightings`, memoised: each night is sampled once. */
export function sightingsForNight(n: number): NightSighting[] {
  const cached = sightingsCache.get(n);
  if (cached) return cached;
  const s = nightSightings(n);
  if (sightingsCache.size > 16) sightingsCache.clear();
  sightingsCache.set(n, s);
  return s;
}

/** Whether a figure can be found tonight: high enough in the dark for a while. */
export function isUpTonight(s: NightSighting): boolean {
  return s.upSamples >= TONIGHT_MIN_SAMPLES;
}

const nextUpCache = new Map<number, Record<string, number | null>>();

/**
 * For each figure, how many nights after night `n` it is next up after
 * dark (0 if it is up tonight), or null if not within a year. The sky turns
 * slowly with the seasons, so a figure that is up by day stays that way for
 * weeks of game nights.
 */
export function nightsUntilUp(n: number): Record<string, number | null> {
  const cached = nextUpCache.get(n);
  if (cached) return cached;
  const out: Record<string, number | null> = {};
  const pending = new Set<string>(CONSTELLATIONS.map((c) => c.id));
  for (let k = 0; k <= LOOKAHEAD_NIGHTS && pending.size; k++) {
    // Tonight's sightings are shared with the boards; the scan ahead is not
    // worth keeping.
    const night = k === 0 ? sightingsForNight(n) : nightSightings(n + k);
    for (const s of night) {
      if (pending.has(s.chart.id) && isUpTonight(s)) { out[s.chart.id] = k; pending.delete(s.chart.id); }
    }
  }
  for (const id of pending) out[id] = null;
  if (nextUpCache.size > 8) nextUpCache.clear();
  nextUpCache.set(n, out);
  return out;
}

function heightWord(alt: number): string {
  if (alt >= 70) return 'high overhead';
  if (alt >= 45) return 'high';
  if (alt >= 25) return 'halfway up';
  return 'low';
}

/** When in the dark a phase (0 = dusk … 1 = dawn) falls, as a player would say it. */
export function nightTimeWord(phase: number): string {
  if (phase < 0.12) return 'at dusk';
  if (phase < 0.38) return 'in the evening';
  if (phase < 0.62) return 'around midnight';
  if (phase < 0.88) return 'after midnight';
  return 'before dawn';
}

/**
 * The chart's main hint: where to stand facing and when, from the figure's
 * real path across tonight's sky as seen from the village. Rough on purpose
 * (a compass point and a height, never degrees): enough to know which part
 * of the sky to search, not enough to skip learning the shape.
 */
export function sightingHint(s: NightSighting): string {
  if (!isUpTonight(s)) return 'Up only by day this season';
  const when = nightTimeWord(s.bestPhase);
  const height = heightWord(s.bestAlt);
  if (height === 'high overhead') return `Nearly overhead ${when}`;
  return `${height[0].toUpperCase()}${height.slice(1)} in the ${compassWord(s.bestAz)} ${when}`;
}

/**
 * The chart's second line: how the figure moves through the night (where it
 * comes up and goes down), or, on nights it is not up after dark, when it
 * comes back.
 */
export function sightingPath(s: NightSighting): string {
  if (!isUpTonight(s)) {
    const k = nightsUntilUp(s.night)[s.chart.id];
    if (k === null || k === undefined) return 'Not in the night sky this year';
    if (k <= 1) return 'Back after dark tomorrow night';
    return `Back after dark in about ${k} nights`;
  }
  const from = s.rises
    ? `Rises in the ${compassWord(s.rises.az)} ${nightTimeWord(s.rises.phase)}`
    : `Up in the ${compassWord(s.atDusk!.az)} at dusk`;
  const to = s.sets
    ? `sets in the ${compassWord(s.sets.az)} ${nightTimeWord(s.sets.phase)}`
    : `still up in the ${compassWord(s.atDawn!.az)} at dawn`;
  return `${from}, ${to}`;
}

// ── Gaze ─────────────────────────────────────────────────────────────

/** Angle (degrees) between the camera's forward and the figure's centre. */
export function gazeOffsetDeg(forward: Vec3, centre: Vec3): number {
  const f = norm(forward);
  return Math.acos(Math.max(-1, Math.min(1, dot(f, centre)))) / DEG;
}

export interface GazeState {
  /** Seconds the gaze has stayed on target. */
  held: number;
  found: boolean;
}

/**
 * Advance the hold timer by `dt`. Looking away resets it; the find is logged
 * once the hold reaches FIND_HOLD_S.
 */
export function stepGaze(state: GazeState, onTarget: boolean, dt: number): GazeState {
  if (state.found) return state;
  if (!onTarget) return { held: 0, found: false };
  const held = state.held + dt;
  return { held, found: held >= FIND_HOLD_S };
}

/** On-screen progress 0..1, hidden (0) for the first FIND_QUIET_S seconds. */
export function gazeProgress(held: number): number {
  if (held < FIND_QUIET_S) return 0;
  return Math.min(1, (held - FIND_QUIET_S) / (FIND_HOLD_S - FIND_QUIET_S));
}

// ── Pointing ─────────────────────────────────────────────────────────

/**
 * Slack (degrees) around a figure's outermost star for a click or tap to
 * land on it. The figures sit 90°+ apart, so a click never reaches two.
 */
export const POINT_MARGIN_DEG = 3;

export interface FigureReach {
  id: string;
  centre: Vec3;
  /** Degrees from the centre within which a click counts as on the figure. */
  reachDeg: number;
}

/** Each figure's centre and how far from it a click still lands on it. */
export function figureReaches(): FigureReach[] {
  return CONSTELLATIONS.map((chart) => {
    const centre = constellationCentre(chart);
    let far = 0;
    for (const star of chart.stars) {
      far = Math.max(far, gazeOffsetDeg(chartPointDirection(chart, star.x, star.y), centre));
    }
    return { id: chart.id, centre, reachDeg: far + POINT_MARGIN_DEG };
  });
}

/**
 * The figure a click or tap points at: `dir` is the world direction of the
 * ray through the pointer. Null when it lands on no figure.
 */
export function figureAtDirection(dir: Vec3, reaches: readonly FigureReach[]): string | null {
  let best: string | null = null;
  let bestOff = Infinity;
  for (const r of reaches) {
    const off = gazeOffsetDeg(dir, r.centre);
    if (off <= r.reachDeg && off < bestOff) { best = r.id; bestOff = off; }
  }
  return best;
}
