/**
 * crew — who is aboard The Raven and what each of them is looking after.
 * She has seven places. One of the seven flies her; the others may each take a
 * post, one person to a post, and leave it by walking away. A bunk is held
 * the same way, so nobody lies down in one that is taken.
 *
 * Everyone sends when they came aboard (`j`) and their post or bunk (`p`, taken at
 * `q`) beside where they stand (`rd`, see flight.ts). All of it settles the
 * same way on every device: the first seven to come aboard have the places,
 * and whoever took a post first has it. The navigator's course (`rc`) is
 * passed on by everyone aboard, and the newest one wins.
 *
 * What a post does is worked out by whoever it helps: the pilot's device
 * reads the engineer and the co-pilot, your own reads the cook and life support.
 */
import { EARTH_RADIUS, type Vec3 } from '@/lib/brain/earth';
import { earthToShip, originOf, type ShipPose } from './berth';
import { WORLDS, type World } from './worlds';
import { BUNK_SPOTS, POST_SPOTS, type BunkId, type PostId } from './shipLayout';

export type { PostId } from './shipLayout';

export const CREW_MAX = 7;
/** Posts, in the order the crew card lists them. `doing` is said of a post someone holds, under way. */
export const POSTS: ReadonlyArray<{ id: PostId; name: string; doing: string }> = [
  { id: 'copilot', name: 'Co-pilot', doing: 'Second hand on the wheel' },
  { id: 'navigator', name: 'Navigator', doing: 'Setting the course' },
  { id: 'engineer', name: 'Engineer', doing: 'Engines at full power' },
  { id: 'cook', name: 'Cook', doing: 'Second helpings for all' },
  { id: 'life', name: 'Life support', doing: 'Health is mending' },
  { id: 'lookout', name: 'Lookout', doing: 'Watching for landing ground' },
];
export const postName = (id: PostId): string => POSTS.find((p) => p.id === id)!.name;

/** An engineer makes her answer the controls this much faster. Her top speed is the same. */
export const ENGINEER_BOOST = 1.5;
/** A co-pilot swings her round this much faster. */
export const COPILOT_BOOST = 1.5;
/** Health (of 1000) that life support gives everyone aboard each second. */
export const LIFE_SUPPORT_PER_S = 0.25;

/** Further than this (m) from it, you have left your post. */
const POST_LEAVE_M = 2.8;
/** Off the ship this long (s), you have left her. */
const GONE_S = 2;
/** What a peer said is forgotten this long (s) after they last said anything. */
const FORGET_S = 30;
const AHEAD_S = 10;

/** What one person holds: a post or a bunk. */
export type ClaimId = PostId | BunkId;
/** Sent inside `rd`. */
export interface CrewWire { j: number; p?: ClaimId; q?: number; /** They are a ghost. */ g?: 1 }
/** Where the navigator is taking her. An empty name is no course. */
export interface Course { n: Vec3; name: string; t: number }

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isPost = (x: unknown): x is PostId => POSTS.some((p) => p.id === x);
const isBunk = (x: unknown): x is BunkId => BUNK_SPOTS.some((b) => b.id === x);

export function decodeCrew(raw: unknown, now: number): CrewWire | null {
  if (!raw || typeof raw !== 'object') return null;
  const { j, p, q, g } = raw as Record<string, unknown>;
  if (!isNum(j) || j < 0 || j > now + AHEAD_S) return null;
  return { j, ...((isPost(p) || isBunk(p)) && isNum(q) && q >= 0 && q <= now + AHEAD_S ? { p, q } : {}), ...(g === 1 ? { g: 1 as const } : {}) };
}

const COURSE_NAME_MAX = 24;
export function decodeCourse(raw: unknown, now: number): Course | null {
  if (!raw || typeof raw !== 'object') return null;
  const { n, name, t } = raw as Record<string, unknown>;
  if (typeof name !== 'string' || !isNum(t) || t < 0 || t > now + AHEAD_S) return null;
  if (!Array.isArray(n) || n.length !== 3 || !n.every(isNum) || Math.abs(Math.hypot(n[0], n[1], n[2]) - 1) > 1e-3) return null;
  return { n: [n[0], n[1], n[2]], name: name.slice(0, COURSE_NAME_MAX), t };
}

export interface CrewMember {
  /** Mesh peer id, as others know them. */
  id: string;
  self: boolean;
  post: PostId | null;
  /** The bunk they are asleep in. */
  bunk: BunkId | null;
  /** Dead, until they eat. */
  ghost: boolean;
  joined: number;
}

type Told = CrewWire & { at: number };
/** Did `a` come first? The same answer on every device. */
const first = (a: { t: number; id: string }, b: { t: number; id: string }) => a.t - b.t || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export class RavenCrew {
  private told = new Map<string, Told>();
  private joined: number | null = null;
  private gone = 0;
  private held: { id: ClaimId; since: number } | null = null;
  private list: CrewMember[] = [];
  private heading: Course | null = null;
  /** Is this player a ghost? */
  ghost = false;
  /** A place kept from before a reload or a dropped connection. */
  private kept: number | null = null;

  /** Everyone aboard, first come first. */
  aboard = (): readonly CrewMember[] => this.list;
  myPost = (): PostId | null => (isPost(this.held?.id) ? this.held!.id as PostId : null);
  myBunk = (): BunkId | null => (isBunk(this.held?.id) ? this.held!.id as BunkId : null);
  joinedAt = (): number | null => this.joined;
  holder = (id: ClaimId): CrewMember | null => this.list.find((m) => m.post === id || m.bunk === id) ?? null;
  manned = (post: ClaimId): boolean => this.holder(post) !== null;
  othersAboard = (): number => this.list.filter((m) => !m.self).length;
  /** Is there no place left for this player? */
  over = (): boolean => this.list.findIndex((m) => m.self) >= CREW_MAX;
  course = (): Course | null => (this.heading?.name ? this.heading : null);

  /** You are coming back: your place dates from when you first came aboard. */
  keepPlace(joined: number): void { this.kept = joined; }

  hear(from: string, rd: unknown, rc: unknown, now: number): void {
    const said = decodeCrew(rd, now);
    if (said) this.told.set(from, { ...said, at: now });
    else this.told.delete(from);
    const course = decodeCourse(rc, now);
    if (course && (!this.heading || course.t > this.heading.t)) this.heading = course;
  }

  wire(): CrewWire | null {
    if (this.joined === null) return null;
    return { j: this.joined, ...(this.held && { p: this.held.id, q: this.held.since }), ...(this.ghost && { g: 1 as const }) };
  }
  courseWire = (): Course | null => this.heading;

  /** Take a post, or lie down in a bunk. */
  take(id: ClaimId, now: number): boolean {
    if (this.joined === null || this.manned(id)) return false;
    this.held = { id, since: now };
    this.mark(id);
    return true;
  }
  /** Leave the post, or get up. */
  leavePost(): void {
    this.held = null;
    this.mark(null);
  }
  private mark(id: ClaimId | null): void {
    const me = this.list.find((m) => m.self);
    if (!me) return;
    me.post = isPost(id) ? id : null;
    me.bunk = isBunk(id) ? id : null;
  }

  setCourse(n: Vec3 | null, name: string, now: number, piloting = false): void {
    if (this.held?.id !== 'navigator' && !piloting) return;
    const later = Math.max(now, (this.heading?.t ?? 0) + 0.001);
    this.heading = { n: n ?? [0, 1, 0], name: n ? name.slice(0, COURSE_NAME_MAX) : '', t: Math.round(later * 1000) / 1000 };
  }
  /** The voyage is over. */
  clearCourse(): void { this.heading = null; }

  leaveShip(): void {
    this.joined = null;
    this.held = null;
  }

  /** Each physics tick: where you stand aboard (null: ashore) and the peer ids of everyone else aboard. */
  update(me: { x: number; z: number } | null, others: readonly string[], selfPeer: string, now: number, dt: number): void {
    if (me) {
      this.gone = 0;
      this.joined ??= this.kept ?? Math.round(now * 1000) / 1000;
      this.kept = null;
    } else if (this.joined !== null && (this.gone += dt) > GONE_S) this.leaveShip();
    if (this.held && me) {
      const at = [...POST_SPOTS, ...BUNK_SPOTS].find((s) => s.id === this.held!.id)!;
      if (Math.hypot(me.x - at.x, me.z - at.z) > POST_LEAVE_M) this.held = null;
    }
    for (const [id, t] of this.told) if (now - t.at > FORGET_S) this.told.delete(id);

    // Someone on an older version says nothing of when they came aboard: they keep their place.
    const all = others.map((id) => ({ id, self: false, said: this.told.get(id) ?? ({ j: 0 } as CrewWire) }));
    if (this.joined !== null) all.push({ id: selfPeer, self: true, said: this.wire()! });
    const holders = new Map<ClaimId, { t: number; id: string }>();
    for (const m of all) {
      if (!m.said.p) continue;
      const claim = { t: m.said.q!, id: m.id };
      const held = holders.get(m.said.p);
      if (!held || first(claim, held) < 0) holders.set(m.said.p, claim);
    }
    if (this.held && holders.get(this.held.id)?.id !== selfPeer) this.held = null;
    this.list = all
      .sort((a, b) => first({ t: a.said.j, id: a.id }, { t: b.said.j, id: b.id }))
      .map((m) => {
        const has = m.said.p && holders.get(m.said.p)!.id === m.id ? m.said.p : null;
        return { id: m.id, self: m.self, joined: m.said.j, ghost: m.said.g === 1, post: isPost(has) ? has : null, bunk: isBunk(has) ? has : null };
      });
  }
}

const d3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** How far (m) a place on the Earth is, and how far round from her bow (rad, to starboard). */
export function bearingTo(pose: ShipPose, n: Vec3): { metres: number; turn: number } {
  const at = originOf(pose);
  return {
    metres: Math.acos(Math.max(-1, Math.min(1, d3(at, n) / (Math.hypot(...at) || 1)))) * EARTH_RADIUS,
    turn: Math.atan2(d3(n, pose.starboard), d3(n, pose.heading)),
  };
}

/** How far over a world that stands in the way (m, above where space begins) the way round it goes. */
const ROUND_M = 300;

/** Where to point her for another world: how far to its surface (m), how far round to starboard and how far up from her bow (rad). */
export interface Sight { metres: number; turn: number; rise: number; /** The world in the way ("the Earth"): the direction is the way round it. */ behind?: string }

export function sightOf(pose: ShipPose, world: World): Sight {
  const from = originOf(pose);
  const to = world.frame().origin;
  // Of the worlds in the way, the nearest is the one to go round first.
  let past: World | null = null;
  let round: Vec3 | null = null;
  let near = Infinity;
  for (const w of Object.values(WORLDS)) {
    if (w === world) continue;
    const middle = w.frame().origin;
    const far = Math.hypot(...minus(middle, from));
    const way = far < near ? wayRound(from, to, middle, w.radius + w.level + ROUND_M) : null;
    if (way) [past, round, near] = [w, way, far];
  }
  const p = earthToShip(pose, round ?? to);
  return {
    metres: Math.max(0, Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2]) - world.radius),
    turn: Math.atan2(p.x, -p.z),
    rise: Math.atan2(p.y, Math.hypot(p.x, p.z)),
    ...(past && { behind: past.called }),
  };
}

/** A point to steer for when the ball at `middle` stands between `from` and `to`: just over its edge, on the shorter way. Null when nothing does. */
function wayRound(from: Vec3, to: Vec3, middle: Vec3, radius: number): Vec3 | null {
  const out = minus(from, middle);
  const r = Math.hypot(...out);
  const up = out.map((v) => v / r) as Vec3;
  const way = minus(to, from);
  const far = Math.hypot(...way);
  const sink = -dotOf(way, up) / far;
  const edge = Math.sqrt(Math.max(0, 1 - (radius / r) ** 2));
  // Nothing is in the way of a line that clears its edge. Inside `radius`, level is the edge.
  if (sink <= (r > radius ? edge : 0) || far * sink < r - radius) return null;
  let along = way.map((v, i) => v + up[i] * sink * far) as Vec3;
  // Straight below: any way round will do.
  if (Math.hypot(...along) < far * 1e-3) along = Math.abs(up[1]) < 0.9 ? [-up[1] * up[0], 1 - up[1] * up[1], -up[1] * up[2]] : [1 - up[0] * up[0], -up[0] * up[1], -up[0] * up[2]];
  const l = Math.hypot(...along);
  const down = r > radius ? edge : -0.25;
  const level = Math.sqrt(1 - down * down);
  return from.map((v, i) => v + 1000 * ((along[i] / l) * level - up[i] * down)) as Vec3;
}

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dotOf = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** "The Moon: 5.2 km, 40° to port, 15° up". */
export function saySight(name: string, { metres, turn, rise, behind }: Sight): string {
  const up = Math.round((rise * 180) / Math.PI / 5) * 5;
  const deg = Math.round(Math.abs((turn * 180) / Math.PI) / 5) * 5;
  const steep = Math.abs(up) > 80;
  const way = [
    steep || deg < 5 ? '' : deg > 175 ? 'astern' : `${deg}° to ${turn > 0 ? 'starboard' : 'port'}`,
    Math.abs(up) < 5 ? '' : `${Math.abs(up)}° ${up > 0 ? 'up' : 'down'}`,
  ].filter(Boolean).join(', ');
  return `${name}: ${sayFar(metres)}, ${behind ? `round ${behind}, ` : ''}${way || 'dead ahead'}`;
}

export const sayFar = (metres: number) => (metres < 1000 ? `${Math.round(metres / 10) * 10} m` : metres < 1e6 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres / 1000).toLocaleString('en')} km`);

export function sayBearing({ metres, turn }: { metres: number; turn: number }): string {
  if (metres < 40) return 'right below';
  const deg = Math.round(Math.abs((turn * 180) / Math.PI) / 5) * 5;
  const way = deg < 5 ? 'dead ahead' : deg > 175 ? 'astern' : `${deg}° to ${turn > 0 ? 'starboard' : 'port'}`;
  return `${sayFar(metres)}, ${way}`;
}
