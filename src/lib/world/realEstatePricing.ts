/**
 * realEstatePricing — what a block of land is worth, as pure arithmetic.
 *
 * No world state, no storage and nothing in the background: the caller hands
 * in what it knows about a block (`realEstateAppraisal.ts` reads it from the
 * world) when a player inspects, claims, lists or buys it.
 *
 *   price = base × scarcity × (1 + bar + jetty + village + local + structures − mining)
 *
 * held between `PRICE_FLOOR` and `PRICE_CEILING` times the base, so a
 * mined-out pit is never free and a crowded planet never runs away.
 */
/**
 * Dry blocks on the Earth (no ocean, no beach), counted once and
 * written down, so every device uses one number and nothing is scanned at buy
 * time. `realEstatePricing.test.ts` counts it again: last taken from there on
 * 1 January 2027, when Ember's Brew grew.
 */
export const BUILDABLE_BLOCKS = 1_605_600;

export const PRICE_FLOOR = 0.25;
export const PRICE_CEILING = 10;
/** How hard scarcity pushes: at 1 % of the land owned, prices are about 10 % up. */
export const SCARCITY_K = 10;

/** Bonus right beside the place, and the distance (m) over which it falls to about a third. */
const NEAR = {
  bar: { bonus: 0.6, reach: 150 },
  jetty: { bonus: 0.4, reach: 150 },
  village: { bonus: 0.8, reach: 250 },
} as const;

/** A neighbourhood is everything within this far (m) of the block. */
export const NEIGHBOURHOOD_M = 60;
/** A standing building counts for this many claimed blocks towards a tier. */
export const STRUCTURE_WEIGHT = 12;

export type CityTier = 'wild' | 'settlement' | 'town' | 'city';
export const CITY_TIERS: readonly { id: CityTier; label: string; from: number; bonus: number }[] = [
  { id: 'wild', label: 'Wild', from: 0, bonus: 0 },
  { id: 'settlement', label: 'Settlement', from: 12, bonus: 0.15 },
  { id: 'town', label: 'Town', from: 80, bonus: 0.4 },
  { id: 'city', label: 'City', from: 300, bonus: 0.8 },
];

export type BuildingKind = 'house' | 'bar' | 'jetty' | 'piece';
/** Added to each block a building stands on. */
const BUILD_BONUS: Record<BuildingKind, number> = { house: 0.5, bar: 0.75, jetty: 0.5, piece: 0.05 };
/** Loose pieces on one block count up to this much. */
const PIECES_MAX = 0.5;

/** Off for each dig step of the block's own hole and of those beside it. */
const HOLE_STEP = 0.1;
const HOLE_MAX = 1.5;
const NEAR_HOLE_STEP = 0.03;
const NEAR_HOLE_MAX = 0.5;

export interface BlockFacts {
  /** SWARM for a plain block (`BOX_PRICE_SWARM`). */
  basePrice: number;
  ownedBlocks: number;
  /** Blocks there are to own on this world; the Earth's when left out. */
  worldBlocks?: number;
  /** Metres over the ground; Infinity when there is none. */
  barM: number;
  jettyM: number;
  villageM: number;
  /** Claimed blocks and standing buildings in the neighbourhood. */
  nearbyClaims: number;
  nearbyStructures: number;
  buildings: Partial<Record<BuildingKind, number>>;
  /** Dig steps (one Dirt each to fill) in this block's hole, and in the holes beside it together. */
  holeSteps: number;
  nearbyHoleSteps: number;
}

export type FactorId = 'scarcity' | 'bar' | 'jetty' | 'village' | 'local' | 'structures' | 'mining' | 'limit';
export const FACTOR_LABELS: Record<FactorId, string> = {
  scarcity: 'Land taken',
  bar: 'Near a bar',
  jetty: 'Near a jetty',
  village: 'Near the centre',
  local: 'Neighbourhood',
  structures: 'Buildings on it',
  mining: 'Holes to fill',
  limit: 'Price limit',
};

export interface LandQuote {
  /** SWARM, to two decimals. */
  price: number;
  base: number;
  blocks: number;
  tier: CityTier;
  /** Dirt it takes to fill every hole on the land; 0 when it is level. */
  dirtToFill: number;
  /** SWARM each factor adds or takes away; with `base` they add up to `price`. */
  factors: Record<FactorId, number>;
}

const FACTOR_IDS = Object.keys(FACTOR_LABELS) as FactorId[];
const cents = (n: number) => Math.round(n * 100) / 100;

function near(place: keyof typeof NEAR, metres: number): number {
  const { bonus, reach } = NEAR[place];
  return Number.isFinite(metres) ? bonus * Math.exp(-Math.max(0, metres) / reach) : 0;
}

export function scarcity(ownedBlocks: number, worldBlocks = BUILDABLE_BLOCKS): number {
  const owned = Math.max(0, Math.min(worldBlocks - 1, ownedBlocks));
  return 1 + SCARCITY_K * (owned / (worldBlocks - owned));
}

export function cityTier(claims: number, structures: number): (typeof CITY_TIERS)[number] {
  const size = claims + structures * STRUCTURE_WEIGHT;
  return [...CITY_TIERS].reverse().find((t) => size >= t.from) ?? CITY_TIERS[0];
}

export function tierLabel(tier: CityTier): string {
  return CITY_TIERS.find((t) => t.id === tier)?.label ?? 'Wild';
}

function structureBonus(b: BlockFacts['buildings']): number {
  const big = (['house', 'bar', 'jetty'] as const).reduce((sum, k) => sum + BUILD_BONUS[k] * (b[k] ?? 0), 0);
  return big + Math.min(PIECES_MAX, BUILD_BONUS.piece * (b.piece ?? 0));
}

function miningPenalty(holeSteps: number, nearbyHoleSteps: number): number {
  return Math.min(HOLE_MAX, HOLE_STEP * Math.max(0, holeSteps))
    + Math.min(NEAR_HOLE_MAX, NEAR_HOLE_STEP * Math.max(0, nearbyHoleSteps));
}

/** The price of one block, with what each factor did to it. */
export function quoteBlock(f: BlockFacts): LandQuote {
  const base = f.basePrice;
  const scarce = scarcity(f.ownedBlocks, f.worldBlocks);
  const tier = cityTier(f.nearbyClaims, f.nearbyStructures);
  const points = {
    bar: near('bar', f.barM),
    jetty: near('jetty', f.jettyM),
    village: near('village', f.villageM),
    local: tier.bonus,
    structures: structureBonus(f.buildings),
    mining: -miningPenalty(f.holeSteps, f.nearbyHoleSteps),
  };
  const sum = Object.values(points).reduce((a, b) => a + b, 0);
  const raw = base * scarce * (1 + sum);
  const price = cents(Math.max(base * PRICE_FLOOR, Math.min(base * PRICE_CEILING, raw)));
  const swarm = (p: number) => base * scarce * p;
  return {
    price,
    base,
    blocks: 1,
    tier: tier.id,
    dirtToFill: Math.ceil(Math.max(0, f.holeSteps) - 1e-6),
    factors: {
      scarcity: base * (scarce - 1),
      bar: swarm(points.bar),
      jetty: swarm(points.jetty),
      village: swarm(points.village),
      local: swarm(points.local),
      structures: swarm(points.structures),
      mining: swarm(points.mining),
      limit: price - raw,
    },
  };
}

/** Several blocks sold together: prices and factors add up, and the best neighbourhood names the plot. */
export function sumQuotes(quotes: readonly LandQuote[]): LandQuote {
  const factors = Object.fromEntries(FACTOR_IDS.map((id) => [id, 0])) as Record<FactorId, number>;
  let price = 0, base = 0, blocks = 0, dirtToFill = 0;
  let tier = 0;
  for (const q of quotes) {
    price += q.price;
    base += q.base;
    blocks += q.blocks;
    dirtToFill += q.dirtToFill;
    tier = Math.max(tier, CITY_TIERS.findIndex((t) => t.id === q.tier));
    for (const id of FACTOR_IDS) factors[id] += q.factors[id];
  }
  return { price: cents(price), base, blocks, tier: CITY_TIERS[tier].id, dirtToFill, factors };
}

/** The factors that changed the price by a visible amount, biggest first. */
export function quoteLines(q: LandQuote): { id: FactorId; label: string; swarm: number }[] {
  return FACTOR_IDS
    .map((id) => ({ id, label: FACTOR_LABELS[id], swarm: cents(q.factors[id]) }))
    .filter((l) => Math.abs(l.swarm) >= 0.01)
    .sort((a, b) => Math.abs(b.swarm) - Math.abs(a.swarm));
}
