/**
 * lifeMetrics — the player's life triad: Health, Hunger and Stamina.
 *
 * The state is a vector u = (H, N, S) in [0, 1000]³, starting full, stepped
 * in the UQRC update form
 *
 *   u(t+1) = u(t) + O_UQRC(u) + Σ_μ D_μ u + L_damage
 *
 * where
 *   - D_N, metabolic drift: Hunger falls from full to empty over three
 *     in-game days of active presence (3 × earth.GAME_DAY_SECONDS ≈ 37 029 s,
 *     about 0.027 points a second);
 *   - D_S, swim drift: Stamina falls 1000 points over the swimmer's range
 *     (25 km to start, 0.04 points a metre) and only in deep water; out of
 *     the water it refills;
 *   - O_UQRC, coupling: an empty Hunger erodes Health (starvation), and an
 *     empty Stamina in deep water erodes Health (drowning), and so does the
 *     cold of Nivara for as long as you are out in it;
 *   - L_damage: shark bites, dragon strikes, falling into the volcano, falls
 *     from Verdane's cliffs, and The Raven run out of air, power or heat.
 *
 * When Health reaches 0 the player becomes a ghost, u = (0, 0, 0): nothing
 * drifts, nothing hurts, tools and building are put away and only foraging
 * is left. Eating any harvested food (fruit, honey, fish, or a cooked meal)
 * snaps u back to (1000, 1000, 1000). There is no permanent death.
 *
 * Everything here is pure: the store (`lifeStore.ts`) owns persistence and
 * the scene feeds it time, swimming and damage.
 */

/**
 * One in-game day in real seconds, the same figure as `earth.ts`
 * GAME_DAY_SECONDS (7 game days per real day; a test keeps them equal).
 * Repeated here so this pure module, and the tool and sea modules that
 * read the ghost flag, do not pull in the Earth module.
 */
const GAME_DAY_S = 86_400 / 7;

/** Full value of every life metric. */
export const LIFE_MAX = 1000;

// ── Hunger ────────────────────────────────────────────────────────────────
/** In-game days a full belly lasts. */
export const HUNGER_GAME_DAYS = 3;
/** Real seconds of active presence from full to empty: ≈ 37 028.6 s (10 h 17 m). */
export const HUNGER_SECONDS = HUNGER_GAME_DAYS * GAME_DAY_S;
/** Hunger lost per second of presence: ≈ 0.027. */
export const HUNGER_DRAIN_PER_S = LIFE_MAX / HUNGER_SECONDS;
/** Health lost per second while Hunger is empty. */
export const STARVE_HEALTH_PER_S = 0.5;

// ── Stamina ───────────────────────────────────────────────────────────────
/** Metres a fresh swimmer covers on full Stamina (0.04 points a metre). */
export const BASE_SWIM_RANGE_M = 25_000;
/** Seconds out of deep water that refill Stamina from empty. */
export const STAMINA_RECOVER_S = 600;
/** Health lost per second while exhausted in deep water ("minor drowning"). */
export const DROWN_HEALTH_PER_S = 5;

/**
 * Endurance adaptation: lifetime metres swum widen the range. The last
 * tier doubles the range, which is the "drain lowered by up to 50%" cap.
 */
export const ENDURANCE_TIERS: readonly { swumKm: number; rangeM: number; label: string }[] = [
  { swumKm: 0, rangeM: 25_000, label: 'Untrained' },
  { swumKm: 25, rangeM: 30_000, label: 'Swimmer' },
  { swumKm: 100, rangeM: 40_000, label: 'Distance swimmer' },
  { swumKm: 250, rangeM: 50_000, label: 'Marathon swimmer' },
];

// ── Damage ────────────────────────────────────────────────────────────────
/** Health a shark bite takes (on top of the shove and the Food it steals). */
export const SHARK_BITE_DAMAGE = 200;
/** Health a polar dragon's wing buffet or breath takes. */
export const DRAGON_STRIKE_DAMAGE = 350;

/** Seconds out in Nivara's cold that take all Health from full: 15 minutes. */
export const COLD_SECONDS = 900;
export const COLD_HEALTH_PER_S = LIFE_MAX / COLD_SECONDS;
/** Coming down on Verdane no faster than this (m/s) does no harm: a jump, or a drop of 5 m. */
export const SAFE_LANDING = 6;
/** Health taken for each (m/s)² over that, so the harm grows with the height: up to 200 for running off a cliff, about 350 for leaping off, everything from 23 m. */
const FALL_DAMAGE = 9;
export const fallDamage = (speed: number): number =>
  (speed > SAFE_LANDING ? Math.round(FALL_DAMAGE * (speed * speed - SAFE_LANDING * SAFE_LANDING)) : 0);

// ── Food ──────────────────────────────────────────────────────────────────
/** Hunger a cooked meal restores (and as much Health). */
export const MEAL_HUNGER = {
  cooked_egg: 250,
  cooked_fish: 400,
  cooked_chicken: 550,
  cooked_shark: 800,
} as const;
export type MealId = keyof typeof MEAL_HUNGER;

/** What the village bar gives a ghost, free: the way back that is always there. */
export const GHOST_BAR_MEAL: MealId = 'cooked_fish';
/** Told to every ghost: how to get a body back. */
export const GHOST_WAY_BACK = 'Ask at the village bar counter for a free meal, or pick fruit or honey with the free Wooden Bucket and eat it.';

/** What raw food restores: less than a cooked meal, but no fire needed. `food` is the bag's Food material (fruit). */
export const RAW_FOOD_POINTS = { food: 60, honey: 120, egg: 80, fish: 100 } as const;

/** Points of Hunger, and as many of Health, each food restores to the living. A ghost is reborn by any of them. */
export const FOOD_POINTS: Readonly<Record<string, number>> = { ...RAW_FOOD_POINTS, ...MEAL_HUNGER };

export function isEdible(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(FOOD_POINTS, id);
}

// ── State ─────────────────────────────────────────────────────────────────
export interface LifeState {
  v: 1;
  health: number;
  hunger: number;
  stamina: number;
  ghost: boolean;
  /** Lifetime metres swum in deep water (drives endurance). */
  swumM: number;
  deaths: number;
}

export type DeathCause = 'starvation' | 'drowning' | 'shark' | 'dragon' | 'volcano' | 'lava' | 'cold' | 'fall' | 'ship' | 'elsewhere';

/** Deaths on another world that end in the village pub, where a ghost eats free and The Raven's door is. */
export const leadsToPub = (cause: DeathCause): boolean => cause === 'lava' || cause === 'cold' || cause === 'fall';

export function freshLife(): LifeState {
  return { v: 1, health: LIFE_MAX, hunger: LIFE_MAX, stamina: LIFE_MAX, ghost: false, swumM: 0, deaths: 0 };
}

const clamp = (x: number) => (Number.isFinite(x) ? Math.min(LIFE_MAX, Math.max(0, x)) : 0);

/** Repair anything read from storage. */
export function normalizeLife(raw: unknown): LifeState {
  const base = freshLife();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<LifeState>;
  const ghost = r.ghost === true;
  return {
    v: 1,
    health: ghost ? 0 : clamp(r.health ?? LIFE_MAX),
    hunger: ghost ? 0 : clamp(r.hunger ?? LIFE_MAX),
    stamina: ghost ? 0 : clamp(r.stamina ?? LIFE_MAX),
    ghost,
    swumM: Number.isFinite(r.swumM) && (r.swumM as number) > 0 ? (r.swumM as number) : 0,
    deaths: Number.isFinite(r.deaths) && (r.deaths as number) > 0 ? Math.floor(r.deaths as number) : 0,
  };
}

/**
 * One life lived on two devices of the same account. A death on one is a death
 * on both, so a device that hasn't heard of it can't bring a ghost back;
 * otherwise the newer goes on. What was swum is never lost.
 */
export function joinLives(newer: LifeState, older: LifeState): LifeState {
  const life = older.deaths > newer.deaths ? older : newer;
  const swumM = Math.max(newer.swumM, older.swumM);
  return life.swumM === swumM ? life : { ...life, swumM };
}

export interface Endurance {
  tier: number;
  label: string;
  rangeM: number;
  /** Stamina points per metre: 0.04 untrained, down to 0.02. */
  drainPerM: number;
  /** Lifetime km at which the next tier starts, or null at the top. */
  nextKm: number | null;
}

export function enduranceFor(swumM: number): Endurance {
  const km = Math.max(0, swumM) / 1000;
  let tier = 0;
  for (let i = 0; i < ENDURANCE_TIERS.length; i++) if (km >= ENDURANCE_TIERS[i].swumKm) tier = i;
  const t = ENDURANCE_TIERS[tier];
  return {
    tier,
    label: t.label,
    rangeM: t.rangeM,
    drainPerM: LIFE_MAX / t.rangeM,
    nextKm: ENDURANCE_TIERS[tier + 1]?.swumKm ?? null,
  };
}

export interface LifeStepInput {
  /** Seconds of active presence since the last step. */
  dt: number;
  /** True while the body is in deep water (`isSwimmingAt`). */
  swimming: boolean;
  /** Metres moved through deep water since the last step. */
  swimMetres: number;
  /** True while the body is out in Nivara's cold. */
  cold?: boolean;
}

export interface LifeChange {
  state: LifeState;
  /** Set when this change took Health to 0 (the caller turns it into a ghost). */
  died: DeathCause | null;
}

/** One step of drift and coupling. A ghost does not change. */
export function stepLife(s: LifeState, input: LifeStepInput): LifeChange {
  if (s.ghost) return { state: s, died: null };
  const dt = Number.isFinite(input.dt) && input.dt > 0 ? input.dt : 0;
  const metres = input.swimming && Number.isFinite(input.swimMetres) && input.swimMetres > 0 ? input.swimMetres : 0;
  if (dt === 0 && metres === 0) return { state: s, died: null };

  // D_N: metabolic drift, and the seconds of this step spent at empty.
  const hungerDrop = HUNGER_DRAIN_PER_S * dt;
  const hunger = Math.max(0, s.hunger - hungerDrop);
  const starvingS = hungerDrop > s.hunger ? (hungerDrop - s.hunger) / HUNGER_DRAIN_PER_S : 0;

  // D_S: swim drain in deep water, recovery out of it.
  let stamina = s.stamina;
  let drowningS = 0;
  if (input.swimming) {
    const need = metres * enduranceFor(s.swumM).drainPerM;
    if (need >= stamina) {
      // Share of the step spent exhausted, by distance; treading water
      // with nothing left drowns for the whole step.
      drowningS = metres > 0 ? dt * (1 - stamina / need) : dt;
      stamina = 0;
    } else {
      stamina -= need;
    }
    if (stamina === 0 && metres === 0) drowningS = dt;
  } else {
    stamina = Math.min(LIFE_MAX, stamina + (LIFE_MAX / STAMINA_RECOVER_S) * dt);
  }

  // O_UQRC: empty Hunger, exhaustion in deep water and the cold couple into Health.
  const starveLoss = STARVE_HEALTH_PER_S * starvingS;
  const drownLoss = DROWN_HEALTH_PER_S * drowningS;
  const coldLoss = input.cold ? COLD_HEALTH_PER_S * dt : 0;
  const health = Math.max(0, s.health - starveLoss - drownLoss - coldLoss);
  const died: DeathCause | null = health > 0 || s.health <= 0 ? null
    : coldLoss > Math.max(drownLoss, starveLoss) ? 'cold' : drownLoss >= starveLoss ? 'drowning' : 'starvation';

  const next: LifeState = { ...s, health, hunger, stamina, swumM: s.swumM + metres };
  return { state: died ? becomeGhost(next) : next, died };
}

/** L_damage: a hit from the world. A ghost cannot be hurt. */
export function applyDamage(s: LifeState, amount: number, cause: DeathCause): LifeChange {
  if (s.ghost || !Number.isFinite(amount) || amount <= 0) return { state: s, died: null };
  const health = Math.max(0, s.health - amount);
  if (health > 0) return { state: { ...s, health }, died: null };
  return { state: becomeGhost({ ...s, health }), died: cause };
}

/** Health 0: the ghost phase, u = (0, 0, 0). */
export function becomeGhost(s: LifeState): LifeState {
  return { ...s, health: 0, hunger: 0, stamina: 0, ghost: true, deaths: s.deaths + (s.ghost ? 0 : 1) };
}

/** Back to full coherence: u = (1000, 1000, 1000). */
export function rebirth(s: LifeState): LifeState {
  return { ...s, health: LIFE_MAX, hunger: LIFE_MAX, stamina: LIFE_MAX, ghost: false };
}

export type EatOutcome = 'reborn' | 'fed' | 'not-food' | 'full';

/**
 * Eat one item. A ghost is reborn by anything edible; a living player gets
 * its points in Hunger and as many in Health, so a hurt player can heal on
 * a full belly. Returns the new state and what happened; the caller spends
 * the item only when the outcome is `reborn` or `fed`.
 */
export function eat(s: LifeState, foodId: string): { state: LifeState; outcome: EatOutcome } {
  if (!isEdible(foodId)) return { state: s, outcome: 'not-food' };
  if (s.ghost) return { state: rebirth(s), outcome: 'reborn' };
  if (isSated(s)) return { state: s, outcome: 'full' };
  const points = FOOD_POINTS[foodId];
  return {
    state: { ...s, hunger: Math.min(LIFE_MAX, s.hunger + points), health: Math.min(LIFE_MAX, s.health + points) },
    outcome: 'fed',
  };
}

/** Belly full and unhurt: eating would do nothing. */
export function isSated(s: LifeState): boolean {
  return s.hunger >= LIFE_MAX - 0.5 && s.health >= LIFE_MAX - 0.5;
}

/** Real seconds of presence until Hunger reaches 0 (0 when already empty). */
export function secondsUntilStarving(s: LifeState): number {
  return s.ghost ? 0 : s.hunger / HUNGER_DRAIN_PER_S;
}

/** Metres of deep water left on the current Stamina. */
export function swimMetresLeft(s: LifeState): number {
  return s.ghost ? 0 : s.stamina / enduranceFor(s.swumM).drainPerM;
}
