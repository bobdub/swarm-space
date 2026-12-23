/**
 * supplies — the air, power and heat aboard The Raven. Each runs down over 36
 * hours of daylight while a voyage lasts and holds still all night
 * (`daylight.ts`), so a sleeper has nothing to get up for. The day's
 * tasks fill it again: a shower the air, the engines the power, exercise the
 * heat. Two posts bring them back more slowly at any hour, for when a task was
 * missed. Standing on the Earth with the ramp down, air and warmth come in at
 * the door. (Food, the fourth, is the meals themselves: `shipDay.ts` and
 * `stewPot.ts`.)
 *
 * All that is kept is the moment each was last full, on the shared clock. It
 * is passed on in presence (`ra`) and the latest one wins, so the gauges read
 * the same for everyone, whatever order the news arrives in.
 */
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { daylightAt, timeOfDaylight } from './daylight';
import type { TaskId } from './shipDay';
import type { PostId } from './shipLayout';

export type SupplyId = 'air' | 'power' | 'heat';
export const SUPPLIES: ReadonlyArray<{ id: SupplyId; name: string; task: TaskId; low: string; out: string; fix: string }> = [
  { id: 'air', name: 'Air', task: 'shower', low: 'The air is getting thin', out: 'The Raven is out of air', fix: 'A shower before midday clears it. So does life support, or landing on Earth.' },
  { id: 'power', name: 'Power', task: 'engine', low: 'Power is running low', out: 'The Raven is out of power', fix: 'Look after the engines, or take the engineer’s post.' },
  { id: 'heat', name: 'Heat', task: 'exercise', low: 'It is getting cold aboard', out: 'The Raven has gone cold', fix: 'Exercise before night warms her. So does life support, or landing on Earth.' },
];

/** From full to empty (s of daylight): one person doing each task once a day, at any time in its hours, never runs out. */
export const SUPPLY_LASTS_S = 1.5 * GAME_DAY_SECONDS;
/** A post fills an empty one in this long (s). */
export const POST_FILLS_S = 600;
/** Below this share of full, the ship warns you. */
export const SUPPLY_LOW = 0.25;
/** Health (of 1000) that each empty one takes from everyone aboard each second: about 42 minutes, for one. */
export const EMPTY_HEALTH_PER_S = 0.4;

const AHEAD_S = 10;
const POST: Record<SupplyId, 'life' | 'engineer'> = { air: 'life', heat: 'life', power: 'engineer' };

/** When each was last full (shared clock, s). */
export type SuppliesWire = Partial<Record<SupplyId, number>>;

export function decodeSupplies(raw: unknown, now: number): SuppliesWire | null {
  if (!raw || typeof raw !== 'object') return null;
  const out: SuppliesWire = {};
  for (const { id } of SUPPLIES) {
    const t = (raw as Record<string, unknown>)[id];
    if (t === undefined) continue;
    if (typeof t !== 'number' || !(t >= 0 && t <= now + AHEAD_S)) return null;
    out[id] = t;
  }
  return out;
}

export class Supplies {
  private full: Record<SupplyId, number> = { air: 0, power: 0, heat: 0 };

  /** Share of full, 0..1. She sets off with everything full. */
  level(id: SupplyId, since: number, now: number): number {
    const t = Math.max(since, this.full[id]);
    return Math.max(0, Math.min(1, 1 - (daylightAt(now) - daylightAt(t)) / SUPPLY_LASTS_S));
  }

  private raise(id: SupplyId, t: number): void {
    if (t > this.full[id]) this.full[id] = t;
  }

  /** One of the day's tasks was done: whatever it looks after is full again. */
  done(task: TaskId, now: number): void {
    for (const s of SUPPLIES) if (s.task === task) this.raise(s.id, now);
  }

  /**
   * While you are aboard. `open`: she stands on the Earth with the ramp down. Only whoever holds a post
   * (`post`: yours) refills from it and the rest hear of it, so no minute can count twice.
   */
  tick(since: number, now: number, dt: number, open: boolean, post: PostId | null): void {
    for (const { id } of SUPPLIES) {
      if (open && id !== 'power') this.raise(id, now);
      else if (post === POST[id]) {
        const light = daylightAt(now);
        const from = Math.max(daylightAt(Math.max(since, this.full[id])), light - SUPPLY_LASTS_S);
        this.raise(id, Math.min(now, timeOfDaylight(Math.min(light, from + (dt * SUPPLY_LASTS_S) / POST_FILLS_S))));
      }
    }
  }

  /** Nobody was aboard from `left` until now: nothing was used in that time. */
  pause(left: number, since: number, now: number): void {
    for (const { id } of SUPPLIES) {
      const used = daylightAt(left) - daylightAt(Math.max(since, this.full[id]));
      if (used >= 0) this.raise(id, Math.min(now, timeOfDaylight(daylightAt(now) - used)));
    }
  }

  wire(): SuppliesWire {
    return { air: Math.floor(this.full.air), power: Math.floor(this.full.power), heat: Math.floor(this.full.heat) };
  }

  hear(raw: unknown, now: number): void {
    const said = decodeSupplies(raw, now);
    if (said) for (const { id } of SUPPLIES) this.raise(id, said[id] ?? 0);
  }
}
