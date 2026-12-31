/**
 * Cellular evolution: every tuned number in one place.
 *
 * Time has two fixed scales on the shared Earth clock:
 *   - a TICK (4 s) is one step of the visible colony: cells feed, grow,
 *     divide and die;
 *   - an EPOCH (150 ticks, 10 min) is one step of the lineages: at each
 *     epoch boundary a nursery is a deterministic checkpoint of at most
 *     MAX_LINEAGES lineage anchors, and the visible colony is founded
 *     again from it.
 * Catching up therefore costs one cheap lineage step per missed epoch and
 * at most EPOCH_TICKS colony ticks, never a replay of every birth.
 */

/** Continuous genes per genome, each in [0, 1]. */
export const GENOME_LENGTH = 16;
/** [H, C, N, O, P, S] */
export const CHEM_COUNT = 6;
export const CHEM_SYMBOLS = ['H', 'C', 'N', 'O', 'P', 'S'] as const;
/** Morphospace axes: locomotion, trophic, rigidity, hydrology, symbiosis, mass. */
export const AXES = 6;

export const TICK_SECONDS = 4;
export const EPOCH_TICKS = 150;
export const EPOCH_SECONDS = TICK_SECONDS * EPOCH_TICKS;
/**
 * The epoch in which the first body able to walk on land comes ashore, found
 * by replaying every ocean nursery from the base cell (`firstWalker.ts`).
 */
export const LANDING_EPOCH = 3030;
/** That epoch falls here on the shared pose clock (s): 23 December 2026, 00:00 UTC. */
export const LANDING_S = 356 * 86400;
/** So the base cell lived this long before it: all of the ocean's history is already past. */
export const LIFE_GENESIS_S = LANDING_S - LANDING_EPOCH * EPOCH_SECONDS;
/**
 * The epoch in which the first body able to live rooted on land comes ashore
 * (`firstPlant.ts`): long before anything walked. 7 December 2026.
 */
export const SPROUT_EPOCH = 734;
/** The epoch in which a meadow first holds a lineage that absorbs more than it makes: the first mushroom. */
export const MUSHROOM_EPOCH = 821;
/** One in-game solar day (s); the same value as earth.ts GAME_DAY_SECONDS. */
export const GAME_DAY_S = 86400 / 7;
/** Seed of all canonical life. */
export const LIFE_WORLD_SEED = 0x5eed11fe;

// ── Caps (part of the canonical rules, identical on every device) ──────
export const MAX_CELLS = 48;
export const FOUNDER_CELLS = 20;
export const MAX_LINEAGES = 12;
export const MAX_NURSERIES = 8;
/** Nurseries, the shore, the meadow and the three newcomers' places beside each, the village pond, and the mushroom beds of Ember's Brew. */
export const MAX_LIFE_SITES = 6 * MAX_NURSERIES + 1 + 5;
export const MAX_BIRTHS_PER_TICK = 3;

// ── Nursery geometry ───────────────────────────────────────────────────
export const NURSERY_RADIUS_M = 9;
/** Crowding grid over the nursery square, and cells one grid square holds. */
export const GRID = 6;
export const LOCAL_CAP = 5;
/** Water this deep (m) over the whole nursery disc. */
export const NURSERY_MIN_DEPTH_M = 4;
/** Nurseries keep this far apart (m). */
export const NURSERY_SPACING_M = 500;

// ── Metabolism ─────────────────────────────────────────────────────────
export const KAPPA = 1.8;
export const GAMMA0 = 0.06;
export const COMPETE = 1.5;
export const CHEM_GAIN = 1;
export const HET_GAIN = 1.2;
/** Energy never exceeds this multiple of the fission threshold. */
export const ENERGY_CAP = 1.25;
export const MIN_AGE_TICKS = 4;
export const HAZARD = 0.006;
/** How much those that absorb others raise everyone's risk of dying. */
export const PREDATION = 6;
/** Population share of capacity at which the colony goes dormant. */
export const DORMANT_PRESSURE = 0.9;
export const DORMANT_METABOLISM = 0.25;
/** Ticks a cell stays dormant after pressure lifts (plus 0–3 by its id). */
export const WAKE_TICKS = 3;
/** Metres a fully motile cell moves per tick, and the passive drift. */
export const MOVE_M = 0.3;
export const DRIFT_M = 0.04;
/** Daughters part by this much (m, at display scale). */
export const FISSION_SEPARATION_M = 0.3;

// ── Land ───────────────────────────────────────────────────────────────
/** Most water a body may lose through its skin and still live in air. */
export const LAND_MAX_LOSS = 0.25;
/** Stiffness that holds a body up without water round it: this, and more by its mass. */
export const LAND_STAND = 0.4;
export const LAND_STAND_PER_MASS = 0.4;
/** Locomotion below this cannot carry a body over ground. */
export const LAND_MIN_STRIDE = 0.3;
/** Mass below this is a lone cell or a film of them, not a body that walks. */
export const LAND_MIN_MASS = 0.1;
/** Metres a fully motile walker covers per tick. */
export const LAND_MOVE_M = 3;
/** Share of the shore a lineage holds when it first comes ashore. */
export const LANDING_SHARE = 0.4;
/** Metres the first walkers spread along the coasts per epoch. */
export const SPREAD_M_PER_EPOCH = 100;
/**
 * Land is a faster, riskier place than the sea: more branching and larger
 * mutations, sooner a new species, and more luck, a higher floor below
 * which a lineage is lost, and hard seasons (`seasons.ts`).
 */
export const LAND_BRANCH_BASE = 0.28;
export const LAND_SIGMA = 1.8;
export const LAND_SPECIES_DIVERGENCE = 0.16;
export const LAND_SPECIES_MIN_EPOCHS = 2;
export const LAND_SHARE_DRIFT = 0.25;
export const LAND_MIN_SHARE = 0.04;
/** Chance that an epoch on a shore is a hard season. */
export const HARD_SEASON_CHANCE = 0.08;

// ── Settling ───────────────────────────────────────────────────────────
/**
 * From this epoch on species last, and any of them can become stable: 25
 * December 2026, 02:00 UTC. Everything before it stays as it was, so this
 * must never be moved once it has passed.
 */
export const SETTLING_EPOCH = LANDING_EPOCH + 300;
/**
 * How fast lineages change from then on, against before: luck, selection,
 * branching and hard seasons all slow together. Tuned so that a species that
 * never becomes stable typically lasts about 49 in-game days (7 real days).
 */
export const LAND_PACE = 1 / 170;
export const SEA_PACE = 1 / 60;
/** Epochs a species must live well, its births outrunning its deaths, to become stable: 98 in-game days. */
export const STABLE_EPOCHS = 2016;
/** Share of its place a species must hold at that moment. */
export const STABLE_MIN_SHARE = 0.15;
/** Share a stable species never falls below for long. */
export const STABLE_REFUGE = 0.1;

// ── Hunting ────────────────────────────────────────────────────────────
/** Epochs a place where players killed everything stays empty before new life finds its way there: one real day. */
export const RESETTLE_EPOCHS = 144;

// ── Rooted life ────────────────────────────────────────────────────────
/** Dead matter in a meadow's soil, for whatever lives by absorbing it, as a share of a full nursery. */
export const LITTER = 0.5;
/** What is left of the dead for rooted bodies in the pond: its fish eat the rest. */
export const POND_LEFTOVERS = 0.3;
/** Metres from its parent that a rooted body's young takes hold. */
export const SPORE_M = 1.6;
/** Ticks a rooted body takes to grow to full height. */
export const SPROUT_TICKS = 12;

// ── Mutation (UQRC operator) ───────────────────────────────────────────
export const SIGMA_BASE = 0.02;
export const SIGMA_MAX = 0.16;
/** Curvature above this is an excursion; mutation rises with its square. */
export const SPIKE_THRESHOLD = 0.72;
export const SPIKE_GAIN = 9;
/** Epochs between curvature lattice points. */
export const CURVATURE_PERIOD = 6;
export const UQRC_NU = 0.05;
export const UQRC_DRIFT = 0.03;
export const UQRC_REACT = 0.4;

// ── Lineages and species ───────────────────────────────────────────────
export const MIN_SHARE = 0.02;
export const BRANCH_MIN_SHARE = 0.08;
export const BRANCH_FRACTION = 0.5;
export const BRANCH_BASE = 0.1;
export const BRANCH_SPIKE = 0.7;
export const SELECT = 0.05;
/** Chance share drift per epoch: a nursery holds few cells, so luck matters. */
export const SHARE_DRIFT = 0.12;
export const REPRO_RATE = 1 / 6;
export const VIABLE_SHARE = 0.06;
/** Accumulated genome distance from the branch ancestor before a new species… */
export const SPECIES_DIVERGENCE = 0.3;
/** …and epochs the lineage must have held a viable population. */
export const SPECIES_MIN_EPOCHS = 4;

// ── Landmarks ──────────────────────────────────────────────────────────
export const BASIN_RADIUS = 0.2;

// ── Display (never part of the canonical rules) ────────────────────────
export const DISPLAY_MIN_M = 0.07;
export const DISPLAY_MAX_M = 0.42;
export const VIEW_M = 170;
/** The pond's plants stand under water in a hollow: from further off they only take the place of life in sight. */
export const POND_PLANTS_VIEW_M = 45;
/** The mushroom beds of Ember's Brew are small as well. */
export const MUSHROOM_BEDS_VIEW_M = 70;
export const MAX_DRAWN = 96;
