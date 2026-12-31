/**
 * gravitySky — the Sun, Earth, Moon and planets, moved by the field's gravity.
 *
 * Nothing here is placed by the clock. A formula gives the first instant only;
 * from there every body falls in the pull of all the others, the Sun included:
 *
 *   ∇²Φ = ρ            the 𝒢_mass term of 𝒪_UQRC (`step3D` in field3D.ts)
 *   v += −∇Φ·dt        the body law of uqrcPhysics.ts, without its damping:
 *   x += v·dt          there is no air between worlds to slow them
 *
 * So the Earth goes round the Sun and the Moon round the Earth because of what
 * they weigh, and there are seasons because an orbit lies flat in a plane
 * through both bodies while the Earth keeps its axis.
 *
 * For round masses far apart ∇²Φ = ρ has an exact solution, Φ = −Σ G·M/r, and
 * that is used: a lattice that held the whole sky would have cells larger than
 * the Earth. `experiments/uqrc-sky` checks it against `step3D`.
 *
 * Every device must see the same sky. After the start, which is rounded, only
 * + − × ÷ and sqrt are used: every browser rounds those alike, so the sky is
 * the same to the last bit. Never use another Math function in `step`.
 */
import { EARTH_DENSITY, MOON_DENSITY, PLANET_STARTS, SUN_EARTHS } from './skyBodies';
import { SKY_CHECKPOINT } from './skyCheckpoint';

export type Vec3 = [number, number, number];

/** What the Earth is, handed in by `earth.ts` (which reads this file, so not the other way round). */
export interface EarthFacts {
  radius: number;
  pull: number;
  spinPeriod: number;
  year: number;
  moonRadius: number;
  moonAway: number;
  /** From the Earth at the epoch: which way the Sun is, and the Moon and the way it goes. */
  toSun: Vec3;
  toMoon: Vec3;
  moonWay: Vec3;
}

export const SUN = 0;
export const EARTH = 1;
export const MOON = 2;
const FIRST_PLANET = 3;
const BODIES = FIRST_PLANET + PLANET_STARTS.length;
/** Seconds a step: a game hour. Half of it moves no sunrise by a second. */
export const STEP_S = 86400 / 7 / 24;
/** Steps between the states that are kept for good, and how many stretches between them are kept worked out. */
export const STRETCH = 192;
const STRETCHES_KEPT = 6;

/** Positions and velocities of all bodies about their common middle, and the Earth's axis. */
interface State { x: Float64Array; v: Float64Array; axis: Vec3 }

export interface SkyNow {
  /** Middle of each body about the common middle of them all (m), the world's axes: the Sun near 0, the Earth on its orbit. */
  at: Vec3[];
  /** The Moon's orbit turns about this (unit). */
  moonNorth: Vec3;
}

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: ArrayLike<number>) => Math.sqrt(dot(a, a));
const times = (a: ArrayLike<number>, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a: ArrayLike<number>) => times(a, 1 / len(a));
const cross = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** A last-digit difference in cos or cbrt must not tell two devices apart. */
const tidy = (n: number) => Math.round(n * 1e6) / 1e6;

const TAU = Math.PI * 2;
const CBRT2 = 1.2599210498948732;
const W1 = 1 / (2 - CBRT2);
const W0 = -CBRT2 * W1;

export class GravitySky {
  readonly earthAway: number;
  /** G times the mass of each body (m³/s²). */
  readonly gm: readonly number[];
  private readonly spin: number;
  /** How much the spin flattens the Earth, (C−A)/C of a turning ball of even density: what the Sun and Moon turn its axis by. */
  private readonly flat: number;
  private readonly kept = new Map<number, State>();
  private readonly stretches = new Map<number, State[]>();
  private readonly pulls = new Float64Array(BODIES * 3);

  constructor(facts: EarthFacts, checkpoint = true) {
    const { radius, pull, year, spinPeriod } = facts;
    const earth = pull * radius * radius;
    const heavy = (r: number, density: number) => earth * ((r * r * r * density) / (radius * radius * radius * EARTH_DENSITY));
    const moon = heavy(facts.moonRadius, MOON_DENSITY);
    const sun = earth * SUN_EARTHS;
    this.gm = [sun, earth, moon, ...PLANET_STARTS.map((p) => heavy(p.radius, p.density))].map(tidy);
    this.earthAway = Math.cbrt(((sun + earth + moon) * year * year) / (TAU * TAU));
    this.spin = TAU / spinPeriod;
    this.flat = (1.25 * this.spin * this.spin * radius * radius * radius) / earth;
    this.kept.set(0, this.first(facts));
    if (checkpoint) {
      const { stretch, n } = SKY_CHECKPOINT;
      this.kept.set(stretch, { x: Float64Array.from(n.slice(0, BODIES * 3)), v: Float64Array.from(n.slice(BODIES * 3, BODIES * 6)), axis: n.slice(BODIES * 6) as Vec3 });
    }
  }

  /** The sky at the epoch: each body where it stood and heading the way it went, as fast as a round orbit there takes. */
  private first({ toSun, toMoon, moonWay, moonAway }: EarthFacts): State {
    const [sun, earth, moon] = this.gm;
    const launch = (out: Vec3, way: Vec3, away: number, gm: number) => ({ x: times(unit(out), away), v: times(unit(way), Math.sqrt(gm / away)) });
    const e = launch(times(toSun, -1), [-toSun[2], 0, toSun[0]], this.earthAway, sun + earth + moon);
    const m = launch(toMoon, moonWay, moonAway, earth + moon);
    const share = moon / (earth + moon);
    const plus = (a: Vec3, b: Vec3, k: number): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
    const rows = [
      { x: [0, 0, 0], v: [0, 0, 0] },
      { x: plus(e.x, m.x, -share), v: plus(e.v, m.v, -share) },
      { x: plus(e.x, m.x, 1 - share), v: plus(e.v, m.v, 1 - share) },
      ...PLANET_STARTS.map((p, i) => {
        const [c, s, up, flat] = [Math.cos(p.phase), Math.sin(p.phase), Math.sin(p.lean), Math.cos(p.lean)];
        return launch([c, s * up, -s * flat], [-s, c * up, -c * flat], this.earthAway * p.out, sun + this.gm[FIRST_PLANET + i]);
      }),
    ];
    // Their common middle stands still, so not even the Sun is nailed down.
    const total = this.gm.reduce((a, b) => a + b, 0);
    for (const k of ['x', 'v'] as const) for (let c = 0; c < 3; c++) {
      const mid = rows.reduce((a, r, i) => a + this.gm[i] * r[k][c], 0) / total;
      for (const r of rows) r[k][c] -= mid;
    }
    return { x: Float64Array.from(rows.flatMap((r) => r.x.map(tidy))), v: Float64Array.from(rows.flatMap((r) => r.v.map(tidy))), axis: [0, 1, 0] };
  }

  /** −∇Φ at every body. */
  private pull(x: Float64Array, a: Float64Array): void {
    a.fill(0);
    const { gm } = this;
    for (let i = 0; i < BODIES; i++) for (let j = i + 1; j < BODIES; j++) {
      const [p, q] = [i * 3, j * 3];
      const dx = x[q] - x[p], dy = x[q + 1] - x[p + 1], dz = x[q + 2] - x[p + 2];
      const r2 = dx * dx + dy * dy + dz * dz;
      const k = 1 / (r2 * Math.sqrt(r2));
      const m = gm[j] * k, n = gm[i] * k;
      a[p] += dx * m; a[p + 1] += dy * m; a[p + 2] += dz * m;
      a[q] -= dx * n; a[q + 1] -= dy * n; a[q + 2] -= dz * n;
    }
  }

  /** One step on (or, for negative `dt`, back): fourth order, and of the kind whose energy error does not pile up. */
  private step(s: State, dt: number): State {
    const x = s.x.slice(), v = s.v.slice(), a = this.pulls;
    for (const w of [W1, W0, W1]) {
      const h = w * dt;
      for (let i = 0; i < x.length; i++) x[i] += v[i] * h * 0.5;
      this.pull(x, a);
      for (let i = 0; i < x.length; i++) { v[i] += a[i] * h; x[i] += v[i] * h * 0.5; }
    }
    // The Sun and the Moon pull on the Earth's slight bulge, which slowly turns its axis.
    let { axis } = s;
    for (const i of [SUN, MOON]) {
      const d = [0, 1, 2].map((c) => x[i * 3 + c] - x[EARTH * 3 + c]);
      const r = len(d), u = times(d, 1 / r);
      const k = ((3 * this.gm[i] * this.flat) / (this.spin * r * r * r)) * dot(u, axis) * dt;
      const t = cross(u, axis);
      axis = unit([axis[0] + k * t[0], axis[1] + k * t[1], axis[2] + k * t[2]]);
    }
    return { x, v, axis };
  }

  /** The state at the start of a stretch, worked out from the nearest one known on the epoch's side. */
  private startOf(stretch: number): State {
    let from = stretch;
    const back = stretch < 0 ? 1 : -1;
    while (!this.kept.has(from)) from += back;
    let s = this.kept.get(from)!;
    while (from !== stretch) {
      for (let i = 0; i < STRETCH; i++) s = this.step(s, -back * STEP_S);
      from -= back;
      this.kept.set(from, s);
    }
    return s;
  }

  /** Every step of a stretch, both ends included. */
  private stretch(k: number): State[] {
    let run = this.stretches.get(k);
    if (run) return run;
    // Always away from the epoch, so that where two stretches meet they agree to the last bit.
    const on = k >= 0;
    run = [this.startOf(on ? k : k + 1)];
    for (let i = 0; i < STRETCH; i++) run.push(this.step(run[i], on ? STEP_S : -STEP_S));
    if (!on) run.reverse();
    if (this.stretches.size >= STRETCHES_KEPT) this.stretches.delete(this.stretches.keys().next().value!);
    this.stretches.set(k, run);
    return run;
  }

  /** All numbers of the state that begins a stretch, for `skyCheckpoint.ts` and the tests. */
  numbersAt(stretch: number): number[] {
    const s = this.startOf(stretch);
    return [...s.x, ...s.v, ...s.axis];
  }

  /** The sky at shared time `t` (s since the epoch). Its axes are the Earth's: y is the way its axis points now. */
  at(t: number): SkyNow {
    const steps = t / STEP_S;
    const k = Math.floor(steps / STRETCH);
    const run = this.stretch(k);
    const into = steps - k * STRETCH;
    const i = Math.min(STRETCH - 1, Math.max(0, Math.floor(into)));
    const u = into - i;
    const [a, b] = [run[i], run[i + 1]];
    // Between two steps: the curve that leaves and arrives at the right speed and the right pull.
    const [pa, pb] = [new Float64Array(BODIES * 3), new Float64Array(BODIES * 3)];
    this.pull(a.x, pa);
    this.pull(b.x, pb);
    const [u2, u3] = [u * u, u * u * u];
    const [u4, u5] = [u3 * u, u3 * u2];
    const h1 = 10 * u3 - 15 * u4 + 6 * u5;
    const v0 = (u - 6 * u3 + 8 * u4 - 3 * u5) * STEP_S;
    const v1 = (-4 * u3 + 7 * u4 - 3 * u5) * STEP_S;
    const a0 = (0.5 * u2 - 1.5 * u3 + 1.5 * u4 - 0.5 * u5) * STEP_S * STEP_S;
    const a1 = (0.5 * u3 - u4 + 0.5 * u5) * STEP_S * STEP_S;
    const axis = unit([0, 1, 2].map((c) => a.axis[c] + (b.axis[c] - a.axis[c]) * u));
    const upright = levelled(axis);
    const at: Vec3[] = [];
    for (let j = 0; j < BODIES; j++) {
      const p = [0, 1, 2].map((c) => {
        const q = j * 3 + c;
        return a.x[q] + (b.x[q] - a.x[q]) * h1 + a.v[q] * v0 + b.v[q] * v1 + pa[q] * a0 + pb[q] * a1;
      });
      at.push(upright(p as Vec3));
    }
    const about = (s: State) => unit(cross(
      [0, 1, 2].map((c) => s.x[MOON * 3 + c] - s.x[EARTH * 3 + c]),
      [0, 1, 2].map((c) => s.v[MOON * 3 + c] - s.v[EARTH * 3 + c]),
    ));
    const [na, nb] = [about(a), about(b)];
    return { at, moonNorth: upright(unit([0, 1, 2].map((c) => na[c] + (nb[c] - na[c]) * u))) };
  }
}

/** The smallest turn that stands the Earth's axis upright. */
function levelled(n: Vec3): (v: Vec3) => Vec3 {
  const sum: Vec3 = [n[0], n[1] + 1, n[2]];
  return (v) => {
    const k = dot(v, sum) / (1 + n[1]);
    const along = 2 * dot(v, n);
    return [v[0] - k * sum[0], v[1] - k * sum[1] + along, v[2] - k * sum[2]];
  };
}
