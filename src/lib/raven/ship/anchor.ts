/**
 * anchor — The Raven's anchor. Dropped in space or where she has landed, it
 * holds her there for her crew: she can't be flown until somebody raises it,
 * and while any one of them is online anywhere in SWARM she waits, empty or
 * not. With all of them gone for `CREWLESS_S` it breaks and
 * she goes home, as an empty ship without an anchor does.
 *
 * It is one record, sent in presence (`rg`) beside her state. The latest drop
 * wins. For the same drop, names and the raising are only ever added, so every
 * device ends up with the same anchor whatever order the news arrives in.
 */
import type { CrewMember } from './crew';

export interface AnchorWire {
  /** The voyage it belongs to, and when it was dropped (shared clock, s). */
  s: number;
  d: number;
  /** Mesh peer ids of the crew it is made fast to. */
  p: string[];
  /** Raised again. */
  u?: 1;
}

/** Without a crew this long (s), off the ground or away from the Earth, she goes home and any anchor breaks. */
export const CREWLESS_S = 5 * 60;
/** Enough for three whole crews in one stay. */
export const ANCHOR_NAMES_MAX = 21;
const AHEAD_S = 10;

const isId = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length < 128;

export function decodeAnchor(raw: unknown, now: number): AnchorWire | null {
  if (!raw || typeof raw !== 'object') return null;
  const { s, d, p, u } = raw as Record<string, unknown>;
  const past = (t: unknown): t is number => typeof t === 'number' && t >= 0 && t <= now + AHEAD_S;
  if (!past(s) || !past(d) || !Array.isArray(p) || p.length > ANCHOR_NAMES_MAX || !p.every(isId)) return null;
  return { s, d, p: names(p), ...(u === 1 ? { u } : {}) };
}

/** Sorted, so that a full list is cut the same way on every device. */
const names = (ids: readonly string[]): string[] => [...new Set(ids)].sort().slice(0, ANCHOR_NAMES_MAX);

export class ShipAnchor {
  private known: AnchorWire | null = null;

  /** The anchor that is down on the voyage begun at `voyage`, or null. */
  down = (voyage: number | null): AnchorWire | null =>
    this.known && voyage !== null && this.known.s === voyage && !this.known.u ? this.known : null;

  drop(voyage: number, crew: readonly Pick<CrewMember, 'id'>[], now: number): void {
    const d = Math.max(Math.round(now * 1000) / 1000, (this.known?.d ?? 0) + 0.001);
    this.known = { s: voyage, d, p: names(crew.map((m) => m.id)) };
  }
  raise(): void {
    if (this.known) this.known = { ...this.known, u: 1 };
  }
  /** Someone came aboard while it is down: they are crew too. */
  join(id: string): void {
    if (this.known && !this.known.p.includes(id) && this.known.p.length < ANCHOR_NAMES_MAX) this.known = { ...this.known, p: names([...this.known.p, id]) };
  }

  /** What to pass on during this voyage, raised or not. */
  wire = (voyage: number | null): AnchorWire | undefined => (this.known && this.known.s === voyage ? this.known : undefined);
  hear(raw: unknown, now: number): void {
    const said = decodeAnchor(raw, now);
    if (!said) return;
    const mine = this.known;
    if (!mine || said.d > mine.d) this.known = said;
    // The same drop: put together what each of us knows of it.
    else if (said.d === mine.d && said.s === mine.s) {
      const p = names([...mine.p, ...said.p]);
      // Two full lists can be the same length and name different people.
      if (p.length !== mine.p.length || p.some((id, i) => id !== mine.p[i]) || (said.u && !mine.u)) this.known = { ...mine, p, ...(mine.u || said.u ? { u: 1 as const } : {}) };
    }
  }
}

// ── While the Brain is closed ───────────────────────────────────────

const ONLINE_KEY = 'raven-anchor-online-v1';
const STAMP_MS = 20_000;

/** Where `flight.ts` keeps what this device last knew of her. `held`: her anchor is down, and this player is on it. */
export const STORE_KEY = 'raven-flight-v1';

const read = (key: string): unknown => {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; }
};
/** When (ms) this player, on her anchor, was last online outside the Brain. */
export const lastOnline = (): number => {
  const at = read(ONLINE_KEY);
  return typeof at === 'number' && at <= Date.now() ? at : 0;
};

/**
 * One stamp: a crew member on another page of SWARM still holds her. Once they
 * have been gone longer than `CREWLESS_S` it is too late, and nothing is stamped.
 */
export function stampOnline(): void {
  const saved = read(STORE_KEY) as { at?: unknown; held?: unknown } | null;
  if (!saved?.held || typeof saved.at !== 'number') return;
  if (Date.now() - Math.max(saved.at, lastOnline()) > CREWLESS_S * 1000) return;
  try { localStorage.setItem(ONLINE_KEY, String(Date.now())); } catch { /* blocked */ }
}

/** Runs on every page (`main.tsx`). */
export function watchAnchor(): void {
  stampOnline();
  window.setInterval(stampOnline, STAMP_MS);
}
