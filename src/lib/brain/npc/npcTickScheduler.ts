/**
 * npcTickScheduler — the live 8 Hz heartbeat for the NPC layer.
 *
 * Phase 2 wiring. Discipline mirrors `coinFillScheduler`:
 *   • Singleton, HMR-safe (module-level state).
 *   • Pulls from existing pure modules — never duplicates math.
 *   • Honors a feature-flag kill-switch (`scaffoldBus`).
 *   • Uses a stress sampler so tests run without a real Field.
 *
 * Per tick, for every NPC:
 *   1. derive DriveSignals from the live field (deficits ramp)
 *   2. fetch a dropped tool it lacks, except during a scheduled meal or sleep
 *      (a trip off the home island is only begun when it fits in before the
 *      evening, and is not broken off for a meal)
 *   3. otherwise follow the shared, needs-driven routine (`villageSchedule.ts`, `villageNeeds.ts`):
 *      position and drive are a pure function of name, personality and
 *      the shared clock, so every peer sees the same village
 *   4. once per WORK_PERIOD_S on the block's spot, do the wet work and
 *      apply the drive's consumption to the local memo (a build step
 *      spends home materials from the villager's stores)
 *   4b. mark a villager resting at a finished home as indoors, and keep
 *      the home blocks in step with the shared clock once a second
 *   5. emit `npc:decision` on a new drive or a piece of work, and record
 *      the outcome in the NPC's skill memory
 *
 * Who lives here, who is born and who dies is never decided in this loop:
 * once a second it takes them from the shared roster (`villageRoster.ts`).
 */
import { getSharedFieldEngine } from '@/lib/uqrc/fieldEngine';
import { getFeatureFlags, subscribeToFeatureFlags } from '@/config/featureFlags';
import { listNpcs, update as updateNpc } from './npcRegistry';
import { syncNpcBodyBlocks } from './npcEngine';
import { sampleSignalsForNpc, applyDriveOutcome, clearNpcSignalMemo } from './npcSignals';
import { recordOutcome } from './npcSkills';
import { emitNpcDecision } from './npc.bus';
import { batchScaffoldInjects } from '@/lib/uqrc/scaffoldBus';
import { startBeatLoop, type BeatLoop } from '@/lib/time/sharedBeat';
import { scheduleNpcStoresSave, flushNpcStoresSave } from './npcPersistence';
import { type Npc, type NpcDrive } from './npcTypes';
import { PUB_SITE_ID } from './villagePub';
import { tendVillageTab } from '@/lib/world/tradingStand/villageTab';
import { DIG_SITE_PREFIX, STATION_SITE_PREFIX, villagePlan, type VillagePlan } from './villageSchedule';
import { GAME_HOUR_SECONDS, getEarthPoseTime } from '@/lib/brain/earth';
import { SHARK_FOOD } from '@/lib/brain/sea/fishing';
import { hash01 } from './npcIdentity';
import { driveToResourceKind } from '@/lib/world/resourceTargeting';
import { listWorkSites, tickRegrowth } from '@/lib/world/baseResources';
import { isWildTreeDown } from '@/lib/brain/nature/wildLand';
import { digClay, dressHen, gardenWork, stationWork, interact as wetInteract } from '@/lib/world/wetWork';
import type { StationId } from './villageCraftYard';
import {
  listLooseTools,
  ownedNeeds,
  ownedToolKinds,
  pickToolToFetch,
  pickUpTool,
  vanishUnwantedTools,
  TOOL_PICKUP_RADIUS_M,
  type LooseTool,
  type NpcToolKind,
} from './npcTools';
import { isFarOff, metresBetween, swimLift, travelToward, type EarthSpot } from './npcTravel';
import { VILLAGE_CENTRE } from './villageSite';
import { resolveLocalAnchorId } from './localAnchor';
import { isNpcSceneActive, isNpcSceneShown, setNpcErrand } from './npcSceneGate';
import { syncVillageRoster } from './villageRosterSync';
import { homeFinished, homeProgress, stageMaterials } from './villageHomes';
import { syncCraftYard, syncVillageHomes, syncVillageStand, _resetVillageHomesForTest } from './villageHomeBlocks';
import { consume, deposit } from './npcChemistry';
import { gardenAt } from './villageGarden';
import { CAST_S, landShark } from './sharkCatch';
import { landHen } from './henCatch';

export { retainNpcScene, isNpcSceneActive } from './npcSceneGate';

const TICK_HZ = 8;
const TICK_MS = 1000 / TICK_HZ;
/** Most beats one tick may cover after the tab was throttled (2 s). */
const MAX_CATCHUP_BEATS = 16;
/** Brain-time compression — 1 wall second ≈ N brain-seconds. */
const BRAIN_TIME_SCALE = 4;

/**
 * UQRC locomotion — speed is the inertial response to a drive impulse:
 *   v = (F / m) · κ_gate
 * where F is the personality-weighted desire (≈ const), m is the body's
 * aggregate mass (Σ slot.mass), and κ_gate ∈ [0.4, 1.0] is a curvature
 * dampener derived from the recent decision tie-break. Heavier NPCs
 * move slower; lighter NPCs scurry. Matches the 𝒪_UQRC(u) = ν Δu + ℛ u
 * inertia term — never Math.random.
 */
const BASE_DRIVE_FORCE = 40;       // arbitrary UQRC units (tuned for play)
const REFERENCE_MASS   = 33;       // total mass of a default seed body
const MIN_SPEED = 0.25;
const MAX_SPEED = 2.2;

function totalBodyMass(npc: Npc): number {
  let m = 0;
  for (const slot of npc.body) m += slot.mass;
  return Math.max(m, 0.001);
}

function uqrcSpeed(npc: Npc, curvatureGate: number): number {
  const m = totalBodyMass(npc);
  const raw = (BASE_DRIVE_FORCE / m) * curvatureGate;
  // Normalise so a REFERENCE_MASS body at gate=1.0 ≈ 1.2 m/s baseline.
  const v = raw * (1.2 * REFERENCE_MASS / BASE_DRIVE_FORCE);
  return Math.max(MIN_SPEED, Math.min(MAX_SPEED, v));
}

/** Extra pace (× walking speed) for a villager walking back to its routine. */
const CATCHUP_FACTOR = 0.5;
/** Seconds between pieces of work while standing at a block's spot. */
const WORK_PERIOD_S = 6;
/** npcId → last work slot, so work happens once per WORK_PERIOD_S. */
const _lastWorkSlot = new Map<string, number>();
/** npcId → when the last shark it put by was landed (ms), so each feeds it once. */
const _lastShark = new Map<string, number>();

/** npcId → when the last hen it dressed was caught (ms), so each feeds it once. */
const _lastHen = new Map<string, number>();

/** Real walking speed (m/s) of `npc` along its routine. */
export function npcWalkSpeed(npc: Npc): number {
  return uqrcSpeed(npc, 1.0) * BRAIN_TIME_SCALE;
}

/** The villager's meals: a tool nearby never interrupts them, a long trip already under way does. */
const MEALS: ReadonlySet<NpcDrive> = new Set(['drink', 'eat']);
/** How much faster than walking a unicycle goes (`unicycle.ts`), on land. */
const RIDE_PACE = 4 / 3;
/** How often a villager that had no time for a long trip thinks of it again. */
const TRIP_RECHECK_MS = 10_000;
/** How often the ground is looked over for an errand while the viewer is far off. */
const ERRAND_CHECK_MS = 1000;
/** How often unwanted dropped tools are checked for vanishing. */
const VANISH_SWEEP_MS = 1000;

/** How often home blocks are brought up to the shared clock. */
const HOME_SYNC_MS = 1000;
let _lastHomeSyncAt = 0;
/** How often births and deaths are taken from the shared roster. */
const ROSTER_SYNC_MS = 1000;
let _lastRosterSyncAt = 0;

/**
 * One piece of building work: spend one unit of the current stage's
 * material, first choice first. The home's progress follows the shared
 * clock either way (`villageHomes.ts`); this is where crafted materials
 * get used. Returns whether anything was spent.
 */
function spendBuildMaterial(npc: Npc, seconds: number): boolean {
  for (const kind of stageMaterials(homeProgress(npc.name, seconds))) {
    if (consume(npc.id, kind, 1)) return true;
  }
  return false;
}

/** Loose tools for this tick (one scan per tick), or null before the scan. */
let _looseTools: LooseTool[] | null = null;
/** placementId → the local NPC going to it, so two don't race, and whether it lies off the home island. */
const _fetching = new Map<string, { npcId: string; far: boolean }>();
/** npcId → when it last had no time for a long trip (ms). */
const _noTime = new Map<string, number>();
let _lastVanishSweepAt = 0;
let _lastErrandCheckAt = 0;

function looseTools(): LooseTool[] {
  if (!_looseTools) {
    try { _looseTools = listLooseTools(); } catch { _looseTools = []; }
  }
  return _looseTools;
}

/** Is a tool waiting somewhere, or a villager still out after one? */
function errandOut(): boolean {
  _looseTools = null;
  const roster = listNpcs();
  if (roster.some(isFarOff)) return true;
  // What nobody lacks is there to vanish, except a unicycle, which just stands.
  return looseTools().some((t) => t.at && (t.kind !== 'ride' || roster.some((n) => !ownedNeeds(n.name).has('ride'))));
}

/** An evening out, a night's fishing or sleep: what every villager is home for. */
const homeBound = (plan: VillagePlan): boolean =>
  plan.siteId === PUB_SITE_ID || plan.sharks !== null || plan.drive === 'rest';

/** Would `npc` be back from `at` before its evening or its sleep begins? */
function timeFor(npc: Npc, at: EarthSpot, seconds: number): boolean {
  const now = Date.now();
  if (now - (_noTime.get(npc.id) ?? -Infinity) < TRIP_RECHECK_MS) return false;
  const speed = npcWalkSpeed(npc);
  const trip = (metresBetween(npc, at) + metresBetween(at, VILLAGE_CENTRE)) / speed;
  for (let t = 0; ; t = Math.min(trip, t + GAME_HOUR_SECONDS / 4)) {
    if (homeBound(villagePlan(npc, seconds + t, speed))) { _noTime.set(npc.id, now); return false; }
    if (t >= trip) return true;
  }
}

/** Let go of any tool this NPC was walking to. */
function releaseFetch(npcId: string): void {
  for (const [placementId, f] of _fetching) if (f.npcId === npcId) _fetching.delete(placementId);
}

function localRecorderId(): string {
  const id = resolveLocalAnchorId('self');
  return id && id !== 'self' ? id : 'local';
}

/**
 * Go toward (and pick up) a dropped tool this NPC does not own a kind
 * of yet. Returns the next position when the NPC spent its tick on it,
 * or null when it has no tool to go after.
 */
function fetchTool(
  npc: Npc,
  owned: ReadonlySet<NpcToolKind>,
  dtSeconds: number,
  seconds: number,
): EarthSpot | null {
  const needs = ownedNeeds(npc.name);
  const takenByOthers = new Set<string>();
  for (const [placementId, f] of _fetching) {
    if (f.npcId !== npc.id) takenByOthers.add(placementId);
  }
  let tools = looseTools();
  let target = pickToolToFetch(npc, tools, needs, takenByOthers);
  if (target?.at && isFarOff(target.at) && !_fetching.has(target.placementId) && !timeFor(npc, target.at, seconds)) {
    // No time for that today: whatever lies near home is still worth the walk.
    tools = tools.filter((t) => t.at && !isFarOff(t.at));
    target = pickToolToFetch(npc, tools, needs, takenByOthers);
  }
  for (const [placementId, f] of _fetching) {
    if (f.npcId === npc.id && placementId !== target?.placementId) _fetching.delete(placementId);
  }
  if (!target?.at) return null;
  _fetching.set(target.placementId, { npcId: npc.id, far: isFarOff(target.at) });
  if (metresBetween(npc, target.at) > TOOL_PICKUP_RADIUS_M) {
    const pace = owned.has('ride') && !npc.up ? RIDE_PACE : 1;
    return travelToward(npc, target.at, uqrcSpeed(npc, 1.0) * pace * dtSeconds);
  }
  _fetching.delete(target.placementId);
  // Drop it from this tick's list either way: it's ours, or a peer's NPC won.
  const { placementId } = target;
  _looseTools = looseTools().filter((t) => t.placementId !== placementId);
  pickUpTool(npc, target, localRecorderId());
  return { tx: npc.tx, tz: npc.tz, face: npc.face };
}

let _timer: BeatLoop | null = null;
/** False while asleep, so the first awake beat steps one beat, not the gap. */
let _awake = false;

let _flagUnsub: (() => void) | null = null;
let _unloadHooked = false;

/** Bring the villagers in step with the shared roster, and forget the work of any who left. */
function syncRoster(): void {
  syncVillageRoster(listNpcs()[0]?.anchorPeerId ?? 'self');
  const alive = new Set(listNpcs().map((n) => n.id));
  for (const id of _lastWorkSlot.keys()) if (!alive.has(id)) _lastWorkSlot.delete(id);
  for (const id of _lastShark.keys()) if (!alive.has(id)) _lastShark.delete(id);
  for (const id of _lastHen.keys()) if (!alive.has(id)) _lastHen.delete(id);
  for (const id of _noTime.keys()) if (!alive.has(id)) _noTime.delete(id);
}

/** Candidate verbs for tie-breaking (top-K by utility). */
function topKVerbs(scored: Array<[NpcDrive, number]>, k: number): NpcDrive[] {
  const sorted = [...scored].sort((a, b) => b[1] - a[1]);
  return sorted.slice(0, k).map(([d]) => d);
}

interface TickFrame {
  /** Shared epoch seconds of this beat. */
  seconds: number;
  /** Wall seconds this tick covers. */
  wallDt: number;
  /** First beat after sleep: jump to the routine instead of walking to it. */
  snap: boolean;
}

function tickOne(npc: Npc, dtSeconds: number, frame: TickFrame): void {
  let engine;
  try { engine = getSharedFieldEngine(); } catch { return; }

  const owned = ownedToolKinds(npc.name);
  const hasTool = owned.size > 0 || (npc.skills?.['craft'] ?? 0) > 0.55;
  // Keeps the deficit memo ramping; the routine's meal blocks relax it.
  sampleSignalsForNpc(engine, npc, dtSeconds, hasTool);

  // The shared daily routine decides where the villager is and what it is
  // doing (`villageSchedule.ts`): a pure function of name, personality and
  // the shared clock, so every peer agrees without a byte on the wire.
  const speed = npcWalkSpeed(npc);
  const plan = villagePlan(npc, frame.seconds, speed);

  // A dropped tool anywhere on land or in the sea that this NPC has no kind of yet: go and get
  // it, except during its scheduled drink, meal, sleep or evening out, which every peer
  // agrees on (deficits are per device, so they can't gate this). A trip off the island goes
  // on through a meal, or it would turn back every time. Picking it up counts as gathering.
  const atPub = plan.siteId === PUB_SITE_ID;
  const onTrip = [..._fetching.values()].some((f) => f.npcId === npc.id && f.far);
  const busy = homeBound(plan) || (MEALS.has(plan.drive) && !onTrip);
  if (busy) releaseFetch(npc.id);
  const fetched = busy ? null : fetchTool(npc, owned, dtSeconds, frame.seconds);
  if (fetched) {
    const moved: Npc = {
      ...npc,
      currentDrive: 'gather',
      tx: fetched.tx,
      tz: fetched.tz,
      face: fetched.face,
      up: swimLift(fetched),
      atPub: false,
      sharkNight: undefined,
      indoors: false,
    };
    updateNpc(moved);
    syncNpcBodyBlocks(moved);
    emitNpcDecision({ npcId: npc.id, verb: 'gather', qDelta: 0 });
    return;
  }

  // A villager knocked off its spot (a tool detour) walks back at a brisk
  // pace; on waking from sleep everyone snaps straight to the routine.
  const picked = plan.drive;
  let next: EarthSpot = { tx: plan.tx, tz: plan.tz };
  if (!frame.snap) {
    const d = npc.face ? Infinity : Math.hypot(plan.tx - npc.tx, plan.tz - npc.tz);
    const reach = (speed + speed * CATCHUP_FACTOR) * frame.wallDt;
    if (d > reach) next = travelToward(npc, next, reach);
  }
  const onSpot = !next.face && next.tx === plan.tx && next.tz === plan.tz;

  // Night fishing: a landed shark is told to everyone, and feeds this villager.
  const fishing = plan.sharks !== null && plan.arrived && onSpot;
  const shark = fishing ? landShark(npc, frame.seconds, speed) : null;
  if (shark && _lastShark.get(npc.id) !== shark.ms) {
    _lastShark.set(npc.id, shark.ms);
    // Only when it happens: a page opened later in the night finds the shark, not another meal.
    if (frame.seconds - shark.at < CAST_S) deposit(npc.id, 'food', SHARK_FOOD);
  }

  // Hunting: a hen caught is gone for everyone, and feeds this villager.
  if (picked === 'hunt' && plan.arrived && onSpot) {
    const caught = landHen(npc, frame.seconds, speed);
    if (caught && _lastHen.get(npc.id) !== caught.ms) {
      _lastHen.set(npc.id, caught.ms);
      if (frame.seconds - caught.at < WORK_PERIOD_S) {
        dressHen(npc, caught.hen.id, owned);
        recordOutcome(npc.id, 'hunt', true);
      }
    }
  }

  // Wet work: once per WORK_PERIOD_S while standing on the block's spot.
  const kind = driveToResourceKind(picked);
  const slot = Math.floor(frame.seconds / WORK_PERIOD_S);
  // Poor health (Game) misses some of its turns.
  const fit = plan.health >= 1 || hash01(`${npc.name}:${slot}:fit`) < 0.4 + 0.6 * plan.health;
  const working = plan.arrived && onSpot && fit && _lastWorkSlot.get(npc.id) !== slot;
  let qDelta = 0;
  if (working) {
    _lastWorkSlot.set(npc.id, slot);
    // A drink or a meal at the pub needs no spring and no game.
    let contacted = !kind || atPub;
    if (plan.sharks !== null || picked === 'hunt') {
      // Waiting for the animal is the work; the catch is above.
      contacted = true;
    } else if (picked === 'build') {
      spendBuildMaterial(npc, frame.seconds);
      contacted = true;
    } else if (picked === 'grow') {
      const garden = gardenAt(npc, frame.seconds);
      contacted = !!garden && gardenWork(npc, garden.picking, owned).ok;
    } else if (picked === 'craft' && plan.siteId?.startsWith(DIG_SITE_PREFIX)) {
      contacted = digClay(npc, owned).ok;
    } else if (picked === 'craft' && plan.siteId?.startsWith(STATION_SITE_PREFIX)) {
      contacted = stationWork(npc, plan.siteId.slice(STATION_SITE_PREFIX.length) as StationId).ok;
    } else if (kind && !atPub) {
      const sites = listWorkSites();
      // Eating only needs food in hand; any site satisfies the signature.
      const site = sites.find((x) => x.id === plan.siteId) ?? (picked === 'eat' ? sites[0] : undefined);
      // A tree a player has felled gives nothing until it has grown back.
      if (site && !(site.kind === 'wood' && isWildTreeDown(site.id))) contacted = wetInteract(npc, picked, site, owned).ok;
    }
    if (contacted) applyDriveOutcome(npc.id, picked);
    if (picked !== 'hunt') recordOutcome(npc.id, picked, contacted);
    qDelta = contacted ? 0 : 0.05;
  }

  // Inside: asleep or at a meal in the finished home (the hearth is lit).
  const indoors = (picked === 'rest' || picked === 'eat') && !atPub && plan.arrived && onSpot && homeFinished(npc.name, frame.seconds);

  const stepped: Npc = {
    ...npc,
    currentDrive: picked,
    tx: next.tx,
    tz: next.tz,
    face: next.face,
    up: onSpot ? plan.up : swimLift(next),
    atPub,
    sharkNight: fishing ? (shark ? 'landed' : 'fishing') : undefined,
    indoors,
  };
  updateNpc(stepped);
  syncNpcBodyBlocks(stepped);

  // Tell the field (and the body pulse) about real events only: a new
  // drive or a piece of work, not every 8 Hz beat of a walk.
  if (working || picked !== npc.currentDrive) emitNpcDecision({ npcId: npc.id, verb: picked, qDelta });
}

function tickAll(_beat: number, elapsedBeats: number): void {
  if (!getFeatureFlags().scaffoldBus) return;
  const now = Date.now();
  if (isNpcSceneShown() && now - _lastErrandCheckAt >= ERRAND_CHECK_MS) {
    _lastErrandCheckAt = now;
    setNpcErrand(errandOut());
  }
  if (!isNpcSceneActive()) {
    // Asleep: the next awake tick starts a fresh dt instead of replaying
    // the whole off-scene gap as one giant step.
    _awake = false;
    return;
  }
  // dt comes from shared beats, so every peer steps the village by the
  // same amount on the same beat. Cap catch-up after a throttled tab.
  const snap = !_awake;
  const beats = _awake ? Math.max(1, Math.min(MAX_CATCHUP_BEATS, elapsedBeats)) : 1;
  _awake = true;
  const wallDt = (beats * TICK_MS) / 1000;
  const brainDt = wallDt * BRAIN_TIME_SCALE;
  const frame: TickFrame = { seconds: getEarthPoseTime(), wallDt, snap };

  // Regrow resource sites once per tick (cheap O(n_sites)).
  try { tickRegrowth(now); } catch { /* noop */ }

  // Births and deaths, on the shared clock.
  if (now - _lastRosterSyncAt >= ROSTER_SYNC_MS) {
    _lastRosterSyncAt = now;
    syncRoster();
  }
  const roster = listNpcs();
  if (roster.length === 0) return;

  // One scan of the ground per tick; NPCs share it.
  _looseTools = null;
  // A walker that died or left can't keep a tool reserved.
  const alive = new Set(roster.map((n) => n.id));
  for (const [placementId, f] of _fetching) if (!alive.has(f.npcId)) _fetching.delete(placementId);
  if (now - _lastVanishSweepAt >= VANISH_SWEEP_MS) {
    _lastVanishSweepAt = now;
    try {
      vanishUnwantedTools(looseTools(), roster, localRecorderId(), now);
      _looseTools = null;
    } catch (err) {
      console.warn('[npcTick] unwanted tool sweep failed', err);
    }
  }
  // One shared field read per tick: decisions emitted during the pass are
  // applied to the field together afterwards, so NPCs don't bust the
  // engine's curvature cache for each other mid-pass.
  batchScaffoldInjects(() => {
    for (const npc of roster) {
      try { tickOne(npc, brainDt, frame); } catch (err) {
        console.warn('[npcTick] tick failed for', npc.id, err);
      }
    }
  });
  if (now - _lastHomeSyncAt >= HOME_SYNC_MS) {
    _lastHomeSyncAt = now;
    try {
      syncCraftYard(roster[0].anchorPeerId);
      syncVillageStand(roster[0].anchorPeerId);
      syncVillageHomes(listNpcs(), frame.seconds);
      void tendVillageTab(frame.seconds);
    } catch (err) {
      console.warn('[npcTick] home sync failed', err);
    }
  }
  scheduleNpcStoresSave(roster);
}

function hookUnloadOnce(): void {
  if (_unloadHooked || typeof window === 'undefined') return;
  _unloadHooked = true;
  const flush = () => { try { flushNpcStoresSave(listNpcs()); } catch { /* noop */ } };
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  window.addEventListener('beforeunload', flush);
}

/** Start the live NPC heartbeat. Idempotent. */
export function startNpcTickScheduler(): void {
  if (_timer !== null) return;
  if (typeof window === 'undefined') return;
  syncRoster();
  hookUnloadOnce();
  _awake = false;
  _timer = startBeatLoop(TICK_MS, tickAll);

  // Kill-switch: stop when scaffoldBus flips off, restart when it flips on.
  if (!_flagUnsub) {
    _flagUnsub = subscribeToFeatureFlags((flags) => {
      if (!flags.scaffoldBus && _timer !== null) {
        _timer.stop();
        _timer = null;
      }
    });
  }
}

/** Stop and tear down (test + HMR safety). */
export function stopNpcTickScheduler(): void {
  if (_timer !== null) { _timer.stop(); _timer = null; }
  if (_flagUnsub) { _flagUnsub(); _flagUnsub = null; }
  for (const npc of listNpcs()) clearNpcSignalMemo(npc.id);
}

/** Test seam. */
export function _resetTickSchedulerForTest(): void {
  stopNpcTickScheduler();
  _awake = false;
  _unloadHooked = false;
  _looseTools = null;
  _fetching.clear();
  _noTime.clear();
  _lastErrandCheckAt = 0;
  _lastWorkSlot.clear();
  _lastVanishSweepAt = 0;
  _lastHomeSyncAt = 0;
  _lastRosterSyncAt = 0;
  _lastShark.clear();
  _lastHen.clear();
  _resetVillageHomesForTest();
}